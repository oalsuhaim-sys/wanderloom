import { NextResponse, type NextRequest } from 'next/server';

import { CRM_LAUNCH_LEAD_SOURCE } from '@/lib/crm-launch-lead';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedCrmUser } from '@/lib/supabase/route-handler';
import { parseTotalProfit, resolveVipSpendingTier } from '@/lib/vip-spending-tier';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function daysBetween(start: string, end: string): number {
  const a = Date.parse(`${start}T00:00:00Z`);
  const b = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 7;
  return Math.min(90, Math.max(1, Math.round((b - a) / 86_400_000) + 1));
}

const isMissingColumn = (m: string) => /column|schema cache|does not exist/i.test(m);
const isStatusConstraint = (m: string) => /check constraint|status/i.test(m);

/**
 * POST /api/crm/clients/[id]/new-trip — «إطلاق رحلة جديدة» from a client file.
 * Opens a NEW request (lead) linked to the client, placed on the requests board («اجتماع العميل»)
 * so it moves through the usual stages (quote → payment → itinerary) — instead of an empty itinerary.
 * Body: { destination, startDate, endDate, expectedProfit }.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedCrmUser(request);
  if ('error' in auth || !auth.user) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });

  const { id } = await params;
  const clientKey: string | number = /^\d+$/.test(id) ? Number(id) : id;
  console.info('[api/crm/clients/new-trip] called', { clientId: id });

  let body: { destination?: unknown; startDate?: unknown; endDate?: unknown; expectedProfit?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'بيانات غير صالحة.' }, { status: 400 });
  }
  const destination = String(body.destination ?? '').trim().slice(0, 120);
  const startDate = String(body.startDate ?? '').trim();
  const endDate = String(body.endDate ?? '').trim();
  const expectedProfit = parseTotalProfit(body.expectedProfit);
  if (!destination) return NextResponse.json({ ok: false, error: 'أدخل وجهة الرحلة.' }, { status: 400 });
  if (!DATE_RE.test(startDate) || !DATE_RE.test(endDate)) {
    return NextResponse.json({ ok: false, error: 'أدخل تاريخ البداية والنهاية.' }, { status: 400 });
  }
  if (endDate < startDate) return NextResponse.json({ ok: false, error: 'تاريخ النهاية يجب أن يكون بعد البداية.' }, { status: 400 });

  const admin = createSupabaseAdminClient();
  const { data: client, error: clientErr } = await admin.from('clients').select('*').eq('id', clientKey).maybeSingle();
  if (clientErr || !client) return NextResponse.json({ ok: false, error: 'لم نجد العميل.' }, { status: 404 });
  const c = client as Record<string, unknown>;
  const name = String(c.name ?? '').trim() || 'عميل';
  const phone = String(c.phone_wa ?? c.phone ?? '').trim();
  if (!phone) return NextResponse.json({ ok: false, error: 'العميل بدون رقم جوال — أضفه في ملفه أولاً.' }, { status: 400 });

  const row: Record<string, unknown> = {
    full_name: name,
    phone_wa: phone,
    email: String(c.email ?? '').trim() || null,
    client_id: clientKey,
    destinations: [destination],
    travel_date: startDate,
    travel_days: daysBetween(startDate, endDate),
    travelers_count: 1,
    interests: [],
    food_preferences: [],
    accommodation_type: [],
    final_thoughts: `رحلة جديدة لعميل سابق — أُطلقت من ملف العميل · ${startDate} إلى ${endDate}${
      expectedProfit > 0 ? ` · الفائدة المتوقعة ${expectedProfit.toLocaleString('en-US')} ريال` : ''
    }`,
    form_type: 'trip_log',
    lead_source: CRM_LAUNCH_LEAD_SOURCE,
    // A returning client the team already knows: straight onto the requests board (no radar gate).
    status: 'meeting',
  };

  // Tolerate older schemas: drop missing optional columns, fall back to the legacy «new» status.
  let lead: { id: string } | null = null;
  let lastError = '';
  for (let attempt = 0; attempt < 5 && !lead; attempt += 1) {
    const { data, error } = await admin.from('leads').insert(row as never).select('id').single();
    if (!error && data) {
      lead = data as { id: string };
      break;
    }
    lastError = error?.message ?? '';
    if (isMissingColumn(lastError)) {
      const col = ['client_id', 'lead_source', 'email', 'travel_date'].find((k) => lastError.includes(k) && k in row);
      if (!col) break;
      delete row[col];
    } else if (/invalid input syntax|uuid|bigint|integer/i.test(lastError) && 'client_id' in row) {
      // leads.client_id typed differently from this client's id: link by phone instead.
      delete row.client_id;
    } else if (isStatusConstraint(lastError) && row.status === 'meeting') {
      row.status = 'quote_stage';
    } else if (isStatusConstraint(lastError) && row.status !== 'new') {
      row.status = 'new';
    } else {
      break;
    }
  }
  if (!lead) {
    console.error('[api/crm/clients/new-trip] lead insert failed:', lastError);
    return NextResponse.json({ ok: false, error: `تعذّر إنشاء الطلب: ${lastError.slice(0, 160)}` }, { status: 500 });
  }

  // Same as before: the expected profit counts toward the client's total and VIP tier.
  const newTotalProfit = parseTotalProfit(c.total_profit) + expectedProfit;
  const newVipTier = resolveVipSpendingTier(newTotalProfit);
  if (expectedProfit > 0) {
    const upd = await admin.from('clients').update({ total_profit: newTotalProfit, vip_tier: newVipTier }).eq('id', clientKey);
    if (upd.error) console.warn('[api/crm/clients/new-trip] profit update skipped:', upd.error.message);
  }

  console.info('[api/crm/clients/new-trip] request created', { leadId: lead.id, status: row.status });
  return NextResponse.json({ ok: true, leadId: lead.id, newTotalProfit, newVipTier });
}
