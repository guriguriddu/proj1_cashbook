import { createClient } from '@/lib/supabase/client';
import { Expense, Budget, BudgetScope, Category, AppSettings } from '@/types';
import { DEFAULT_CATEGORIES } from '@/constants/categories';
import type { PayOverride } from '@/lib/invest-tax';

// Supabase 클라이언트 (타입 추론 문제 해결을 위해 any 사용)
// 실제 Supabase 프로젝트 설정 후 타입이 제대로 작동합니다
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const getSupabase = () => createClient() as any;

// DB Row 타입 (수동 정의 - Supabase 타입 추론이 안될 때 사용)
interface ExpenseRow {
  id: string;
  user_id: string;
  date: string;
  amount: number;
  merchant: string;
  category_id: string;
  memo: string;
  source: string;
  created_at: string;
  image_url?: string;
  pay_method?: string;
}

interface CategoryRow {
  id: string;
  user_id: string;
  category_id: string;
  name: string;
  icon: string;
  color: string;
  keywords: string[];
  sort_order: number;
  is_default: boolean;
  created_at: string;
}

interface BudgetRow {
  id: string;
  user_id: string;
  year: number;
  annual: number;
  created_at: string;
}

interface MonthlyBudgetRow {
  id: string;
  budget_id: string;
  month: string;
  amount: number;
}

interface CategoryBudgetRow {
  id: string;
  budget_id: string;
  category_id: string;
  amount: number;
  month: string | null; // NULL = 기본 예산, 'YYYY-MM' = 월별 오버라이드
}

interface UserSettingsRow {
  user_id: string;
  home_category_order: string[];
  monthly_income: number;
  monthly_fixed_expense: number;
  current_assets: number;
  goal_amount: number;
  goal_months: number;
  updated_at: string;
}

// ==================== 유틸리티 ====================

export function generateId(): string {
  return crypto.randomUUID();
}

export function getTodayDate(): string {
  return new Date().toISOString().split('T')[0];
}

export function getCurrentMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

export function getCurrentYear(): number {
  return new Date().getFullYear();
}

// ==================== 지출 내역 ====================

export async function getExpenses(): Promise<Expense[]> {
  const supabase = getSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return [];

  const { data, error } = await supabase
    .from('expenses')
    .select('*')
    .eq('user_id', user.id)
    .order('date', { ascending: false })
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Error fetching expenses:', error);
    return [];
  }

  return ((data || []) as ExpenseRow[]).map((e) => ({
    id: e.id,
    date: e.date,
    amount: e.amount,
    merchant: e.merchant,
    category: e.category_id,
    memo: e.memo || '',
    source: e.source as 'ocr' | 'manual',
    createdAt: e.created_at,
    imageUrl: e.image_url,
    payMethod: e.pay_method || undefined,
  }));
}

// 합쳐진 카테고리 별칭 (예: { cafe: 'food' }) — 저장 시 옛 카테고리로 들어오면 합친 카테고리로 바꿔 저장
async function loadCategoryAliases(supabase: ReturnType<typeof getSupabase>, userId: string): Promise<Record<string, string>> {
  const { data } = await supabase.from('user_settings').select('merchant_categories').eq('user_id', userId).maybeSingle();
  const m = (data?.merchant_categories as Record<string, string>) || {};
  try {
    return JSON.parse(m['__category_aliases'] || '{}');
  } catch {
    return {};
  }
}

export async function getCategoryAliases(): Promise<Record<string, string>> {
  const supabase = getSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return {};
  return loadCategoryAliases(supabase, user.id);
}

export async function saveExpense(expense: Expense): Promise<void> {
  const supabase = getSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) throw new Error('Not authenticated');
  const aliases = await loadCategoryAliases(supabase, user.id);

  const { error } = await supabase.from('expenses').insert({
    id: expense.id,
    user_id: user.id,
    date: expense.date,
    amount: expense.amount,
    merchant: expense.merchant,
    category_id: aliases[expense.category] ?? expense.category,
    memo: expense.memo || '',
    source: expense.source || 'manual',
    image_url: expense.imageUrl || null,
    pay_method: expense.payMethod || null,
  });

  if (error) {
    console.error('Error saving expense:', error);
    throw error;
  }
}

export async function saveExpenses(newExpenses: Expense[]): Promise<void> {
  const supabase = getSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) throw new Error('Not authenticated');
  const aliases = await loadCategoryAliases(supabase, user.id);

  const inserts = newExpenses.map((e) => ({
    id: e.id,
    user_id: user.id,
    date: e.date,
    amount: e.amount,
    merchant: e.merchant,
    category_id: aliases[e.category] ?? e.category,
    memo: e.memo || '',
    source: e.source || 'manual',
    image_url: e.imageUrl || null,
    pay_method: e.payMethod || null,
  }));

  const { error } = await supabase.from('expenses').insert(inserts);

  if (error) {
    console.error('Error saving expenses:', error);
    throw error;
  }
}

export async function updateExpense(
  id: string,
  updates: Partial<Expense>
): Promise<void> {
  const supabase = getSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) throw new Error('Not authenticated');

  const updateData: Record<string, unknown> = {};
  if (updates.date !== undefined) updateData.date = updates.date;
  if (updates.amount !== undefined) updateData.amount = updates.amount;
  if (updates.merchant !== undefined) updateData.merchant = updates.merchant;
  if (updates.category !== undefined) {
    const aliases = await loadCategoryAliases(supabase, user.id);
    updateData.category_id = aliases[updates.category] ?? updates.category;
  }
  if (updates.memo !== undefined) updateData.memo = updates.memo;
  if (updates.payMethod !== undefined) updateData.pay_method = updates.payMethod;

  const { error } = await supabase
    .from('expenses')
    .update(updateData)
    .eq('id', id)
    .eq('user_id', user.id);

  if (error) {
    console.error('Error updating expense:', error);
    throw error;
  }
}

export async function deleteExpense(id: string): Promise<void> {
  const supabase = getSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) throw new Error('Not authenticated');

  const { error } = await supabase
    .from('expenses')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id);

  if (error) {
    console.error('Error deleting expense:', error);
    throw error;
  }
}

export async function getExpensesByMonth(month: string): Promise<Expense[]> {
  const supabase = getSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return [];

  const startDate = `${month}-01`;
  // 달마다 말일이 다르다 (11월에 '-31'을 쓰면 잘못된 날짜라 쿼리가 실패해 빈 목록이 나옴)
  const [y, m] = month.split('-').map(Number);
  const endDate = `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;

  const { data, error } = await supabase
    .from('expenses')
    .select('*')
    .eq('user_id', user.id)
    .gte('date', startDate)
    .lte('date', endDate)
    .order('date', { ascending: false });

  if (error) {
    console.error('Error fetching expenses by month:', error);
    return [];
  }

  return ((data || []) as ExpenseRow[]).map((e) => ({
    id: e.id,
    date: e.date,
    amount: e.amount,
    merchant: e.merchant,
    category: e.category_id,
    memo: e.memo || '',
    source: e.source as 'ocr' | 'manual',
    createdAt: e.created_at,
    imageUrl: e.image_url,
    payMethod: e.pay_method || undefined,
  }));
}

export async function getExpensesByDateRange(
  startDate: string,
  endDate: string
): Promise<Expense[]> {
  const supabase = getSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return [];

  const { data, error } = await supabase
    .from('expenses')
    .select('*')
    .eq('user_id', user.id)
    .gte('date', startDate)
    .lte('date', endDate)
    .order('date', { ascending: false });

  if (error) {
    console.error('Error fetching expenses by date range:', error);
    return [];
  }

  return ((data || []) as ExpenseRow[]).map((e) => ({
    id: e.id,
    date: e.date,
    amount: e.amount,
    merchant: e.merchant,
    category: e.category_id,
    memo: e.memo || '',
    source: e.source as 'ocr' | 'manual',
    createdAt: e.created_at,
    imageUrl: e.image_url,
    payMethod: e.pay_method || undefined,
  }));
}

// ==================== 예산 ====================

export async function getBudget(): Promise<Budget> {
  const supabase = getSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return createDefaultBudget();

  const year = getCurrentYear();

  const { data: budgetData, error: budgetError } = await supabase
    .from('budgets')
    .select('*')
    .eq('user_id', user.id)
    .eq('year', year)
    .single();

  if (budgetError || !budgetData) {
    return createDefaultBudget();
  }

  // 월별 예산 가져오기
  const { data: monthlyData } = await supabase
    .from('monthly_budgets')
    .select('*')
    .eq('budget_id', budgetData.id);

  // 카테고리별 예산 가져오기
  const { data: categoryData } = await supabase
    .from('category_budgets')
    .select('*')
    .eq('budget_id', budgetData.id);

  const monthlyBudgets: { [key: string]: number } = {};
  ((monthlyData || []) as MonthlyBudgetRow[]).forEach((m) => {
    monthlyBudgets[m.month] = m.amount;
  });

  const categoryBudgets: { [key: string]: number } = {};
  const monthlyCategoryBudgets: { [month: string]: { [catId: string]: number } } = {};

  ((categoryData || []) as CategoryBudgetRow[]).forEach((c) => {
    if (!c.month) {
      // 기본 예산 (month IS NULL)
      categoryBudgets[c.category_id] = c.amount;
    } else {
      // 월별 오버라이드
      if (!monthlyCategoryBudgets[c.month]) monthlyCategoryBudgets[c.month] = {};
      monthlyCategoryBudgets[c.month][c.category_id] = c.amount;
    }
  });

  return {
    year: budgetData.year,
    annual: budgetData.annual,
    monthlyBudgets,
    categoryBudgets,
    monthlyCategoryBudgets,
  };
}

export async function saveBudget(budget: Budget): Promise<void> {
  const supabase = getSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) throw new Error('Not authenticated');

  // Upsert budget
  const { data: budgetData, error: budgetError } = await supabase
    .from('budgets')
    .upsert(
      {
        user_id: user.id,
        year: budget.year,
        annual: budget.annual,
      },
      { onConflict: 'user_id,year' }
    )
    .select()
    .single();

  if (budgetError || !budgetData) {
    console.error('Error saving budget:', budgetError);
    throw budgetError;
  }

  // 월별 예산 저장
  const monthlyInserts = Object.entries(budget.monthlyBudgets).map(
    ([month, amount]) => ({
      budget_id: budgetData.id,
      month,
      amount,
    })
  );

  if (monthlyInserts.length > 0) {
    // 기존 삭제 후 재삽입
    await supabase
      .from('monthly_budgets')
      .delete()
      .eq('budget_id', budgetData.id);

    await supabase.from('monthly_budgets').insert(monthlyInserts);
  }

  // 기본 카테고리 예산 저장 (month IS NULL)
  const categoryInserts = Object.entries(budget.categoryBudgets).map(
    ([categoryId, amount]) => ({
      budget_id: budgetData.id,
      category_id: categoryId,
      amount,
      month: null,
    })
  );

  if (categoryInserts.length > 0) {
    // 기본 예산(month IS NULL)만 삭제 후 재삽입
    await supabase
      .from('category_budgets')
      .delete()
      .eq('budget_id', budgetData.id)
      .is('month', null);

    await supabase.from('category_budgets').insert(categoryInserts);
  }

  // 월별 오버라이드 저장
  if (budget.monthlyCategoryBudgets) {
    const monthlyOverrideInserts: object[] = [];
    Object.entries(budget.monthlyCategoryBudgets).forEach(([month, cats]) => {
      Object.entries(cats).forEach(([categoryId, amount]) => {
        monthlyOverrideInserts.push({ budget_id: budgetData.id, category_id: categoryId, amount, month });
      });
    });

    if (monthlyOverrideInserts.length > 0) {
      // 기존 월별 오버라이드 삭제 후 재삽입
      await supabase
        .from('category_budgets')
        .delete()
        .eq('budget_id', budgetData.id)
        .not('month', 'is', null);

      await supabase.from('category_budgets').insert(monthlyOverrideInserts);
    }
  }
}

export function createDefaultBudget(): Budget {
  const year = getCurrentYear();
  const monthlyBudgets: { [key: string]: number } = {};
  const categoryBudgets: { [key: string]: number } = {};

  for (let m = 1; m <= 12; m++) {
    const monthKey = `${year}-${String(m).padStart(2, '0')}`;
    monthlyBudgets[monthKey] = 1000000;
  }

  DEFAULT_CATEGORIES.forEach((cat) => {
    if (cat.id !== 'other') {
      categoryBudgets[cat.id] = 100000;
    }
  });
  categoryBudgets['other'] = 200000;

  return {
    year,
    annual: 12000000,
    monthlyBudgets,
    categoryBudgets,
    monthlyCategoryBudgets: {},
  };
}

// 특정 월의 카테고리 예산 (월별 오버라이드 → 기본 예산 순서로 조회)
export function getCategoryBudgetForMonth(budget: Budget, month: string, categoryId: string): number {
  return budget.monthlyCategoryBudgets?.[month]?.[categoryId]
    ?? budget.categoryBudgets[categoryId]
    ?? 0;
}

// 카테고리 예산을 월별 범위로 저장
export async function saveCategoryBudgetScope(
  categoryId: string,
  amount: number,
  month: string, // YYYY-MM
  scope: BudgetScope
): Promise<void> {
  const supabase = getSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not authenticated');

  const year = parseInt(month.split('-')[0]);

  // budgets 레코드 조회/생성
  const { data: budgetData } = await supabase
    .from('budgets')
    .upsert({ user_id: user.id, year, annual: 0 }, { onConflict: 'user_id,year' })
    .select()
    .single();

  if (!budgetData) throw new Error('Budget record not found');

  if (scope === 'this_month') {
    // 해당 월만 오버라이드
    await supabase.from('category_budgets').upsert(
      { budget_id: budgetData.id, category_id: categoryId, month, amount },
      { onConflict: 'budget_id,category_id,month' }
    );
  } else {
    // 이번 달부터 모두: 기본 예산 업데이트 + 해당 월 이후 오버라이드 삭제
    await supabase
      .from('category_budgets')
      .upsert(
        { budget_id: budgetData.id, category_id: categoryId, month: null, amount },
        { onConflict: 'budget_id,category_id,month' }
      );

    // 해당 월 이후의 월별 오버라이드 삭제
    await supabase
      .from('category_budgets')
      .delete()
      .eq('budget_id', budgetData.id)
      .eq('category_id', categoryId)
      .gte('month', month)
      .not('month', 'is', null);
  }
}

export async function getMonthlyBudget(month: string): Promise<number> {
  const budget = await getBudget();
  return budget.monthlyBudgets[month] || 0;
}

export async function getCategoryBudget(categoryId: string): Promise<number> {
  const budget = await getBudget();
  return budget.categoryBudgets[categoryId] || 0;
}

// ==================== 카테고리 ====================

export async function getCategories(): Promise<Category[]> {
  const supabase = getSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return DEFAULT_CATEGORIES;

  const [{ data: catData }, { data: settingsData }] = await Promise.all([
    supabase.from('categories').select('*').eq('user_id', user.id).eq('is_default', false).order('sort_order', { ascending: true }),
    supabase.from('user_settings').select('merchant_categories').eq('user_id', user.id).single(),
  ]);

  const merchantCats = (settingsData?.merchant_categories as Record<string, string>) || {};
  const hiddenDefaults: string[] = JSON.parse(merchantCats['__hidden_defaults'] || '[]');
  const overrides: Record<string, Pick<Category, 'name' | 'icon' | 'color'>> = JSON.parse(
    merchantCats['__category_overrides'] || '{}'
  );

  const customCategories: Category[] = ((catData || []) as CategoryRow[]).map((c) => ({
    id: c.category_id,
    name: c.name,
    icon: c.icon,
    color: c.color,
    keywords: c.keywords || [],
    order: c.sort_order,
    isCustom: true,
  }));

  const visibleDefaults = DEFAULT_CATEGORIES.filter((c) => !hiddenDefaults.includes(c.id)).map((c) =>
    overrides[c.id] ? { ...c, ...overrides[c.id] } : c
  );
  return [...visibleDefaults, ...customCategories];
}

// 카테고리 수정: 커스텀 카테고리는 행을 직접 수정, 기본 카테고리는 user_settings에 덮어쓰기 저장
export async function updateCategory(category: Category): Promise<void> {
  const supabase = getSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not authenticated');

  if (category.isCustom) {
    const { error } = await supabase
      .from('categories')
      .update({ name: category.name, icon: category.icon, color: category.color })
      .eq('user_id', user.id)
      .eq('category_id', category.id)
      .eq('is_default', false);
    if (error) throw error;
    return;
  }

  const { data } = await supabase.from('user_settings').select('merchant_categories').eq('user_id', user.id).single();
  const current: Record<string, string> = (data?.merchant_categories as Record<string, string>) || {};
  const overrides: Record<string, Pick<Category, 'name' | 'icon' | 'color'>> = JSON.parse(
    current['__category_overrides'] || '{}'
  );
  overrides[category.id] = { name: category.name, icon: category.icon, color: category.color };
  current['__category_overrides'] = JSON.stringify(overrides);

  await supabase.from('user_settings').upsert({
    user_id: user.id,
    merchant_categories: current,
    updated_at: new Date().toISOString(),
  });
}

export async function hideDefaultCategory(categoryId: string): Promise<void> {
  const supabase = getSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;

  const { data } = await supabase.from('user_settings').select('merchant_categories').eq('user_id', user.id).single();
  const current: Record<string, string> = (data?.merchant_categories as Record<string, string>) || {};
  const hidden: string[] = JSON.parse(current['__hidden_defaults'] || '[]');
  if (!hidden.includes(categoryId)) hidden.push(categoryId);
  current['__hidden_defaults'] = JSON.stringify(hidden);

  await supabase.from('user_settings').upsert({
    user_id: user.id,
    merchant_categories: current,
    updated_at: new Date().toISOString(),
  });
}

export async function addCustomCategory(category: Omit<Category, 'order' | 'isCustom'>): Promise<void> {
  const supabase = getSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not authenticated');

  const { error } = await supabase.from('categories').insert({
    user_id: user.id,
    category_id: category.id,
    name: category.name,
    icon: category.icon,
    color: category.color,
    keywords: category.keywords || [],
    sort_order: 200,
    is_default: false,
  });
  if (error) throw error;
}

export async function deleteCustomCategory(categoryId: string): Promise<void> {
  const supabase = getSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not authenticated');

  const { error } = await supabase
    .from('categories')
    .delete()
    .eq('user_id', user.id)
    .eq('category_id', categoryId)
    .eq('is_default', false);
  if (error) throw error;
}

export async function saveCategories(categories: Category[]): Promise<void> {
  const supabase = getSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) throw new Error('Not authenticated');

  // 기존 카테고리 삭제 후 재삽입
  await supabase.from('categories').delete().eq('user_id', user.id);

  const inserts = categories.map((c) => ({
    user_id: user.id,
    category_id: c.id,
    name: c.name,
    icon: c.icon,
    color: c.color,
    keywords: c.keywords || [],
    sort_order: c.order || 0,
    is_default: false,
  }));

  const { error } = await supabase.from('categories').insert(inserts);

  if (error) {
    console.error('Error saving categories:', error);
    throw error;
  }
}

// ==================== 설정 ====================

export async function getSettings(): Promise<AppSettings> {
  const supabase = getSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { defaultCategories: [], homeCategoryOrder: [], lastUpdated: '' };
  }

  const { data, error } = await supabase
    .from('user_settings')
    .select('*')
    .eq('user_id', user.id)
    .single();

  if (error || !data) {
    return { defaultCategories: [], homeCategoryOrder: [], lastUpdated: '' };
  }

  const merchantCats = (data.merchant_categories as Record<string, string>) || {};
  return {
    defaultCategories: [],
    homeCategoryOrder: data.home_category_order || [],
    defaultTransferCategory: merchantCats['__transfer_default'] ?? 'food',
    lastUpdated: data.updated_at,
  };
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const supabase = getSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) throw new Error('Not authenticated');

  const { error } = await supabase.from('user_settings').upsert({
    user_id: user.id,
    home_category_order: settings.homeCategoryOrder,
    updated_at: new Date().toISOString(),
  });

  if (error) {
    console.error('Error saving settings:', error);
    throw error;
  }
}

export async function saveDefaultTransferCategory(categoryId: string): Promise<void> {
  const supabase = getSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;

  const { data } = await supabase
    .from('user_settings')
    .select('merchant_categories')
    .eq('user_id', user.id)
    .single();

  const current: Record<string, string> = (data?.merchant_categories as Record<string, string>) || {};
  current['__transfer_default'] = categoryId;

  await supabase.from('user_settings').upsert({
    user_id: user.id,
    merchant_categories: current,
    updated_at: new Date().toISOString(),
  });
}

// 내역 화면: "전체" 볼 때 목록에서 뺄 카테고리 목록 저장
export async function getExcludedCategories(): Promise<string[]> {
  const supabase = getSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];

  const { data } = await supabase
    .from('user_settings')
    .select('merchant_categories')
    .eq('user_id', user.id)
    .single();

  const merchantCats = (data?.merchant_categories as Record<string, string>) || {};
  try {
    return JSON.parse(merchantCats['__excluded_categories'] || '[]');
  } catch {
    return [];
  }
}

export async function saveExcludedCategories(categoryIds: string[]): Promise<void> {
  const supabase = getSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;

  const { data } = await supabase
    .from('user_settings')
    .select('merchant_categories')
    .eq('user_id', user.id)
    .single();

  const current: Record<string, string> = (data?.merchant_categories as Record<string, string>) || {};
  current['__excluded_categories'] = JSON.stringify(categoryIds);

  await supabase.from('user_settings').upsert({
    user_id: user.id,
    merchant_categories: current,
    updated_at: new Date().toISOString(),
  });
}

// 연말정산: 분류 불가 결제수단 → 신용/체크/제외 직접 지정 저장
export async function getPayBucketOverrides(): Promise<Record<string, PayOverride>> {
  const supabase = getSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return {};

  const { data } = await supabase
    .from('user_settings')
    .select('merchant_categories')
    .eq('user_id', user.id)
    .single();

  const merchantCats = (data?.merchant_categories as Record<string, string>) || {};
  try {
    return JSON.parse(merchantCats['__pay_bucket_overrides'] || '{}');
  } catch {
    return {};
  }
}

export async function savePayBucketOverrides(overrides: Record<string, PayOverride>): Promise<void> {
  const supabase = getSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;

  const { data } = await supabase
    .from('user_settings')
    .select('merchant_categories')
    .eq('user_id', user.id)
    .single();

  const current: Record<string, string> = (data?.merchant_categories as Record<string, string>) || {};
  current['__pay_bucket_overrides'] = JSON.stringify(overrides);

  await supabase.from('user_settings').upsert({
    user_id: user.id,
    merchant_categories: current,
    updated_at: new Date().toISOString(),
  });
}

export async function getHomeCategoryOrder(): Promise<string[]> {
  const settings = await getSettings();
  return settings.homeCategoryOrder || [];
}

export async function saveHomeCategoryOrder(order: string[]): Promise<void> {
  const settings = await getSettings();
  settings.homeCategoryOrder = order;
  settings.lastUpdated = new Date().toISOString();
  await saveSettings(settings);
}

// ==================== 목표 설정 ====================

export interface GoalSettings {
  monthlyIncome: number;
  monthlyFixedExpense: number;
  currentAssets: number;
  goalAmount: number;
  goalMonths: number;
}

export async function getGoalSettings(): Promise<GoalSettings> {
  const supabase = getSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      monthlyIncome: 0,
      monthlyFixedExpense: 0,
      currentAssets: 0,
      goalAmount: 100000000,
      goalMonths: 60,
    };
  }

  const { data, error } = await supabase
    .from('user_settings')
    .select('monthly_income, monthly_fixed_expense, current_assets, goal_amount, goal_months')
    .eq('user_id', user.id)
    .single();

  if (error || !data) {
    return {
      monthlyIncome: 0,
      monthlyFixedExpense: 0,
      currentAssets: 0,
      goalAmount: 100000000,
      goalMonths: 60,
    };
  }

  return {
    monthlyIncome: data.monthly_income || 0,
    monthlyFixedExpense: data.monthly_fixed_expense || 0,
    currentAssets: data.current_assets || 0,
    goalAmount: data.goal_amount || 100000000,
    goalMonths: data.goal_months || 60,
  };
}

export async function saveGoalSettings(goal: GoalSettings): Promise<void> {
  const supabase = getSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) throw new Error('Not authenticated');

  const { error } = await supabase.from('user_settings').upsert({
    user_id: user.id,
    monthly_income: goal.monthlyIncome,
    monthly_fixed_expense: goal.monthlyFixedExpense,
    current_assets: goal.currentAssets,
    goal_amount: goal.goalAmount,
    goal_months: goal.goalMonths,
    updated_at: new Date().toISOString(),
  });

  if (error) {
    console.error('Error saving goal settings:', error);
    throw error;
  }
}

// ==================== 투자 설정 (merchant_categories JSONB 재사용) ====================

export interface InvestSettings {
  annualSalary: number;   // 세전 연봉 (성과금 제외)
  bonusIncome: number;    // 세전 성과금·기타 연간 추가소득
  useCustomSalary: boolean; // true면 직접 입력값 사용, false면 월수익×12 역산
}

async function getMerchantCategories(supabase: ReturnType<typeof getSupabase>, userId: string): Promise<Record<string, string>> {
  const { data } = await supabase.from('user_settings').select('merchant_categories').eq('user_id', userId).single();
  return (data?.merchant_categories as Record<string, string>) || {};
}

export async function getInvestSettings(): Promise<InvestSettings> {
  const supabase = getSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { annualSalary: 0, bonusIncome: 0, useCustomSalary: false };

  const cats = await getMerchantCategories(supabase, user.id);
  return {
    annualSalary: Number(cats['__invest_annual_salary'] || 0),
    bonusIncome: Number(cats['__invest_bonus_income'] || 0),
    useCustomSalary: cats['__invest_use_custom_salary'] === 'true',
  };
}

export async function saveInvestSettings(s: InvestSettings): Promise<void> {
  const supabase = getSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;

  const cats = await getMerchantCategories(supabase, user.id);
  cats['__invest_annual_salary'] = String(s.annualSalary);
  cats['__invest_bonus_income'] = String(s.bonusIncome);
  cats['__invest_use_custom_salary'] = String(s.useCustomSalary);

  await supabase.from('user_settings').upsert({
    user_id: user.id,
    merchant_categories: cats,
    updated_at: new Date().toISOString(),
  });
}

// ==================== 통계 계산 ====================

export async function getMonthlyTotal(month: string): Promise<number> {
  const expenses = await getExpensesByMonth(month);
  return expenses.reduce((sum, e) => sum + e.amount, 0);
}

export async function getCategoryTotal(
  month: string,
  categoryId: string
): Promise<number> {
  const expenses = await getExpensesByMonth(month);
  return expenses
    .filter((e) => e.category === categoryId)
    .reduce((sum, e) => sum + e.amount, 0);
}

export async function getMonthlySummary(month: string) {
  const budget = await getBudget();
  const totalSpent = await getMonthlyTotal(month);

  const categoryBreakdown: {
    [key: string]: {
      budget: number;
      spent: number;
      remaining: number;
      usageRate: number;
    };
  } = {};

  const categories = await getCategories();
  for (const cat of categories) {
    const catBudget = getCategoryBudgetForMonth(budget, month, cat.id);
    const catSpent = await getCategoryTotal(month, cat.id);
    categoryBreakdown[cat.id] = {
      budget: catBudget,
      spent: catSpent,
      remaining: catBudget - catSpent,
      usageRate: catBudget > 0 ? (catSpent / catBudget) * 100 : 0,
    };
  }

  // 카테고리 예산 합계를 월 총예산으로 사용
  const totalBudget = Object.values(categoryBreakdown).reduce((sum, c) => sum + c.budget, 0);
  const remaining = totalBudget - totalSpent;
  const usageRate = totalBudget > 0 ? (totalSpent / totalBudget) * 100 : 0;

  return {
    month,
    totalBudget,
    totalSpent,
    remaining,
    usageRate,
    categoryBreakdown,
  };
}

export async function getQuarterlyTotal(
  year: number,
  quarter: 1 | 2 | 3 | 4
): Promise<number> {
  const startMonth = (quarter - 1) * 3 + 1;
  const months = [startMonth, startMonth + 1, startMonth + 2];

  let total = 0;
  for (const m of months) {
    const monthKey = `${year}-${String(m).padStart(2, '0')}`;
    total += await getMonthlyTotal(monthKey);
  }
  return total;
}

export async function getHalfYearTotal(
  year: number,
  half: 1 | 2
): Promise<number> {
  const startMonth = half === 1 ? 1 : 7;
  let total = 0;
  for (let m = startMonth; m < startMonth + 6; m++) {
    const monthKey = `${year}-${String(m).padStart(2, '0')}`;
    total += await getMonthlyTotal(monthKey);
  }
  return total;
}

export async function getYearlyTotal(year: number): Promise<number> {
  let total = 0;
  for (let m = 1; m <= 12; m++) {
    const monthKey = `${year}-${String(m).padStart(2, '0')}`;
    total += await getMonthlyTotal(monthKey);
  }
  return total;
}

export async function getExpectedSpendingRange(
  month: string
): Promise<{ min: number; max: number; current: number }> {
  const budget = await getMonthlyBudget(month);
  const today = new Date();
  const currentMonth = month === getCurrentMonth();

  if (!currentMonth) {
    return { min: 0, max: budget, current: budget };
  }

  const daysInMonth = new Date(
    today.getFullYear(),
    today.getMonth() + 1,
    0
  ).getDate();
  const dayOfMonth = today.getDate();
  const progressRate = dayOfMonth / daysInMonth;

  const expected = budget * progressRate;
  const margin = budget * 0.1;

  return {
    min: Math.max(0, expected - margin),
    max: expected + margin,
    current: expected,
  };
}

export async function getSpendingStatus(
  month: string
): Promise<'under' | 'normal' | 'over'> {
  const { max } = await getExpectedSpendingRange(month);
  const spent = await getMonthlyTotal(month);

  if (spent < max * 0.9) return 'under';
  if (spent > max * 1.1) return 'over';
  return 'normal';
}

// ==================== 이미지 Storage ====================

const RECEIPT_BUCKET = 'receipt-images';

/**
 * 영수증/캡쳐 이미지를 Supabase Storage에 업로드
 * @param file - 업로드할 파일 (File 또는 Blob)
 * @param fileName - 파일명 (선택, 기본값은 timestamp 기반)
 * @returns 업로드된 이미지의 Storage 경로 (user_id/filename)
 */
export async function uploadReceiptImage(
  file: File | Blob,
  fileName?: string
): Promise<string> {
  const supabase = getSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) throw new Error('Not authenticated');

  // 파일명 생성: user_id/timestamp_random.확장자
  const timestamp = Date.now();
  const random = Math.random().toString(36).substring(2, 8);
  const extension = file.type.split('/')[1] || 'jpg';
  const finalFileName = fileName || `${timestamp}_${random}.${extension}`;
  const filePath = `${user.id}/${finalFileName}`;

  const { error } = await supabase.storage
    .from(RECEIPT_BUCKET)
    .upload(filePath, file, {
      contentType: file.type,
      upsert: false,
    });

  if (error) {
    console.error('Error uploading image:', error);
    throw error;
  }

  return filePath;
}

/**
 * Storage 경로로부터 서명된 URL 생성 (1시간 유효)
 * @param filePath - Storage 경로 (user_id/filename)
 * @returns 서명된 URL
 */
export async function getReceiptImageUrl(filePath: string): Promise<string | null> {
  if (!filePath) return null;

  const supabase = getSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  // 보안: 자신의 이미지만 접근 가능
  if (!filePath.startsWith(user.id)) {
    console.error('Unauthorized access to image');
    return null;
  }

  const { data, error } = await supabase.storage
    .from(RECEIPT_BUCKET)
    .createSignedUrl(filePath, 3600); // 1시간

  if (error) {
    console.error('Error getting signed URL:', error);
    return null;
  }

  return data?.signedUrl || null;
}

/**
 * Storage에서 이미지 삭제
 * @param filePath - Storage 경로 (user_id/filename)
 */
export async function deleteReceiptImage(filePath: string): Promise<void> {
  if (!filePath) return;

  const supabase = getSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) throw new Error('Not authenticated');

  // 보안: 자신의 이미지만 삭제 가능
  if (!filePath.startsWith(user.id)) {
    throw new Error('Unauthorized');
  }

  const { error } = await supabase.storage
    .from(RECEIPT_BUCKET)
    .remove([filePath]);

  if (error) {
    console.error('Error deleting image:', error);
    throw error;
  }
}
