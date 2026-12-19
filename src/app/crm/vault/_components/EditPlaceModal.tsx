'use client';

import { useEffect, useState } from 'react';
import { allowedBookingTypesForCategory } from '@/lib/place-booking';
import toast from 'react-hot-toast';

import PlaceHoursEditor, { type HoursMode, type HoursRow } from './PlaceHoursEditor';
import { CRM_BTN_PRIMARY, CRM_INPUT, CRM_MODAL_PANEL } from '@/lib/crm-luxury-ui';
import { parseStoredHours, periodsToWeekRows, weekRowsToStored } from '@/lib/place-hours';
import { supabase } from '@/lib/supabase';

export type EditablePlace = {
  id: string;
  name?: string | null;
  country?: string | null;
  city?: string | null;
  branch_name?: string | null;
  map_url?: string | null;
  maps_url?: string | null;
  google_maps_url?: string | null;
  sub_tag?: string | null;
  category?: string | null;
  opening_hours?: unknown;
  booking_type?: string | null;
  booking_url?: string | null;
};

type CategoryOption = { id: string; label: string };

type EditPlaceModalProps = {
  place: EditablePlace;
  categoryOptions: CategoryOption[];
  onClose: () => void;
  onSaved: () => void;
};

type PlaceFormData = {
  name: string;
  country: string;
  city: string;
  branch_name: string;
  map_url: string;
  sub_tag: string;
  category: string;
  booking_type: '' | 'tickets' | 'table';
  booking_url: string;
};

function resolveBookingType(place: EditablePlace): '' | 'tickets' | 'table' {
  const v = String(place?.booking_type ?? '').trim().toLowerCase();
  return v === 'tickets' || v === 'table' ? v : '';
}

function resolveMapUrl(place: EditablePlace): string {
  return String(place.map_url || place.maps_url || place.google_maps_url || '').trim();
}

export default function EditPlaceModal({
  place,
  categoryOptions,
  onClose,
  onSaved,
}: EditPlaceModalProps) {
  const [formData, setFormData] = useState<PlaceFormData>({
    name: place?.name || '',
    country: place?.country || '',
    city: place?.city || '',
    branch_name: place?.branch_name || '',
    map_url: resolveMapUrl(place),
    sub_tag: place?.sub_tag || '',
    category: place?.category || 'o',
    booking_type: resolveBookingType(place),
    booking_url: String(place?.booking_url ?? ''),
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [storedHours, setStoredHours] = useState(() => parseStoredHours(place?.opening_hours));
  const [lookingUp, setLookingUp] = useState(false);
  const [hoursMode, setHoursMode] = useState<HoursMode>(storedHours?.source === 'manual' ? 'manual' : 'auto');
  const [hoursRows, setHoursRows] = useState<HoursRow[]>(() =>
    periodsToWeekRows(storedHours?.source === 'manual' ? storedHours.periods : undefined),
  );
  const [hoursDirty, setHoursDirty] = useState(false);

  useEffect(() => {
    setFormData({
      name: place?.name || '',
      country: place?.country || '',
      city: place?.city || '',
      branch_name: place?.branch_name || '',
      map_url: resolveMapUrl(place),
      sub_tag: place?.sub_tag || '',
      category: place?.category || 'o',
      booking_type: resolveBookingType(place),
      booking_url: String(place?.booking_url ?? ''),
    });
    const h = parseStoredHours(place?.opening_hours);
    setStoredHours(h);
    setHoursMode(h?.source === 'manual' ? 'manual' : 'auto');
    setHoursRows(periodsToWeekRows(h?.source === 'manual' ? h.periods : undefined));
    setHoursDirty(false);
    setError(null);
  }, [place]);

  /** Look the hours up on the web now (saved straight away as automatic hours). */
  const lookupHours = async () => {
    setLookingUp(true);
    try {
      const { getClientAccessToken } = await import('@/lib/crm-session-token');
      const token = await getClientAccessToken();
      const res = await fetch(`/api/crm/place-hours/${encodeURIComponent(place.id)}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; hours?: unknown } | null;
      const h = json?.ok ? parseStoredHours(json.hours) : null;
      if (!h) throw new Error('lookup');
      setStoredHours(h);
      if (h.status === 'ok') toast.success('تم جلب ساعات العمل.');
      else toast('لم نجد ساعات موثوقة — يمكنك إدخالها يدوياً.');
    } catch {
      toast.error('تعذر البحث الآن. تأكد من تنفيذ places_opening_hours.sql ثم أعد المحاولة.');
    } finally {
      setLookingUp(false);
    }
  };

  /** Saved separately so a missing column never blocks the main save. */
  const saveHours = async (): Promise<string | null> => {
    if (!supabase || !hoursDirty) return null;
    const manual = hoursMode === 'manual';
    // Back to automatic: only clear hours that were typed by hand (keep what was found online)
    if (!manual && storedHours?.source !== 'manual') return null;
    const { error: hoursError } = await supabase
      .from('places')
      .update({
        opening_hours: manual ? weekRowsToStored(hoursRows) : null,
        hours_synced_at: manual ? new Date().toISOString() : null,
      })
      .eq('id', place.id);
    if (!hoursError) return null;
    return /column|schema cache|does not exist|could not find/i.test(hoursError.message)
      ? 'تم حفظ المكان، لكن ساعات العمل لم تُحفظ — نفّذ places_opening_hours.sql في Supabase.'
      : `تم حفظ المكان، لكن ساعات العمل لم تُحفظ: ${hoursError.message}`;
  };

  /** Saved separately so a missing column never blocks the main save. */
  const saveBooking = async (): Promise<string | null> => {
    if (!supabase) return null;
    const type = formData.booking_type || null;
    const url = type ? formData.booking_url.trim() || null : null;
    const unchanged =
      (type ?? '') === resolveBookingType(place) && (url ?? '') === String(place?.booking_url ?? '').trim();
    if (unchanged) return null;
    const { error: bookingError } = await supabase
      .from('places')
      .update({ booking_type: type, booking_url: url })
      .eq('id', place.id);
    if (!bookingError) return null;
    return /column|schema cache|does not exist|could not find/i.test(bookingError.message)
      ? 'تم حفظ المكان، لكن الحجز المسبق لم يُحفظ — نفّذ places_booking.sql في Supabase.'
      : `تم حفظ المكان، لكن الحجز المسبق لم يُحفظ: ${bookingError.message}`;
  };

  const save = async () => {
    if (!supabase || !place?.id) return;
    setSaving(true);
    setError(null);

    const branchName = formData.branch_name.trim() || null;
    const mapUrl = formData.map_url.trim() || null;

    const payload: Record<string, unknown> = {
      name: formData.name.trim(),
      country: formData.country.trim(),
      city: formData.city.trim(),
      branch_name: branchName,
      map_url: mapUrl,
      maps_url: mapUrl,
      google_maps_url: mapUrl,
      sub_tag: formData.sub_tag.trim() || null,
      category: formData.category,
    };

    let { error: updateError } = await supabase
      .from('places')
      .update(payload)
      .eq('id', place.id);

    // Fall back if optional map alias columns are missing from schema
    if (
      updateError &&
      /column|schema cache|does not exist|could not find/i.test(updateError.message)
    ) {
      const corePayload = {
        name: payload.name,
        country: payload.country,
        city: payload.city,
        branch_name: branchName,
        map_url: mapUrl,
        sub_tag: payload.sub_tag,
        category: payload.category,
      };
      const retry = await supabase.from('places').update(corePayload).eq('id', place.id);
      updateError = retry.error;

      if (
        updateError &&
        /column|schema cache|does not exist|could not find/i.test(updateError.message)
      ) {
        const minimal = {
          name: payload.name,
          country: payload.country,
          city: payload.city,
          sub_tag: payload.sub_tag,
          category: payload.category,
        };
        const last = await supabase.from('places').update(minimal).eq('id', place.id);
        updateError = last.error;
        if (!updateError) {
          setError(
            'تم حفظ الاسم/المدينة، لكن أعمدة الفرع ورابط الخريطة غير موجودة في قاعدة البيانات. نفّذ places_branch_and_map_url.sql',
          );
          setSaving(false);
          return;
        }
      }
    }

    if (updateError) {
      setSaving(false);
      setError(updateError.message || 'تعذر حفظ التعديلات.');
      toast.error('تعذر حفظ التعديلات.');
      return;
    }

    const bookingProblem = await saveBooking();
    const hoursProblem = await saveHours();
    setSaving(false);
    if (bookingProblem || hoursProblem) {
      setError([bookingProblem, hoursProblem].filter(Boolean).join(' '));
      return;
    }

    toast.success('تم حفظ التعديلات.');
    onSaved();
  };

  return (
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div className={CRM_MODAL_PANEL} onClick={(e) => e.stopPropagation()} dir="rtl">
        <h2 className="mb-4 text-lg font-bold text-slate-900 dark:text-white">تعديل المكان</h2>

        <label className="mb-3 block text-xs font-semibold text-slate-500">
          الاسم
          <input
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            className={`${CRM_INPUT} mt-1`}
          />
        </label>

        <label className="mb-3 block text-xs font-semibold text-slate-500">
          الدولة
          <input
            value={formData.country}
            onChange={(e) => setFormData({ ...formData, country: e.target.value })}
            className={`${CRM_INPUT} mt-1`}
          />
        </label>

        <label className="mb-3 block text-xs font-semibold text-slate-500">
          المدينة
          <input
            value={formData.city}
            onChange={(e) => setFormData({ ...formData, city: e.target.value })}
            className={`${CRM_INPUT} mt-1`}
          />
        </label>

        <div className="mb-3 space-y-1 text-right">
          <label className="block text-xs font-bold text-slate-600 dark:text-slate-400">
            اسم الفرع / المنطقة{' '}
            <span className="font-normal text-slate-400">(اختياري)</span>
          </label>
          <input
            type="text"
            placeholder="مثال: فرع سيونغسو / Seongsu"
            value={formData.branch_name}
            onChange={(e) => setFormData({ ...formData, branch_name: e.target.value })}
            className="w-full rounded-xl border border-slate-200 px-4 py-3 text-right text-sm font-medium outline-none transition-all focus:border-amber-500 focus:ring-1 focus:ring-amber-500 dark:border-[#2D3F3A] dark:bg-[#1A2421] dark:text-gray-100"
            dir="rtl"
          />
        </div>

        <div className="mb-3 space-y-1 text-right">
          <label className="block text-xs font-bold text-slate-600 dark:text-slate-400">
            رابط خريطة المكان (Google / Naver Map){' '}
            <span className="font-normal text-slate-400">(اختياري)</span>
          </label>
          <input
            type="url"
            placeholder="https://maps.app.goo.gl/..."
            value={formData.map_url}
            onChange={(e) => setFormData({ ...formData, map_url: e.target.value })}
            className="w-full rounded-xl border border-slate-200 px-4 py-3 text-left text-sm font-medium outline-none transition-all focus:border-amber-500 focus:ring-1 focus:ring-amber-500 dark:border-[#2D3F3A] dark:bg-[#1A2421] dark:text-gray-100"
            dir="ltr"
          />
        </div>

        <label className="mb-3 block text-xs font-semibold text-slate-500">
          الوصف
          <input
            value={formData.sub_tag}
            onChange={(e) => setFormData({ ...formData, sub_tag: e.target.value })}
            className={`${CRM_INPUT} mt-1`}
          />
        </label>

        <label className="mb-4 block text-xs font-semibold text-slate-500">
          التصنيف
          <select
            value={formData.category}
            onChange={(e) => setFormData({ ...formData, category: e.target.value })}
            className={`${CRM_INPUT} mt-1`}
          >
            {categoryOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <div className="mb-4 space-y-2 rounded-xl border border-slate-200 p-3 text-right dark:border-[#2D3F3A]">
          <p className="text-xs font-bold text-slate-600 dark:text-slate-400">
            الحجز المسبق{' '}
            <span className="font-normal text-slate-400">(يظهر للعميل تلقائياً لما تضيف المكان للمسار)</span>
          </p>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { v: '', label: 'لا يحتاج' },
                { v: 'tickets', label: '🎟️ تذاكر' },
                { v: 'table', label: '🍽️ حجز طاولة' },
              ] as const
            )
              .filter(
                (opt) =>
                  opt.v === '' ||
                  opt.v === formData.booking_type ||
                  allowedBookingTypesForCategory(formData.category).includes(opt.v),
              )
              .map((opt) => (
              <button
                key={opt.v || 'none'}
                type="button"
                aria-pressed={formData.booking_type === opt.v}
                onClick={() => setFormData({ ...formData, booking_type: opt.v })}
                className={`rounded-full border px-3 py-1.5 text-xs font-bold transition ${
                  formData.booking_type === opt.v
                    ? 'border-[#C59B4B] bg-[#C59B4B] text-slate-900'
                    : 'border-slate-200 bg-white text-slate-600 hover:border-[#C59B4B] dark:border-[#2D3F3A] dark:bg-[#1A2421] dark:text-slate-300'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {formData.booking_type ? (
            <input
              type="url"
              dir="ltr"
              aria-label="رابط الحجز"
              placeholder={formData.booking_type === 'table' ? 'رابط حجز الطاولة (اختياري)' : 'رابط شراء التذاكر الرسمي (اختياري)'}
              value={formData.booking_url}
              onChange={(e) => setFormData({ ...formData, booking_url: e.target.value })}
              className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-left text-sm font-medium outline-none transition-all focus:border-amber-500 focus:ring-1 focus:ring-amber-500 dark:border-[#2D3F3A] dark:bg-[#1A2421] dark:text-gray-100"
            />
          ) : null}
        </div>

        <PlaceHoursEditor
          mode={hoursMode}
          rows={hoursRows}
          current={storedHours}
          onModeChange={(m) => {
            setHoursMode(m);
            setHoursDirty(true);
          }}
          onRowsChange={(r) => {
            setHoursRows(r);
            setHoursDirty(true);
          }}
          onLookup={() => void lookupHours()}
          lookingUp={lookingUp}
        />

        {error ? (
          <p className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800 dark:border-rose-900/40 dark:bg-rose-950/30 dark:text-rose-300">
            {error}
          </p>
        ) : null}

        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || !formData.name.trim()}
          className={`${CRM_BTN_PRIMARY} w-full`}
        >
          {saving ? 'جاري الحفظ…' : 'حفظ التعديلات'}
        </button>
      </div>
    </div>
  );
}
