/**
 * Custom service-worker code, bundled by @ducanh2912/next-pwa into public/sw.js (default
 * customWorkerSrc "worker"). Shows CRM push notifications and opens the right page on tap.
 *
 * Local minimal types: the project's TS config uses the DOM lib, not "webworker".
 */

type PushMessage = { title?: string; body?: string; url?: string; tag?: string };
type WaitUntilEvent = { waitUntil(p: Promise<unknown>): void };
type PushLikeEvent = WaitUntilEvent & { data?: { json(): unknown; text(): string } | null };
type ClickLikeEvent = WaitUntilEvent & { notification: Notification };
type WindowClientLike = { url: string; focus(): Promise<unknown>; navigate?(url: string): Promise<unknown> };
type SwScope = {
  registration: ServiceWorkerRegistration;
  location: Location;
  clients: {
    matchAll(o: { type: 'window'; includeUncontrolled: boolean }): Promise<WindowClientLike[]>;
    openWindow(url: string): Promise<unknown>;
  };
  addEventListener(type: 'push', fn: (e: PushLikeEvent) => void): void;
  addEventListener(type: 'notificationclick', fn: (e: ClickLikeEvent) => void): void;
};

const sw = self as unknown as SwScope;

function readMessage(e: PushLikeEvent): PushMessage {
  if (!e.data) return {};
  try {
    return (e.data.json() as PushMessage) ?? {};
  } catch {
    return { body: e.data.text() };
  }
}

sw.addEventListener('push', (e) => {
  const msg = readMessage(e);
  const title = msg.title || 'Wanderloom CRM';
  e.waitUntil(
    sw.registration.showNotification(title, {
      body: msg.body || '',
      tag: msg.tag || undefined,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      dir: 'rtl',
      lang: 'ar',
      data: { url: msg.url || '/crm' },
    }),
  );
});

sw.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const raw = (e.notification.data as { url?: string } | null)?.url || '/crm';
  // Same-origin pages only.
  const target = new URL(raw, sw.location.origin);
  const url = target.origin === sw.location.origin ? target.href : `${sw.location.origin}/crm`;
  e.waitUntil(
    (async () => {
      const wins = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = wins.find((w) => new URL(w.url).origin === sw.location.origin);
      if (open) {
        await open.focus();
        if (open.navigate) await open.navigate(url);
        return;
      }
      await sw.clients.openWindow(url);
    })(),
  );
});

export {};
