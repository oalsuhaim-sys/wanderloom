'use server';

import {
  getPlacesBankDestinations,
  type PlacesBankDestinations,
} from '@/lib/places-bank';
import { createServerSupabase } from '@/lib/supabase/server';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

/**
 * Server Action — مصدر الحقيقة لدول/مدن بنك الأماكن.
 * يُستخدم من الواجهات العامة والـ CRM بدل القوائم الثابتة.
 */
export async function getPlacesBankDestinationsAction(): Promise<PlacesBankDestinations> {
  try {
    const client = createServerSupabase();
    let countriesClient = client;
    try {
      countriesClient = createSupabaseAdminClient();
    } catch {
      /* مفتاح الخدمة غير متوفر → نكمل بالعميل العام */
    }
    return await getPlacesBankDestinations(client, countriesClient);
  } catch (err) {
    console.error('[getPlacesBankDestinationsAction]', err);
    return { countries: [], citiesByCountry: {} };
  }
}
