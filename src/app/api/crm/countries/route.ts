import { NextResponse, type NextRequest } from 'next/server';

import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedCrmUser } from '@/lib/supabase/route-handler';

export const dynamic = 'force-dynamic';

/**
 * إدارة الدول المعتمدة (جدول countries) من بنك الأماكن.
 * GET   → كل الدول (حتى الموقوفة)
 * POST  → إضافة دولة { name_ar, name_en?, flag?, cities? }
 * PATCH → تعديل دولة { id, name_ar?, name_en?, flag?, cities?, is_active? }
 * ما فيه حذف — الإيقاف (is_active=false) يخفيها من كل القوائم.
 */

type CountryInput = {
  id?: unknown;
  name_ar?: unknown;
  name_en?: unknown;
  flag?: unknown;
  cities?: unknown;
  is_active?: unknown;
};

// * عشان يشتغل مع جدول الدول الموجود حتى لو ناقصه عمود
const SELECT = '*';

function cleanText(value: unknown, max = 80): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanCities(value: unknown): string[] {
  const list = Array.isArray(value)
    ? value
    : String(value ?? '')
        .split(/[\n,،]+/);
  const out: string[] = [];
  for (const raw of list) {
    const city = cleanText(raw);
    if (city && !out.includes(city)) out.push(city);
  }
  return out.slice(0, 80);
}

function slugCountryId(nameEn: string, nameAr: string): string {
  const base = (nameEn || nameAr)
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^\w\u0600-\u06FF-]/g, '');
  return base.slice(0, 48);
}

async function guard(request: NextRequest) {
  const auth = await getAuthenticatedCrmUser(request);
  if ('error' in auth || !auth.user) {
    return { error: NextResponse.json({ ok: false, error: 'غير مصرح' }, { status: 401 }) };
  }
  return { ok: true as const };
}

function dbError(message: string) {
  const missing = /relation .*countries.* does not exist|column .*does not exist|could not find/i.test(message);
  return NextResponse.json(
    {
      ok: false,
      error: missing
        ? /cities/i.test(message)
          ? 'جدول الدول ما فيه عمود المدن — نفّذ في Supabase: alter table public.countries add column if not exists cities jsonb not null default \'[]\'::jsonb;'
          : 'جدول الدول غير موجود في قاعدة البيانات.'
        : `تعذر حفظ الدولة: ${message}`,
    },
    { status: missing ? 503 : 500 },
  );
}

export async function GET(request: NextRequest) {
  const g = await guard(request);
  if ('error' in g) return g.error;
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.from('countries').select(SELECT).order('sort_order');
  if (error) return dbError(error.message);
  return NextResponse.json({ ok: true, countries: data ?? [] });
}

export async function POST(request: NextRequest) {
  const g = await guard(request);
  if ('error' in g) return g.error;
  const body = (await request.json().catch(() => ({}))) as CountryInput;
  const name_ar = cleanText(body.name_ar);
  if (!name_ar) return NextResponse.json({ ok: false, error: 'اكتب اسم الدولة بالعربي.' }, { status: 400 });
  const name_en = cleanText(body.name_en) || null;
  const id = slugCountryId(name_en ?? '', name_ar);
  if (!id) return NextResponse.json({ ok: false, error: 'اسم الدولة غير صالح.' }, { status: 400 });

  const admin = createSupabaseAdminClient();
  const [byId, byName] = await Promise.all([
    admin.from('countries').select('id, name_ar').eq('id', id).limit(1),
    admin.from('countries').select('id, name_ar').eq('name_ar', name_ar).limit(1),
  ]);
  if (byId.error) return dbError(byId.error.message);
  const existing = byId.data?.[0] ?? byName.data?.[0];
  if (existing) {
    return NextResponse.json(
      { ok: false, error: `الدولة «${existing.name_ar}» موجودة — عدّلها من القائمة.` },
      { status: 409 },
    );
  }

  const { data: last } = await admin.from('countries').select('sort_order').order('sort_order', { ascending: false }).limit(1);
  const sort_order = Number(last?.[0]?.sort_order ?? 0) + 1;

  const { data, error } = await admin
    .from('countries')
    .insert({
      id,
      name_ar,
      flag: cleanText(body.flag, 16),
      sort_order,
      is_active: true,
      // الأعمدة الاختيارية تنرسل بس لو فيها قيمة (الجدول الموجود ممكن ما فيه name_en/cities)
      ...(name_en ? { name_en } : {}),
      ...(cleanCities(body.cities).length ? { cities: cleanCities(body.cities) } : {}),
    })
    .select(SELECT)
    .single();
  if (error) return dbError(error.message);
  return NextResponse.json({ ok: true, country: data });
}

export async function PATCH(request: NextRequest) {
  const g = await guard(request);
  if ('error' in g) return g.error;
  const body = (await request.json().catch(() => ({}))) as CountryInput;
  const id = cleanText(body.id, 64);
  if (!id) return NextResponse.json({ ok: false, error: 'الدولة غير محددة.' }, { status: 400 });

  const patch: Record<string, unknown> = {};
  if (body.name_ar !== undefined) {
    const name_ar = cleanText(body.name_ar);
    if (!name_ar) return NextResponse.json({ ok: false, error: 'اسم الدولة بالعربي مطلوب.' }, { status: 400 });
    patch.name_ar = name_ar;
  }
  if (body.name_en !== undefined) patch.name_en = cleanText(body.name_en) || null;
  if (body.flag !== undefined) patch.flag = cleanText(body.flag, 16);
  if (body.cities !== undefined) patch.cities = cleanCities(body.cities);
  if (body.is_active !== undefined) patch.is_active = Boolean(body.is_active);
  if (!Object.keys(patch).length) return NextResponse.json({ ok: false, error: 'لا يوجد تعديل.' }, { status: 400 });

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.from('countries').update(patch).eq('id', id).select(SELECT).maybeSingle();
  if (error) return dbError(error.message);
  if (!data) return NextResponse.json({ ok: false, error: 'الدولة غير موجودة.' }, { status: 404 });
  return NextResponse.json({ ok: true, country: data });
}
