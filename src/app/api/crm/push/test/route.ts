import { NextResponse, type NextRequest } from 'next/server';

import { getAuthenticatedCrmUser } from '@/lib/supabase/route-handler';
import { sendTestPushToUser } from '@/lib/web-push-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** POST /api/crm/push/test — «جرّب إشعار»: sends a test notification to the caller's own devices. */
export async function POST(request: NextRequest) {
  const auth = await getAuthenticatedCrmUser(request);
  if (!auth.user) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  const res = await sendTestPushToUser(auth.user.id);
  return NextResponse.json({ ok: true, ...res }, { headers: { 'Cache-Control': 'no-store' } });
}
