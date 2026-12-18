'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ExternalLink,
  Loader2,
  MapPin,
  Plus,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';

import { getClientAccessToken } from '@/lib/crm-session-token';
import type { TailorDay, TailorDaySlot, TailorStop } from '@/lib/tailor-now';

type StaffPlan = {
  id: string;
  token: string;
  fullName: string;
  country: string;
  locale: string;
  status: string;
  daysTotal: number;
  slots: TailorDaySlot[];
  days: TailorDay[];
  updatedAt: string | null;
  generating: boolean;
};

type EditStop = TailorStop & { _k: string };
type EditDay = Omit<TailorDay, 'stops'> & { stops: EditStop[] };

type PlaceHit = {
  id: string;
  name: string;
  placeName: string;
  category: string;
  tag: string;
  rating: number | null;
  mapsUrl: string;
  bookingType?: 'tickets' | 'table';
  bookingUrl?: string;
};

const BEATS_AR = ['الإفطار', 'جولة الحي', 'القهوة المختصة', 'المعلم والتجربة', 'الغداء', 'المنطقة الليلية', 'العشاء'];
const BEATS_EN = ['Breakfast', 'Neighbourhood walk', 'Specialty coffee', 'Highlight & experience', 'Lunch', 'Evening district', 'Dinner'];

const ERRORS: Record<string, string> = {
  in_progress: 'التفصيل الآلي يعمل الآن على هذه الخطة — انتظر دقيقة ثم أعد التحميل.',
  stale: 'تغيّرت الخطة منذ فتحتها (تفصيل جديد أو إيصال). أعد التحميل ثم عدّل من جديد.',
  empty_day: 'كل يوم يحتاج محطة واحدة على الأقل لها عنوان.',
  nothing_to_save: 'لا توجد تعديلات للحفظ.',
  not_found: 'لم نجد الخطة.',
  forbidden: 'ليست لديك صلاحية تعديل المسارات.',
};

const input =
  'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-[#C5A059] dark:border-white/10 dark:bg-white/5 dark:text-white';
const btn =
  'inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-50 dark:border-white/10 dark:text-slate-200';

let keySeq = 0;
const newKey = () => `s${Date.now().toString(36)}${(keySeq += 1)}`;

function toEditDays(days: TailorDay[]): EditDay[] {
  return days.map((d) => ({ ...d, stops: d.stops.map((s) => ({ ...s, _k: newKey() })) }));
}

function stripKeys(day: EditDay): TailorDay {
  return {
    ...day,
    stops: day.stops.map((s) => ({
      beat: s.beat,
      time: s.time,
      title: s.title,
      notes: s.notes,
      category: s.category,
      ...(s.placeId ? { placeId: s.placeId } : {}),
      ...(s.placeName ? { placeName: s.placeName } : {}),
      ...(s.mapsUrl ? { mapsUrl: s.mapsUrl } : {}),
      ...(s.bookingType ? { bookingType: s.bookingType } : {}),
      ...(s.bookingType && s.bookingUrl ? { bookingUrl: s.bookingUrl } : {}),
    })),
  };
}

function googleSearch(name: string, city: string) {
  return `https://www.google.com/maps/search/${encodeURIComponent(`${name} ${city}`.trim())}`;
}

export default function TailorPlanEditor() {
  const params = useParams<{ id: string }>();
  const planId = String(params?.id ?? '');
  const [plan, setPlan] = useState<StaffPlan | null>(null);
  const [days, setDays] = useState<EditDay[]>([]);
  const [active, setActive] = useState(1);
  const [dirty, setDirty] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [picker, setPicker] = useState<string | null>(null); // stop key with the place search open

  const load = useCallback(async () => {
    try {
      const token = await getClientAccessToken();
      const res = await fetch(`/api/crm/tailor-now/${planId}`, { cache: 'no-store', headers: { Authorization: `Bearer ${token}` } });
      const json = (await res.json()) as { ok?: boolean; plan?: StaffPlan; error?: string };
      if (!json.ok || !json.plan) {
        setError(ERRORS[json.error ?? ''] ?? 'تعذّر تحميل الخطة.');
        return;
      }
      setError(null);
      setPlan(json.plan);
      setDays(toEditDays(json.plan.days));
      setDirty(new Set());
      setActive((n) => (json.plan!.days.some((d) => d.dayNumber === n) ? n : json.plan!.days[0]?.dayNumber ?? 1));
    } catch {
      setError('تعذّر تحميل الخطة.');
    } finally {
      setLoading(false);
    }
  }, [planId]);

  useEffect(() => {
    void (async () => {
      await load();
    })();
  }, [load]);

  // Don't lose unsaved edits by closing the tab.
  useEffect(() => {
    if (!dirty.size) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const day = days.find((d) => d.dayNumber === active) ?? null;
  const beats = plan?.locale === 'en' ? BEATS_EN : BEATS_AR;

  const updateDay = (fn: (d: EditDay) => EditDay) => {
    setDays((list) => list.map((d) => (d.dayNumber === active ? fn(d) : d)));
    setDirty((s) => new Set(s).add(active));
    setNotice(null);
  };
  const updateStop = (key: string, patch: Partial<EditStop>) =>
    updateDay((d) => ({ ...d, stops: d.stops.map((s) => (s._k === key ? { ...s, ...patch } : s)) }));
  const moveStop = (index: number, dir: -1 | 1) =>
    updateDay((d) => {
      const stops = [...d.stops];
      const j = index + dir;
      if (j < 0 || j >= stops.length) return d;
      [stops[index], stops[j]] = [stops[j]!, stops[index]!];
      return { ...d, stops };
    });
  const removeStop = (key: string) => {
    if (!window.confirm('حذف هذه المحطة من اليوم؟')) return;
    updateDay((d) => ({ ...d, stops: d.stops.filter((s) => s._k !== key) }));
  };
  const addStop = () =>
    updateDay((d) => ({
      ...d,
      stops: [...d.stops, { _k: newKey(), beat: '', time: '', title: '', notes: '', category: 'o' }],
    }));

  const save = async () => {
    if (!plan || !dirty.size) return;
    const toSave = days.filter((d) => dirty.has(d.dayNumber)).map(stripKeys);
    if (toSave.some((d) => !d.stops.some((s) => s.title.trim()))) {
      setError(ERRORS.empty_day);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const token = await getClientAccessToken();
      const res = await fetch(`/api/crm/tailor-now/${plan.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ days: toSave, baseUpdatedAt: plan.updatedAt }),
      });
      const json = (await res.json()) as { ok?: boolean; plan?: StaffPlan; error?: string };
      if (!json.ok || !json.plan) {
        setError(ERRORS[json.error ?? ''] ?? 'تعذّر الحفظ.');
        return;
      }
      setPlan(json.plan);
      setDays(toEditDays(json.plan.days));
      setDirty(new Set());
      setNotice('تم الحفظ — العميل يرى التعديل على نفس رابطه.');
    } catch {
      setError('تعذّر الحفظ.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-slate-500">
        <Loader2 className="h-6 w-6 animate-spin" aria-hidden />
      </div>
    );
  }

  if (!plan) {
    return (
      <div dir="rtl" className="mx-auto max-w-3xl space-y-4 px-4 py-10">
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-bold text-red-700">{error ?? 'تعذّر تحميل الخطة.'}</p>
        <Link href="/crm/tailor-now" className={btn}>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden /> رجوع إلى مسارات AI
        </Link>
      </div>
    );
  }

  const slotFor = (n: number) => plan.slots.find((s) => s.dayNumber === n);

  return (
    <div dir="rtl" className="mx-auto w-full max-w-[min(100%,64rem)] space-y-5 px-4 pb-28 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/crm/tailor-now" className="inline-flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-slate-800 dark:text-slate-400">
            <ArrowRight className="h-3.5 w-3.5" aria-hidden /> مسارات AI
          </Link>
          <h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">تعديل خطة {plan.fullName}</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {plan.country} · {plan.daysTotal} أيام — التعديل يدوي بالكامل ولا يستهلك تكلفة تفصيل.
          </p>
        </div>
        <a href={`/tailor-now/${plan.token}`} target="_blank" rel="noopener noreferrer" className={btn}>
          <ExternalLink className="h-3.5 w-3.5" aria-hidden /> فتح الخطة كما يراها العميل
        </a>
      </div>

      {plan.generating ? (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm font-bold text-amber-900">
          التفصيل الآلي يعمل الآن على هذه الخطة. انتظر حتى ينتهي ثم أعد التحميل قبل التعديل.
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="أيام الخطة">
        {Array.from({ length: plan.daysTotal }, (_, i) => i + 1).map((n) => {
          const has = days.some((d) => d.dayNumber === n);
          return (
            <button
              key={n}
              type="button"
              role="tab"
              aria-selected={n === active}
              disabled={!has}
              title={has ? undefined : 'لم يُفصَّل بعد'}
              onClick={() => {
                setActive(n);
                setPicker(null);
              }}
              className={`rounded-xl px-3 py-2 text-xs font-bold transition ${
                n === active
                  ? 'bg-slate-900 text-white dark:bg-[#C5A059] dark:text-slate-900'
                  : 'border border-slate-200 text-slate-700 disabled:opacity-40 dark:border-white/10 dark:text-slate-200'
              }`}>
              اليوم {n}
              {dirty.has(n) ? <span className="ms-1 text-amber-500">•</span> : null}
            </button>
          );
        })}
      </div>

      {day ? (
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 dark:border-white/10 dark:bg-white/5">
          <p className="text-xs font-bold text-slate-500">
            اليوم {day.dayNumber} · {slotFor(day.dayNumber)?.city ?? day.city}
          </p>
          <label className="block space-y-1">
            <span className="text-xs font-bold text-slate-600 dark:text-slate-300">عنوان اليوم</span>
            <input className={input} value={day.title} maxLength={160} onChange={(e) => updateDay((d) => ({ ...d, title: e.target.value }))} />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold text-slate-600 dark:text-slate-300">وصف اليوم</span>
            <textarea className={`${input} min-h-[72px]`} value={day.summary} maxLength={500} onChange={(e) => updateDay((d) => ({ ...d, summary: e.target.value }))} />
          </label>

          <datalist id="tailor-beats">
            {beats.map((b) => (
              <option key={b} value={b} />
            ))}
          </datalist>

          <ol className="space-y-3">
            {day.stops.map((stop, i) => (
              <li key={stop._k} className="rounded-2xl border border-slate-200 p-3 sm:p-4 dark:border-white/10">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-black text-slate-400">#{i + 1}</span>
                  <input
                    type="time"
                    aria-label="الوقت"
                    className={`${input} w-[7.5rem]`}
                    value={stop.time}
                    onChange={(e) => updateStop(stop._k, { time: e.target.value })}
                  />
                  <input
                    list="tailor-beats"
                    aria-label="فقرة اليوم"
                    placeholder="فقرة اليوم (الإفطار، الغداء…)"
                    className={`${input} min-w-[10rem] flex-1`}
                    value={stop.beat}
                    maxLength={40}
                    onChange={(e) => updateStop(stop._k, { beat: e.target.value })}
                  />
                  <div className="ms-auto flex gap-1">
                    <button type="button" className={btn} disabled={i === 0} onClick={() => moveStop(i, -1)} aria-label="نقل للأعلى">
                      <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                    </button>
                    <button type="button" className={btn} disabled={i === day.stops.length - 1} onClick={() => moveStop(i, 1)} aria-label="نقل للأسفل">
                      <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                    </button>
                    <button type="button" className={`${btn} text-red-700`} onClick={() => removeStop(stop._k)} aria-label="حذف المحطة">
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </div>
                </div>

                <label className="mt-3 block space-y-1">
                  <span className="text-xs font-bold text-slate-600 dark:text-slate-300">العنوان</span>
                  <input className={input} value={stop.title} maxLength={160} onChange={(e) => updateStop(stop._k, { title: e.target.value })} />
                </label>
                <label className="mt-3 block space-y-1">
                  <span className="text-xs font-bold text-slate-600 dark:text-slate-300">الوصف والنصيحة</span>
                  <textarea className={`${input} min-h-[80px]`} value={stop.notes} maxLength={700} onChange={(e) => updateStop(stop._k, { notes: e.target.value })} />
                </label>

                <div className="mt-3 space-y-2 rounded-xl bg-slate-50 p-3 dark:bg-white/5">
                  <p className="text-xs font-bold text-slate-600 dark:text-slate-300">المكان على الخريطة</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      aria-label="اسم المكان"
                      placeholder="اسم المكان كما في Google Maps"
                      className={input}
                      value={stop.placeName ?? ''}
                      maxLength={160}
                      onChange={(e) => updateStop(stop._k, { placeName: e.target.value, placeId: undefined })}
                    />
                    <input
                      aria-label="رابط الخريطة"
                      placeholder="رابط Google Maps (اختياري)"
                      dir="ltr"
                      className={input}
                      value={stop.mapsUrl ?? ''}
                      maxLength={600}
                      onChange={(e) => updateStop(stop._k, { mapsUrl: e.target.value, placeId: undefined })}
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={btn} onClick={() => setPicker(picker === stop._k ? null : stop._k)}>
                      <Search className="h-3.5 w-3.5" aria-hidden /> اختيار من بنك الأماكن
                    </button>
                    {stop.placeName ? (
                      <a
                        href={stop.mapsUrl || googleSearch(stop.placeName, day.city)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={btn}>
                        <MapPin className="h-3.5 w-3.5" aria-hidden /> تجربة الرابط
                      </a>
                    ) : null}
                    {stop.placeName || stop.mapsUrl ? (
                      <button
                        type="button"
                        className={btn}
                        onClick={() => updateStop(stop._k, { placeName: undefined, mapsUrl: undefined, placeId: undefined, bookingType: undefined, bookingUrl: undefined })}>
                        <X className="h-3.5 w-3.5" aria-hidden /> بدون مكان
                      </button>
                    ) : null}
                  </div>
                  <p className="text-[11px] text-slate-500">بدون رابط: يُفتح بحث Google Maps باسم المكان تلقائياً.</p>
                  {picker === stop._k ? (
                    <PlacePicker
                      planId={plan.id}
                      city={day.city}
                      onPick={(p) => {
                        updateStop(stop._k, { placeId: p.id, placeName: p.placeName, mapsUrl: p.mapsUrl, category: p.category, bookingType: p.bookingType, bookingUrl: p.bookingUrl });
                        setPicker(null);
                      }}
                      onClose={() => setPicker(null)}
                    />
                  ) : null}
                </div>
              </li>
            ))}
          </ol>

          <button type="button" className={btn} onClick={addStop}>
            <Plus className="h-3.5 w-3.5" aria-hidden /> إضافة محطة
          </button>
        </section>
      ) : (
        <p className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600 dark:bg-white/5 dark:text-slate-300">
          لا توجد أيام مفصّلة بعد في هذه الخطة.
        </p>
      )}

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur dark:border-white/10 dark:bg-[#0b1220]/95">
        <div className="mx-auto flex max-w-[min(100%,64rem)] flex-wrap items-center justify-between gap-3" dir="rtl">
          <div className="min-h-[1.25rem] text-sm font-bold" aria-live="polite">
            {error ? <span className="text-red-700">{error}</span> : null}
            {!error && notice ? <span className="text-emerald-700">{notice}</span> : null}
            {!error && !notice && dirty.size ? (
              <span className="text-amber-700">تعديلات غير محفوظة في {dirty.size === 1 ? 'يوم واحد' : `${dirty.size} أيام`}</span>
            ) : null}
          </div>
          <div className="flex gap-2">
            {error === ERRORS.stale || error === ERRORS.in_progress ? (
              <button
                type="button"
                className={btn}
                onClick={() => {
                  setLoading(true);
                  setError(null);
                  void load();
                }}>
                أعد التحميل
              </button>
            ) : null}
            <button
              type="button"
              disabled={!dirty.size || saving || plan.generating}
              onClick={() => void save()}
              className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50 dark:bg-[#C5A059] dark:text-slate-900">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
              حفظ التعديلات
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function PlacePicker({
  planId,
  city,
  onPick,
  onClose,
}: {
  planId: string;
  city: string;
  onPick: (p: PlaceHit) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const [allCountry, setAllCountry] = useState(false);
  const [hits, setHits] = useState<PlaceHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const id = ++seq.current;
    const t = window.setTimeout(async () => {
      setBusy(true);
      setFailed(false);
      try {
        const token = await getClientAccessToken();
        const qs = new URLSearchParams({ q, city: allCountry ? '' : city });
        const res = await fetch(`/api/crm/tailor-now/${planId}/places?${qs}`, { cache: 'no-store', headers: { Authorization: `Bearer ${token}` } });
        const json = (await res.json()) as { ok?: boolean; places?: PlaceHit[] };
        if (id !== seq.current) return;
        if (!json.ok) setFailed(true);
        setHits(json.places ?? []);
      } catch {
        if (id === seq.current) setFailed(true);
      } finally {
        if (id === seq.current) setBusy(false);
      }
    }, 250);
    return () => window.clearTimeout(t);
  }, [q, allCountry, city, planId]);

  return (
    <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3 dark:border-white/10 dark:bg-[#0b1220]">
      <div className="flex items-center gap-2">
        <input
          autoFocus
          aria-label="بحث في بنك الأماكن"
          placeholder={`ابحث في أماكن ${allCountry ? 'الدولة' : city}…`}
          className={input}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button type="button" className={btn} onClick={onClose} aria-label="إغلاق البحث">
          <X className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>
      <label className="flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-300">
        <input type="checkbox" checked={allCountry} onChange={(e) => setAllCountry(e.target.checked)} /> كل مدن الدولة
      </label>
      {busy ? <Loader2 className="h-4 w-4 animate-spin text-slate-400" aria-hidden /> : null}
      {failed ? <p className="text-xs font-bold text-red-700">تعذّر البحث.</p> : null}
      {!busy && !failed && !hits.length ? <p className="text-xs text-slate-500">لا نتائج — جرّب اسماً آخر أو أدخل المكان يدوياً.</p> : null}
      <ul className="max-h-64 space-y-1 overflow-y-auto">
        {hits.map((h) => (
          <li key={h.id}>
            <button
              type="button"
              onClick={() => onPick(h)}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-start text-sm hover:bg-slate-100 dark:hover:bg-white/10">
              <span className="font-bold text-slate-800 dark:text-slate-100">{h.name}</span>
              <span className="shrink-0 text-[11px] text-slate-500">
                {h.tag || h.category}
                {h.rating != null ? ` · ★${h.rating.toFixed(1)}` : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
