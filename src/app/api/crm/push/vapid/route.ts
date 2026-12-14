import { NextResponse } from 'next/server';

import { getVapidKeys } from '@/lib/web-push-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const keys = await getVapidKeys();
  if (!keys) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        error:
          'إشعارات الجوال غير مفعّلة — نفّذ supabase/sql/crm_request_push.sql في Supabase.',
      },
      { status: 503 },
    );
  }

  return NextResponse.json({
    ok: true,
    configured: true,
    publicKey: keys.publicKey,
  });
}
