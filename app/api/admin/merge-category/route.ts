import { createClient as createAdminClient } from '@supabase/supabase-js';

// 일회성 관리 작업: 특정 사용자의 카테고리 from → to 로 합치기 (내역·예산·설정)
// GET ?email=&from=&to=&dry=1  (Authorization: Bearer CRON_SECRET)
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) return new Response('Unauthorized', { status: 401 });
  const q = new URL(request.url).searchParams;
  const email = q.get('email'), from = q.get('from'), to = q.get('to'), dry = q.get('dry') === '1';
  if (!email || !from || !to || from === to) return Response.json({ error: 'email/from/to 필요' }, { status: 400 });

  const db = createAdminClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const { data: list, error: le } = await db.auth.admin.listUsers({ perPage: 1000 });
  if (le) return Response.json({ error: le.message }, { status: 500 });
  const user = list.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
  if (!user) return Response.json({ error: '사용자 없음' }, { status: 404 });
  const uid = user.id;

  // 1) 내역
  const { data: exps } = await db.from('expenses').select('id, date, amount, merchant').eq('user_id', uid).eq('category_id', from);
  // 2) 예산
  const { data: budgets } = await db.from('budgets').select('id, year').eq('user_id', uid);
  const budgetIds = (budgets ?? []).map((b) => b.id);
  const { data: catBudgets } = budgetIds.length
    ? await db.from('category_budgets').select('id, budget_id, category_id, month, amount').in('budget_id', budgetIds).in('category_id', [from, to])
    : { data: [] as { id: string; budget_id: string; category_id: string; month: string | null; amount: number }[] };
  // 3) 설정
  const { data: settings } = await db.from('user_settings').select('merchant_categories').eq('user_id', uid).maybeSingle();
  const mc: Record<string, string> = (settings?.merchant_categories as Record<string, string>) || {};

  const budgetPlan: string[] = [];
  const fromRows = (catBudgets ?? []).filter((r) => r.category_id === from);
  for (const r of fromRows) {
    const target = (catBudgets ?? []).find((t) => t.category_id === to && t.budget_id === r.budget_id && t.month === r.month);
    budgetPlan.push(`${r.month ?? '기본'}: ${from} ${r.amount} → ${to} ${target ? `${target.amount} + ${r.amount} = ${target.amount + r.amount}` : `${r.amount} (새로)`}`);
  }
  const merchantRemaps = Object.entries(mc).filter(([k, v]) => !k.startsWith('__') && v === from).map(([k]) => k);
  const summary = {
    user: uid,
    expenses: exps?.length ?? 0,
    expenseTotal: (exps ?? []).reduce((a, e) => a + e.amount, 0),
    budgetPlan,
    merchantRemaps: merchantRemaps.length,
    excluded: mc['__excluded_categories'] ?? '[]',
  };
  if (dry) return Response.json({ dry: true, summary });

  // 백업(되돌리기용) 반환
  const backup = { expenseIds: (exps ?? []).map((e) => e.id), catBudgets, merchant_categories: mc };

  const { error: e1 } = await db.from('expenses').update({ category_id: to }).eq('user_id', uid).eq('category_id', from);
  if (e1) return Response.json({ error: `내역 변경 실패: ${e1.message}`, backup }, { status: 500 });

  for (const r of fromRows) {
    const target = (catBudgets ?? []).find((t) => t.category_id === to && t.budget_id === r.budget_id && t.month === r.month);
    if (target) {
      await db.from('category_budgets').update({ amount: target.amount + r.amount }).eq('id', target.id);
      await db.from('category_budgets').delete().eq('id', r.id);
    } else {
      await db.from('category_budgets').update({ category_id: to }).eq('id', r.id);
    }
  }

  const next = { ...mc };
  for (const k of merchantRemaps) next[k] = to;
  const hidden: string[] = JSON.parse(next['__hidden_defaults'] || '[]');
  if (!hidden.includes(from)) hidden.push(from);
  next['__hidden_defaults'] = JSON.stringify(hidden);
  const aliases: Record<string, string> = JSON.parse(next['__category_aliases'] || '{}');
  aliases[from] = to;
  next['__category_aliases'] = JSON.stringify(aliases);
  const excluded: string[] = JSON.parse(next['__excluded_categories'] || '[]');
  next['__excluded_categories'] = JSON.stringify(excluded.filter((c) => c !== from));
  const { error: e3 } = await db.from('user_settings').upsert({ user_id: uid, merchant_categories: next, updated_at: new Date().toISOString() });
  if (e3) return Response.json({ error: `설정 변경 실패: ${e3.message}`, backup }, { status: 500 });

  return Response.json({ done: true, summary, backup });
}
