'use client';

import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { T } from '@/components/ui';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

function urlBase64ToUint8Array(base64: string) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

type Status = 'loading' | 'unsupported' | 'denied' | 'off' | 'on';

// 마이페이지: 뱅샐 내보내기 알림(요일 선택) + 새 메일 알림 설정
export function PushSettings() {
  const { user } = useAuth();
  const [status, setStatus] = useState<Status>('loading');
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [notifyNewMail, setNotifyNewMail] = useState(true);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const db = () => createClient() as unknown as SupabaseClient;

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
      let next: Status = 'unsupported';
      if (supported) {
        if (Notification.permission === 'denied') next = 'denied';
        else {
          const reg = await navigator.serviceWorker.ready;
          next = (await reg.pushManager.getSubscription()) ? 'on' : 'off';
        }
      }
      const { data } = await db()
        .from('notification_settings')
        .select('reminder_weekdays, notify_new_mail')
        .eq('user_id', user.id)
        .maybeSingle();
      if (cancelled) return;
      setStatus(next);
      if (data) {
        setWeekdays(data.reminder_weekdays ?? []);
        setNotifyNewMail(data.notify_new_mail ?? true);
      }
    })().catch(() => !cancelled && setStatus('unsupported'));
    return () => { cancelled = true; };
  }, [user]);

  const saveSettings = async (next: { weekdays?: number[]; notifyNewMail?: boolean }) => {
    if (!user) return;
    const { error } = await db().from('notification_settings').upsert({
      user_id: user.id,
      reminder_weekdays: next.weekdays ?? weekdays,
      notify_new_mail: next.notifyNewMail ?? notifyNewMail,
      updated_at: new Date().toISOString(),
    });
    setMsg(error ? '설정 저장 실패 (notification_settings 테이블 확인)' : '저장됨');
  };

  const enable = async () => {
    if (!user) return;
    setBusy(true);
    setMsg('');
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        setStatus(perm === 'denied' ? 'denied' : 'off');
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!),
      });
      const json = sub.toJSON();
      const { error } = await db().from('push_subscriptions').upsert({
        endpoint: sub.endpoint,
        user_id: user.id,
        p256dh: json.keys?.p256dh,
        auth: json.keys?.auth,
      });
      if (error) throw error;
      await saveSettings({});
      setStatus('on');
      setMsg('이 기기에서 알림을 받아요');
    } catch {
      setMsg('알림을 켜지 못했어요. 다시 시도해주세요.');
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await db().from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
        await sub.unsubscribe();
      }
      setStatus('off');
      setMsg('이 기기 알림을 껐어요');
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setMsg('');
    const res = await fetch('/api/push/test', { method: 'POST' });
    const j = await res.json().catch(() => ({}));
    setMsg(res.ok ? '테스트 알림을 보냈어요' : j.error || '테스트 실패');
  };

  const toggleDay = (d: number) => {
    const next = weekdays.includes(d) ? weekdays.filter((x) => x !== d) : [...weekdays, d].sort();
    setWeekdays(next);
    saveSettings({ weekdays: next });
  };

  const chip = (on: boolean) => ({
    flex: 1, padding: '9px 0', borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: 'pointer',
    border: on ? `1.5px solid ${T.accent}` : `1px solid ${T.divider}`,
    background: on ? T.accentSoft : T.bg, color: on ? T.accent : T.textSec,
    fontFamily: 'Pretendard, system-ui, sans-serif',
  });

  return (
    <div style={{ background: T.bg, border: `1px solid ${T.divider}`, borderRadius: 18, padding: 20, marginTop: 12 }}>
      <div style={{ fontSize: 15, fontWeight: 700, color: T.text, marginBottom: 4 }}>알림</div>
      <div style={{ fontSize: 12, color: T.textTer, lineHeight: 1.55, marginBottom: 14 }}>
        고른 요일 오전 9시쯤 &lsquo;뱅샐 내보내기&rsquo; 알림을 보내고, 새 내보내기 메일이 오면 검수 알림을 보내요.
        저장 버튼을 눌러야 가계부에 반영돼요.
      </div>

      {status === 'loading' && <div style={{ fontSize: 13, color: T.textSec }}>확인 중…</div>}
      {status === 'unsupported' && (
        <div style={{ fontSize: 13, color: T.textSec, lineHeight: 1.6 }}>
          이 화면에서는 웹 푸시를 쓸 수 없어요. 맥은 사파리·크롬에서, 아이폰은 홈 화면에 추가한 캐시북에서 켜주세요.
        </div>
      )}
      {status === 'denied' && (
        <div style={{ fontSize: 13, color: T.warn, lineHeight: 1.6 }}>
          알림이 차단돼 있어요. 브라우저(또는 기기) 설정에서 이 사이트 알림을 허용한 뒤 다시 열어주세요.
        </div>
      )}
      {(status === 'off' || status === 'on') && (
        <>
          <button
            onClick={status === 'on' ? disable : enable}
            disabled={busy}
            style={{
              width: '100%', padding: '12px', borderRadius: 12, border: 0, cursor: 'pointer',
              background: status === 'on' ? T.bgMuted : T.accent, color: status === 'on' ? T.textSec : '#fff',
              fontSize: 14, fontWeight: 700, opacity: busy ? 0.6 : 1, fontFamily: 'Pretendard, system-ui, sans-serif',
            }}
          >
            {status === 'on' ? '이 기기 알림 끄기' : '이 기기에서 알림 받기'}
          </button>

          <div style={{ fontSize: 13, fontWeight: 600, color: T.textSec, margin: '16px 0 8px' }}>내보내기 알림 요일</div>
          <div style={{ display: 'flex', gap: 6 }}>
            {WEEKDAYS.map((label, d) => (
              <button key={d} onClick={() => toggleDay(d)} style={chip(weekdays.includes(d))}>{label}</button>
            ))}
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, fontSize: 13, color: T.text, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={notifyNewMail}
              onChange={(e) => { setNotifyNewMail(e.target.checked); saveSettings({ notifyNewMail: e.target.checked }); }}
            />
            새 뱅샐 메일이 오면 검수 알림 받기 (Gmail 연결 필요)
          </label>

          {status === 'on' && (
            <button
              onClick={test}
              style={{ marginTop: 14, padding: '8px 12px', borderRadius: 10, border: `1px solid ${T.divider}`, background: 'transparent', color: T.textSec, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
            >
              테스트 알림 보내기
            </button>
          )}
        </>
      )}
      {msg && <div style={{ fontSize: 12, color: T.textSec, marginTop: 10 }}>{msg}</div>}
    </div>
  );
}
