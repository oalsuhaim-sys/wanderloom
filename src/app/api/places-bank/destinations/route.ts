import { NextResponse } from 'next/server';

import { getPlacesBankDestinations } from '@/lib/places-bank';
import { createServerSupabase } from '@/lib/supabase/server';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/** GET /api/places-bank/destinations → { countries, citiesByCountry } */
export async function GET() {
  try {
    const client = createServerSupabase();
    // جدول الدول يُقرأ بعميل الخدمة (قراءة فقط على الخادم) — صلاحيات القراءة العامة
    // للجدول ممكن ترجّع صفر صفوف بدون خطأ
    let countriesClient = client;
    try {
      countriesClient = createSupabaseAdminClient();
    } catch {
      /* مفتاح الخدمة غير متوفر → نكمل بالعميل العام */
    }
    const data = await getPlacesBankDestinations(client, countriesClient);
    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
      },
    });
  } catch (err) {
    console.error('[api/places-bank/destinations]', err);
    return NextResponse.json(
      { countries: [], citiesByCountry: {}, error: 'failed_to_load_destinations' },
      { status: 500 },
    );
  }
}
