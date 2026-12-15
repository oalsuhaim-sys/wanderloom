import { timingSafeEqual } from 'node:crypto';

import { NextResponse, type NextRequest } from 'next/server';

import { CRM_LAUNCH_LEAD_SOURCE } from '@/lib/crm-launch-lead';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { notifyCrmRequest, type PushPayload } from '@/lib/web-push-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/push/hook — called by the database (pg_net, supabase/sql/crm_request_push.sql) when a
 * new request lands. Body: { table, event, id }. Verified with the hook secret kept in
 * crm_push_config; reads the record and notifies every CRM device.
 */

const TABLES = new Set(['leads', 'tailor_plans', 'invoices', 'partner_applications', 'leaders', 'experts']);

type Row = Record<string, unknown>;

const txt = (v: unknown, max = 80) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const list = (v: unknown) =>
  Array.isArray(v) ? v.map((x) => txt(x, 40)).filter(Boolean).join('، ') : txt(v, 60);
const sar = (v: unknown) => `${num(v).toLocaleString('en-US')} ريال`;

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
}

const LEAD_KIND: Record<string, string> = {
  trip_log: 'طلب رحلة',
  contact: 'تواصل',
  group_trip: 'تسجيل في قروب',
};

function buildPayload(table: string, event: string, row: Row): PushPayload | null {
  const id = txt(row.id, 64);
  switch (table) {
    case 'leads': {
      // Opened by the team from a client file — not an incoming request.
      if (txt(row.lead_source, 40) === CRM_LAUNCH_LEAD_SOURCE) return null;
      const kind = LEAD_KIND[txt(row.form_type, 30)] ?? 'طلب جديد';
      const who = txt(row.full_name) || txt(row.phone_wa) || 'عميل';
      const bits = [list(row.destinations), row.travel_days ? `${num(row.travel_days)} أيام` : '', row.travelers_count ? `${num(row.travelers_count)} مسافرين` : '']
        .filter(Boolean)
        .join(' · ');
      return { title: `${kind} · ${who}`, body: bits || 'طلب جديد من الموقع', url: `/crm/radar/${id}`, tag: `lead-${id}` };
    }
    case 'tailor_plans': {
      const who = txt(row.full_name) || 'عميل';
      const where = txt(row.country_label) || txt(row.country_id);
      if (event === 'receipt') {
        return { title: `إيصال تحويل · فصّل الآن`, body: `${who} · ${where} · ${sar(row.total_price)} — راجعه وافتح الأيام`, url: '/crm/tailor-now', tag: `tailor-receipt-${id}` };
      }
      return { title: `خطة «فصّل الآن» جديدة · ${who}`, body: `${where} · ${num(row.days_total)} أيام · ${sar(row.total_price)}`, url: '/crm/tailor-now', tag: `tailor-${id}` };
    }
    case 'invoices': {
      const quoteId = txt(row.quote_id, 64);
      return {
        title: 'إيصال تحويل جديد',
        body: `${txt(row.trip_title) || 'فاتورة'} · ${sar(row.amount)} — بانتظار الاعتماد`,
        url: quoteId ? `/crm/quotations/edit/${encodeURIComponent(quoteId)}` : '/crm/quotations',
        tag: `invoice-receipt-${id}`,
      };
    }
    case 'partner_applications':
      return { title: `طلب شراكة · ${txt(row.name) || 'شريك'}`, body: list(row.preferred_destinations) || txt(row.partner_kind) || 'طلب جديد', url: '/crm/partners-radar', tag: `partner-${id}` };
    case 'leaders':
      return { title: `طلب انضمام ليدر · ${txt(row.name) || 'ليدر'}`, body: list(row.preferred_destinations) || 'طلب جديد', url: '/crm/partners-radar', tag: `leader-${id}` };
    case 'experts':
      return { title: `طلب انضمام خبير · ${txt(row.name) || 'خبير'}`, body: txt(row.specialty) || list(row.preferred_destinations) || 'طلب جديد', url: '/crm/partners-radar', tag: `expert-${id}` };
    default:
      return null;
  }
}

export async function POST(request: NextRequest) {
  let admin;
  try {
    admin = createSupabaseAdminClient();
  } catch {
    return NextResponse.json({ ok: false, error: 'server_config' }, { status: 503 });
  }

  const { data: cfg } = await admin.from('crm_push_config').select('hook_secret').eq('id', 1).maybeSingle();
  const secret = txt((cfg as { hook_secret?: unknown } | null)?.hook_secret, 200);
  if (!secret || !sameSecret(request.headers.get('x-hook-secret') ?? '', secret)) {
    return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 });
  }

  let body: { table?: unknown; event?: unknown; id?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'invalid_body' }, { status: 400 });
  }
  const table = txt(body.table, 40);
  const event = txt(body.event, 20) || 'new';
  const id = txt(body.id, 64);
  if (!TABLES.has(table) || !id) return NextResponse.json({ ok: false, error: 'bad_request' }, { status: 400 });

  const { data: row, error } = await admin.from(table).select('*').eq('id', id).maybeSingle();
  if (error || !row) return NextResponse.json({ ok: false, error: 'not_found' }, { status: 404 });

  const payload = buildPayload(table, event, row as Row);
  if (!payload) return NextResponse.json({ ok: true, sent: 0 });
  const res = await notifyCrmRequest(payload);
  return NextResponse.json({ ok: true, ...res });
}
