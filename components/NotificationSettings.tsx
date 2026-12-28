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

type PushStatus = 'unsupported' | 'denied' | 'off' | 'on';

// 마이페이지 알림 설정: 받을 곳(메일·카톡·브라우저) + 내보내기 알림 요일 + 새 메일 알림
export function NotificationSettings() {
  const { user } = useAuth();
  const [loaded, setLoaded] = useState(false);
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [notifyNewMail, setNotifyNewMail] = useState(true);
  const [notifyEmail, setNotifyEmail] = useState(true);
  const [notifyKakao, setNotifyKakao] = useState(true);
  const [gmailConnected, setGmailConnected] = useState(false);
  const [kakaoConnected, setKakaoConnected] = useState(false);
  const [push, setPush] = useState<PushStatus>('unsupported');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const db = () => createClient() as unknown as SupabaseClient;

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      const d = db();
      const [settings, gmail, kakao] = await Promise.all([
        d.from('notification_settings').select('reminder_weekdays, notify_new_mail, notify_email, notify_kakao').eq('user_id', user.id).maybeSingle(),
        d.from('gmail_tokens').select('user_id').eq('user_id', user.id).maybeSingle(),
        d.from('kakao_tokens').select('user_id').eq('user_id', user.id).maybeSingle(),
      ]);
      let p: PushStatus = 'unsupported';
      if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) {
        if (Notification.permission === 'denied') p = 'denied';
        else p = (await (await navigator.serviceWorker.ready).pushManager.getSubscription()) ? 'on' : 'off';
      }
      if (cancelled) return;
      const s = settings.data;
      if (s) {
        setWeekdays(s.reminder_weekdays ?? []);
        setNotifyNewMail(s.notify_new_mail ?? true);
        setNotifyEmail(s.notify_email ?? true);
        setNotifyKakao(s.notify_kakao ?? true);
      }
      setGmailConnected(!!gmail.data);
      setKakaoConnected(!!kakao.data);
      setPush(p);
      setLoaded(true);

      const q = new URLSearchParams(window.location.search);
      const k = q.get('kakao'), g = q.get('gmail');
      if (k || g) {
        window.history.replaceState(null, '', '/mypage');
        if (k === 'connected' || g === 'connected') setMsg('연결됐어요! 테스트 알림을 보내보세요.');
        else setMsg('연결하지 못했어요. 다시 시도해주세요.');
      }
    })().catch(() => !cancelled && setLoaded(true));
    return () => { cancelled = true; };
  }, [user]);

  const save = async (patch: Partial<{ reminder_weekdays: number[]; notify_new_mail: boolean; notify_email: boolean; notify_kakao: boolean }>) => {
    if (!user) return;
    const { error } = await db().from('notification_settings').upsert({
      user_id: user.id,
      reminder_weekdays: weekdays,
      notify_new_mail: notifyNewMail,
      notify_email: notifyEmail,
      notify_kakao: notifyKakao,
      ...patch,
      updated_at: new Date().toISOString(),
    });
    setMsg(error ? `설정 저장 실패: ${error.message}` : '저장됨');
  };

  const toggleDay = (d: number) => {
    const next = weekdays.includes(d) ? weekdays.filter((x) => x !== d) : [...weekdays, d].sort();
    setWeekdays(next);
    save({ reminder_weekdays: next });
  };

  const test = async () => {
    setBusy(true);
    setMsg('보내는 중…');
    try {
      const res = await fetch('/api/notify/test', { method: 'POST' });
      const j = await res.json().catch(() => ({}));
      const hints: string[] = [];
      if (j.needGmailAuth) hints.push('메일: Gmail을 (다시) 연결해주세요');
      if (j.needKakaoAuth) hints.push('카톡: 카카오를 (다시) 연결해주세요');
      setMsg([...(j.log ?? [j.error ?? '실패']), ...hints].join(' · '));
    } finally {
      setBusy(false);
    }
  };

  const enablePush = async () => {
    if (!user) return;
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { setPush(perm === 'denied' ? 'denied' : 'off'); return; }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!),
      });
      const json = sub.toJSON();
      const { error } = await db().from('push_subscriptions').upsert({ endpoint: sub.endpoint, user_id: user.id, p256dh: json.keys?.p256dh, auth: json.keys?.auth });
      if (error) throw error;
      setPush('on');
    } catch {
      setMsg('브라우저 알림을 켜지 못했어요.');
    }
  };
  const disablePush = async () => {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (sub) {
      await db().from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
      await sub.unsubscribe();
    }
    setPush('off');
  };

  const chip = (on: boolean) => ({
    flex: 1, padding: '9px 0', borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: 'pointer',
    border: on ? `1.5px solid ${T.accent}` : `1px solid ${T.divider}`,
    background: on ? T.accentSoft : T.bg, color: on ? T.accent : T.textSec,
    fontFamily: 'Pretendard, system-ui, sans-serif',
  });
  const linkBtn = {
    padding: '6px 10px', borderRadius: 8, border: `1px solid ${T.divider}`, background: T.bg,
    color: T.accent, fontSize: 12, fontWeight: 700, cursor: 'pointer', textDecoration: 'none', whiteSpace: 'nowrap' as const,
  };

  const channelRow = ({ label, on, onToggle, connected, connectHref, connectLabel }: {
    label: string; on: boolean; onToggle: (v: boolean) => void; connected: boolean; connectHref: string; connectLabel: string;
  }) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', borderBottom: `1px solid ${T.divider}` }}>
      <label style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 600, color: T.text, cursor: 'pointer' }}>
        <input type="checkbox" checked={on} onChange={(e) => onToggle(e.target.checked)} />
        {label}
        <span style={{ fontSize: 11, fontWeight: 600, color: connected ? '#059669' : T.textTer }}>{connected ? '연결됨' : '미연결'}</span>
      </label>
      <a href={connectHref} style={linkBtn}>{connected ? '다시 연결' : connectLabel}</a>
    </div>
  );

  return (
    <div style={{ background: T.bg, border: `1px solid ${T.divider}`, borderRadius: 18, padding: 20, marginTop: 12 }}>
      <div style={{ fontSize: 15, fontWeight: 700, color: T.text, marginBottom: 4 }}>알림</div>
      <div style={{ fontSize: 12, color: T.textTer, lineHeight: 1.55, marginBottom: 8 }}>
        고른 요일 오전 9시쯤 &lsquo;뱅샐 내보내기&rsquo; 알림을, 새 내보내기 메일이 오면 검수 알림을 보내요. 검수 화면에서 저장해야 가계부에 반영돼요.
      </div>

      {!loaded ? (
        <div style={{ fontSize: 13, color: T.textSec }}>불러오는 중…</div>
      ) : (
        <>
          <div style={{ fontSize: 13, fontWeight: 600, color: T.textSec, marginTop: 8 }}>받을 곳</div>
          {channelRow({
            label: '메일 (내 Gmail로)', on: notifyEmail,
            onToggle: (v) => { setNotifyEmail(v); save({ notify_email: v }); },
            connected: gmailConnected, connectHref: '/api/gmail/auth?next=/mypage', connectLabel: 'Gmail 연결',
          })}
          {channelRow({
            label: '카카오톡 (나와의 채팅)', on: notifyKakao,
            onToggle: (v) => { setNotifyKakao(v); save({ notify_kakao: v }); },
            connected: kakaoConnected, connectHref: '/api/kakao/auth', connectLabel: '카카오 연결',
          })}
          {push !== 'unsupported' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', borderBottom: `1px solid ${T.divider}` }}>
              <span style={{ flex: 1, fontSize: 14, fontWeight: 600, color: T.text }}>
                브라우저 알림 <span style={{ fontSize: 11, color: T.textTer }}>(이 기기)</span>
              </span>
              {push === 'denied'
                ? <span style={{ fontSize: 11, color: T.warn }}>브라우저에서 차단됨</span>
                : <button onClick={push === 'on' ? disablePush : enablePush} style={linkBtn}>{push === 'on' ? '끄기' : '켜기'}</button>}
            </div>
          )}

          <div style={{ fontSize: 13, fontWeight: 600, color: T.textSec, margin: '16px 0 8px' }}>내보내기 알림 요일</div>
          <div style={{ display: 'flex', gap: 6 }}>
            {WEEKDAYS.map((label, d) => (
              <button key={d} onClick={() => toggleDay(d)} style={chip(weekdays.includes(d))}>{label}</button>
            ))}
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, fontSize: 13, color: T.text, cursor: 'pointer' }}>
            <input type="checkbox" checked={notifyNewMail} onChange={(e) => { setNotifyNewMail(e.target.checked); save({ notify_new_mail: e.target.checked }); }} />
            새 뱅샐 메일이 오면 검수 알림 받기
          </label>

          <button
            onClick={test}
            disabled={busy}
            style={{ marginTop: 14, padding: '10px 14px', borderRadius: 10, border: 0, background: T.accent, color: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer', opacity: busy ? 0.6 : 1 }}
          >
            테스트 알림 보내기
          </button>
        </>
      )}
      {msg && <div style={{ fontSize: 12, color: T.textSec, marginTop: 10, lineHeight: 1.5 }}>{msg}</div>}
    </div>
  );
}
