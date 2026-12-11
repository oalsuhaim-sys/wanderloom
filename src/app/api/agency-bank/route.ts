import { NextResponse } from 'next/server';

import { fetchAgencyBankDetailsAction } from '@/app/actions/systemSettingsActions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/agency-bank — the transfer details from «إعدادات الوكالة» (system_settings), the same
 * source the checkout page uses. Public on purpose: every payment page shows these to the client.
 */
export async function GET() {
  const res = await fetchAgencyBankDetailsAction(null, { requireAdmin: false });
  if (!res.ok || !res.data) {
    return NextResponse.json({ ok: false, error: 'unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json({ ok: true, bank: res.data }, { headers: { 'Cache-Control': 'no-store' } });
}
