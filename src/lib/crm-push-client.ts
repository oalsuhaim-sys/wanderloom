'use client';

import { getClientAccessToken } from '@/lib/crm-session-token';

/** Browser side of CRM push: support check, enabling on this device, and the test button. */

export type PushDeviceState = 'unsupported' | 'ios_install' | 'denied' | 'off' | 'on' | 'server_off';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function isIos(): boolean {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

function isStandalone(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function pushSupported(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function getPushDeviceState(): Promise<PushDeviceState> {
  if (typeof window === 'undefined') return 'unsupported';
  // iPhone/iPad: Web Push works only from the app installed on the home screen.
  if (isIos() && !isStandalone()) return 'ios_install';
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'off';
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    return sub ? 'on' : 'off';
  } catch {
    return 'off';
  }
}

/**
 * Subscribes this device and registers it with the CRM. `prompt` asks for permission (must come
 * from a tap); without it, it only refreshes an already-granted device.
 */
export async function enablePushOnThisDevice(opts: { prompt: boolean; employeeId?: string | null }): Promise<PushDeviceState> {
  if (!pushSupported()) return isIos() && !isStandalone() ? 'ios_install' : 'unsupported';
  let permission = Notification.permission;
  if (permission === 'default' && opts.prompt) permission = await Notification.requestPermission();
  if (permission === 'denied') return 'denied';
  if (permission !== 'granted') return 'off';

  const vapidRes = await fetch('/api/crm/push/vapid', { cache: 'no-store' });
  const vapid = (await vapidRes.json().catch(() => ({}))) as { ok?: boolean; publicKey?: string };
  if (!vapidRes.ok || !vapid.ok || !vapid.publicKey) return 'server_off';

  const reg = await navigator.serviceWorker.ready;
  const key = urlBase64ToUint8Array(vapid.publicKey);
  let sub = await reg.pushManager.getSubscription();
  // A subscription made with another key (e.g. before keys were set up) can't receive: renew it.
  const current = sub?.options?.applicationServerKey;
  if (sub && current) {
    const a = new Uint8Array(current);
    if (a.length !== key.length || a.some((b, i) => b !== key[i])) {
      await sub.unsubscribe().catch(() => undefined);
      sub = null;
    }
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });

  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return 'off';
  const token = await getClientAccessToken();
  const res = await fetch('/api/crm/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys, employeeId: opts.employeeId ?? null }),
  });
  if (res.status === 503) return 'server_off';
  return res.ok ? 'on' : 'off';
}

export async function sendTestPush(): Promise<{ sent: number; devices: number } | null> {
  const token = await getClientAccessToken();
  const res = await fetch('/api/crm/push/test', {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) return null;
  const json = (await res.json().catch(() => ({}))) as { ok?: boolean; sent?: number; devices?: number };
  return json.ok ? { sent: json.sent ?? 0, devices: json.devices ?? 0 } : null;
}
