// Gmail에서 뱅크샐러드 내보내기 메일의 첨부(암호 zip → xlsx)를 가져오는 서버 전용 유틸.
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter, configure } from '@zip.js/zip.js';

configure({ useWebWorkers: false });

// 읽기(뱅샐 메일 첨부) + 보내기(나에게 알림 메일)
export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send';
export const BANKSALAD_SENDER = 'export-noreply@banksalad.com';

export function redirectUri(origin: string) {
  return `${origin}/api/gmail/callback`;
}

export class GmailAuthError extends Error {}

export async function exchangeCode(code: string, origin: string): Promise<string> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri(origin),
      grant_type: 'authorization_code',
    }),
  });
  const json = await res.json();
  if (!res.ok || !json.refresh_token) {
    throw new Error(json.error_description || json.error || '구글 토큰 발급 실패');
  }
  return json.refresh_token as string;
}

export async function refreshAccessToken(refreshToken: string): Promise<string> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      grant_type: 'refresh_token',
    }),
  });
  const json = await res.json();
  if (!res.ok) {
    // invalid_grant = 토큰 만료/권한 취소 → 다시 연결 필요
    if (json.error === 'invalid_grant') throw new GmailAuthError('Gmail 연결이 만료됐어요.');
    throw new Error(json.error_description || json.error || '구글 토큰 갱신 실패');
  }
  return json.access_token as string;
}

async function gmailGet<T>(path: string, accessToken: string): Promise<T> {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });
  if (res.status === 401) throw new GmailAuthError('Gmail 권한이 없어요.');
  if (!res.ok) throw new Error(`Gmail API 오류 (${res.status})`);
  return res.json() as Promise<T>;
}

export class GmailScopeError extends Error {}

// 내 Gmail 주소
export async function gmailAddress(accessToken: string): Promise<string> {
  const p = await gmailGet<{ emailAddress: string }>('profile', accessToken);
  return p.emailAddress;
}

// 나에게 HTML 메일 보내기 (gmail.send 권한 필요)
export async function sendMailToSelf(accessToken: string, subject: string, html: string): Promise<void> {
  const to = await gmailAddress(accessToken);
  const b64 = (t: string) => Buffer.from(t, 'utf8').toString('base64');
  const raw = [
    `To: ${to}`,
    `From: ${to}`,
    `Subject: =?UTF-8?B?${b64(subject)}?=`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64(html),
  ].join('\r\n');
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: Buffer.from(raw, 'utf8').toString('base64url') }),
  });
  if (res.status === 401) throw new GmailAuthError('Gmail 권한이 없어요.');
  if (res.status === 403) throw new GmailScopeError('메일 보내기 권한이 없어요. Gmail을 다시 연결해주세요.');
  if (!res.ok) throw new Error(`메일 발송 실패 (${res.status})`);
}

interface MessagePart {
  filename?: string;
  mimeType?: string;
  body?: { attachmentId?: string; size?: number };
  parts?: MessagePart[];
}
interface Message {
  id: string;
  internalDate: string;
  payload: MessagePart & { headers?: { name: string; value: string }[] };
}

function findAttachment(part: MessagePart): MessagePart | null {
  const name = (part.filename || '').toLowerCase();
  if (part.body?.attachmentId && (name.endsWith('.zip') || name.endsWith('.xlsx'))) return part;
  for (const p of part.parts || []) {
    const found = findAttachment(p);
    if (found) return found;
  }
  return null;
}

// 가장 최근 뱅샐 내보내기 메일의 id·수신시각 (알림 판단용, 첨부는 안 받음)
export async function latestBanksaladMail(accessToken: string): Promise<{ id: string; date: number } | null> {
  const q = encodeURIComponent(`from:${BANKSALAD_SENDER} has:attachment`);
  const list = await gmailGet<{ messages?: { id: string }[] }>(`messages?q=${q}&maxResults=1`, accessToken);
  const id = list.messages?.[0]?.id;
  if (!id) return null;
  const msg = await gmailGet<{ internalDate: string }>(`messages/${id}?format=minimal`, accessToken);
  return { id, date: Number(msg.internalDate) };
}

export interface BanksaladFile {
  messageId: string;
  fileName: string;
  mailDate: string; // ISO
  subject: string;
  xlsx: Uint8Array;
}

// 가장 최근 뱅크샐러드 내보내기 메일의 엑셀을 꺼낸다.
export async function fetchLatestBanksaladXlsx(accessToken: string): Promise<BanksaladFile | null> {
  const q = encodeURIComponent(`from:${BANKSALAD_SENDER} has:attachment`);
  const list = await gmailGet<{ messages?: { id: string }[] }>(`messages?q=${q}&maxResults=1`, accessToken);
  const id = list.messages?.[0]?.id;
  if (!id) return null;

  const msg = await gmailGet<Message>(`messages/${id}?format=full`, accessToken);
  const att = findAttachment(msg.payload);
  if (!att?.body?.attachmentId) throw new Error('메일에서 첨부파일을 찾지 못했어요.');

  const data = await gmailGet<{ data: string }>(`messages/${id}/attachments/${att.body.attachmentId}`, accessToken);
  const bytes = new Uint8Array(Buffer.from(data.data, 'base64url'));
  const subject = msg.payload.headers?.find((h) => h.name.toLowerCase() === 'subject')?.value || '';
  const mailDate = new Date(Number(msg.internalDate)).toISOString();
  const attName = att.filename || 'banksalad';

  if (attName.toLowerCase().endsWith('.xlsx')) {
    return { messageId: id, fileName: attName, mailDate, subject, xlsx: bytes };
  }
  const { name, xlsx } = await unzipXlsx(bytes);
  return { messageId: id, fileName: name, mailDate, subject, xlsx };
}

// 암호 걸린 zip에서 xlsx 꺼내기 (뱅샐은 ZipCrypto 암호 zip으로 보냄)
export async function unzipXlsx(zipBytes: Uint8Array): Promise<{ name: string; xlsx: Uint8Array }> {
  const password = process.env.BANKSALAD_FILE_PASSWORD;
  const reader = new ZipReader(new Uint8ArrayReader(zipBytes));
  try {
    const entries = await reader.getEntries();
    const entry = entries.find((e) => !e.directory && e.filename.toLowerCase().endsWith('.xlsx'));
    if (!entry || !entry.getData) throw new Error('압축파일 안에 엑셀이 없어요.');
    if (entry.encrypted && !password) throw new Error('BANKSALAD_FILE_PASSWORD가 설정되지 않았어요.');
    try {
      const xlsx = await entry.getData(new Uint8ArrayWriter(), { password });
      return { name: entry.filename, xlsx };
    } catch (e) {
      if (String(e).toLowerCase().includes('password')) throw new Error('엑셀 압축 비밀번호가 맞지 않아요. BANKSALAD_FILE_PASSWORD를 확인해주세요.');
      throw e;
    }
  } finally {
    await reader.close();
  }
}
