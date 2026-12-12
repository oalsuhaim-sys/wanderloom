import { NextResponse, type NextRequest } from 'next/server';

import { hasCrmPermission } from '@/lib/crm-permissions';
import { getAuthenticatedCrmUser } from '@/lib/supabase/route-handler';
import { loadTailorPlanForStaff, saveTailorDaysByStaff, TailorError, toStaffPlan } from '@/lib/tailor-now-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

async function guard(request: NextRequest) {
  const auth = await getAuthenticatedCrmUser(request);
  if (!auth.user) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  if (!hasCrmPermission(auth.access, 'can_access_itineraries')) {
    return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 });
  }
  return null;
}

/** GET /api/crm/tailor-now/[id] — the full plan for the staff editor (all days). */
export async function GET(request: NextRequest, { params }: Ctx) {
  const denied = await guard(request);
  if (denied) return denied;
  const { id } = await params;
  try {
    const row = await loadTailorPlanForStaff(id);
    if (!row) return NextResponse.json({ ok: false, error: 'not_found' }, { status: 404 });
    return NextResponse.json({ ok: true, plan: toStaffPlan(row) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[api/crm/tailor-now/[id]] load failed:', err);
    return NextResponse.json({ ok: false, error: 'server_error' }, { status: 500 });
  }
}

/** PATCH /api/crm/tailor-now/[id] — save days edited by hand. Body: { days: TailorDay[], baseUpdatedAt }. */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const denied = await guard(request);
  if (denied) return denied;
  const { id } = await params;
  let body: { days?: unknown; baseUpdatedAt?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'invalid_body' }, { status: 400 });
  }
  try {
    const row = await saveTailorDaysByStaff(id, body.days, body.baseUpdatedAt);
    return NextResponse.json({ ok: true, plan: toStaffPlan(row) });
  } catch (err) {
    if (err instanceof TailorError) return NextResponse.json({ ok: false, error: err.code }, { status: err.status });
    console.error('[api/crm/tailor-now/[id]] save failed:', err);
    return NextResponse.json({ ok: false, error: 'server_error' }, { status: 500 });
  }
}
