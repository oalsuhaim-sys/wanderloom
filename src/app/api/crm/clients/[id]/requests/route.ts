import { NextResponse, type NextRequest } from 'next/server';

import { LEAD_STATUS_LABEL_AR, normalizeLeadStatus, type LeadStatus } from '@/lib/lead-status';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedCrmUser } from '@/lib/supabase/route-handler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Closed stages: not shown as «طلب جاري». */
const CLOSED: LeadStatus[] = ['radar_rejected', 'delivered', 'converted', 'interest_only'];

type LeadRow = {
  id: string;
  destinations?: unknown;
  status?: unknown;
  created_at?: string | null;
  travel_date?: string | null;
  travel_days?: number | null;
};

/**
 * GET /api/crm/clients/[id]/requests — the client's open requests (leads linked by client_id or by
 * the same phone), newest first, with their pipeline stage.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedCrmUser(request);
  if ('error' in auth || !auth.user) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });

  const { id } = await params;
  const clientKey: string | number = /^\d+$/.test(id) ? Number(id) : id;
  const admin = createSupabaseAdminClient();
  const { data: client } = await admin.from('clients').select('*').eq('id', clientKey).maybeSingle();
  if (!client) return NextResponse.json({ ok: false, error: 'not_found' }, { status: 404 });
  const phone = String((client as Record<string, unknown>).phone_wa ?? (client as Record<string, unknown>).phone ?? '').trim();

  const cols = 'id, destinations, status, created_at, travel_date, travel_days';
  const rows = new Map<string, LeadRow>();
  const byClient = await admin.from('leads').select(cols).eq('client_id', clientKey).order('created_at', { ascending: false }).limit(20);
  if (!byClient.error) for (const r of (byClient.data ?? []) as LeadRow[]) rows.set(r.id, r);
  if (phone) {
    const byPhone = await admin.from('leads').select(cols).eq('phone_wa', phone).order('created_at', { ascending: false }).limit(20);
    if (!byPhone.error) for (const r of (byPhone.data ?? []) as LeadRow[]) rows.set(r.id, r);
  }

  const requests = [...rows.values()]
    .map((r) => {
      const stage = normalizeLeadStatus(r.status);
      return {
        id: r.id,
        destination: Array.isArray(r.destinations) ? r.destinations.map(String).filter(Boolean).join('، ') : '',
        stage,
        stageLabel: LEAD_STATUS_LABEL_AR[stage],
        createdAt: r.created_at ?? null,
        travelDate: r.travel_date ?? null,
        travelDays: r.travel_days ?? null,
      };
    })
    .filter((r) => !CLOSED.includes(r.stage))
    .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));

  return NextResponse.json({ ok: true, requests }, { headers: { 'Cache-Control': 'no-store' } });
}
