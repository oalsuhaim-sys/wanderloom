import { NextResponse, type NextRequest } from 'next/server';

import { hasCrmPermission } from '@/lib/crm-permissions';
import { getAuthenticatedCrmUser } from '@/lib/supabase/route-handler';
import { loadTailorPlanForStaff, searchPlacesForStaff } from '@/lib/tailor-now-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/crm/tailor-now/[id]/places?city=&q= — places bank search for the editor (plan's country). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedCrmUser(request);
  if (!auth.user) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  if (!hasCrmPermission(auth.access, 'can_access_itineraries')) {
    return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 });
  }
  const { id } = await params;
  const url = new URL(request.url);
  try {
    const row = await loadTailorPlanForStaff(id);
    if (!row) return NextResponse.json({ ok: false, error: 'not_found' }, { status: 404 });
    const places = await searchPlacesForStaff(row, url.searchParams.get('city') ?? '', url.searchParams.get('q') ?? '');
    return NextResponse.json({ ok: true, places }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[api/crm/tailor-now/[id]/places] failed:', err);
    return NextResponse.json({ ok: false, error: 'server_error' }, { status: 500 });
  }
}
