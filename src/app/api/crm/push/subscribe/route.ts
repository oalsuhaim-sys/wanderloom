import { NextResponse, type NextRequest } from 'next/server';

import { upsertCrmPushSubscription } from '@/lib/web-push-server';
import { getAuthenticatedCrmUser } from '@/lib/supabase/route-handler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
};

export async function POST(request: NextRequest) {
  let body: {
    endpoint?: string;
    keys?: { p256dh?: string; auth?: string };
    employeeId?: string | null;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'invalid_json' }, { status: 400 });
  }

  const endpoint = String(body.endpoint ?? '').trim();
  const p256dh = String(body.keys?.p256dh ?? '').trim();
  const auth = String(body.keys?.auth ?? '').trim();
  if (!endpoint || !p256dh || !auth) {
    return NextResponse.json(
      { ok: false, error: 'subscription ناقصة' },
      { status: 400, headers: NO_STORE },
    );
  }

  let userId: string | null = null;
  let employeeId: string | null = body.employeeId
    ? String(body.employeeId).trim()
    : null;

  try {
    // CRM staff only (the same check every /api/crm route uses), not any signed-in account.
    const session = await getAuthenticatedCrmUser(request);
    if (!('error' in session) && session.user?.id && !session.access?.is_suspended) {
      userId = session.user.id;
      if (!employeeId && session.employeeRow?.id != null) {
        employeeId = String(session.employeeRow.id);
      }
    }
  } catch {
    /* handled below */
  }

  // Notifications carry client names: only signed-in CRM users may register a device.
  if (!userId) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  }

  const result = await upsertCrmPushSubscription({
    endpoint,
    p256dh,
    auth,
    userId,
    employeeId,
    userAgent: request.headers.get('user-agent'),
  });

  if (!result.ok) {
    const status = result.error.includes('جدول') ? 503 : 500;
    return NextResponse.json(
      { ok: false, error: result.error },
      { status, headers: NO_STORE },
    );
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
