'use client'

import { useEffect, useMemo, useState } from 'react'
import { Globe2, Loader2, Plus, Power, X } from 'lucide-react'

import { getClientAccessToken } from '@/lib/crm-session-token'

type ManagedCountry = {
  id: string
  name_ar: string
  name_en: string | null
  flag: string
  sort_order: number
  is_active: boolean
  cities: string[]
}

type Props = {
  open: boolean
  onClose: () => void
  /** دول فيها أماكن في البنك لكنها مو معتمدة */
  unapproved: { label: string; cities: string[] }[]
  /** يُستدعى بعد أي تغيير عشان تتحدّث القوائم */
  onChanged: () => void
}

function normalizeCountry(raw: Record<string, unknown>): ManagedCountry {
  const cities = Array.isArray(raw.cities) ? raw.cities.map((c) => String(c ?? '').trim()).filter(Boolean) : []
  return {
    id: String(raw.id ?? ''),
    name_ar: String(raw.name_ar ?? ''),
    name_en: raw.name_en ? String(raw.name_en) : null,
    flag: String(raw.flag ?? ''),
    sort_order: Number(raw.sort_order ?? 0),
    is_active: raw.is_active !== false,
    cities,
  }
}

async function callCountriesApi(method: 'GET' | 'POST' | 'PATCH', body?: unknown) {
  const token = await getClientAccessToken()
  const res = await fetch('/api/crm/countries', {
    method,
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok || json.ok === false) {
    throw new Error(String(json.error ?? `تعذر الاتصال (${res.status})`))
  }
  return json
}

const INPUT =
  'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:border-[#C59B4B]'

export default function CountriesManagerModal({ open, onClose, unapproved, onChanged }: Props) {
  const [rows, setRows] = useState<ManagedCountry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [cityDraft, setCityDraft] = useState<Record<string, string>>({})
  const [form, setForm] = useState({ name_ar: '', name_en: '', flag: '', cities: '' })
  const [adding, setAdding] = useState(false)

  // يُحمَّل مرة وحدة عند فتح النافذة (الأب يركّبها وقت الفتح فقط)
  useEffect(() => {
    let alive = true
    callCountriesApi('GET')
      .then((json) => {
        if (!alive) return
        const list = Array.isArray(json.countries) ? json.countries : []
        setRows(list.map((r) => normalizeCountry(r as Record<string, unknown>)))
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : 'تعذر تحميل الدول')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [])

  const sorted = useMemo(
    () =>
      [...rows].sort(
        (a, b) => Number(b.is_active) - Number(a.is_active) || a.name_ar.localeCompare(b.name_ar, 'ar'),
      ),
    [rows],
  )

  const applyRow = (country: ManagedCountry) => {
    setRows((prev) => {
      const exists = prev.some((r) => r.id === country.id)
      return exists ? prev.map((r) => (r.id === country.id ? country : r)) : [...prev, country]
    })
  }

  const patchCountry = async (id: string, patch: Record<string, unknown>, okText: string) => {
    setBusyId(id)
    setError('')
    try {
      const json = await callCountriesApi('PATCH', { id, ...patch })
      applyRow(normalizeCountry(json.country as Record<string, unknown>))
      setNotice(okText)
      onChanged()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذر الحفظ')
    } finally {
      setBusyId(null)
    }
  }

  const addCountry = async (input: { name_ar: string; name_en?: string; flag?: string; cities: string | string[] }) => {
    setAdding(true)
    setError('')
    try {
      const json = await callCountriesApi('POST', input)
      const country = normalizeCountry(json.country as Record<string, unknown>)
      applyRow(country)
      setNotice(`تمت إضافة «${country.name_ar}» — تظهر الآن في كل صفحات النظام ونموذج العميل.`)
      onChanged()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذر إضافة الدولة')
      return false
    } finally {
      setAdding(false)
    }
  }

  const addCities = (country: ManagedCountry) => {
    const draft = String(cityDraft[country.id] ?? '')
    const next = draft
      .split(/[\n,،]+/)
      .map((c) => c.trim())
      .filter(Boolean)
      .filter((c) => !country.cities.includes(c))
    if (!next.length) return
    setCityDraft((d) => ({ ...d, [country.id]: '' }))
    void patchCountry(country.id, { cities: [...country.cities, ...next] }, `تمت إضافة المدن إلى «${country.name_ar}».`)
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 sm:p-8" dir="rtl">
      <div className="w-full max-w-3xl rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-5">
          <div>
            <h2 className="flex items-center gap-2 text-xl font-bold text-[#111827]">
              <Globe2 className="h-5 w-5 text-[#C59B4B]" aria-hidden />
              إدارة الدول المعتمدة
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              الدول والمدن هنا هي المعتمدة في كل النظام: نموذج العميل في الموقع، بنك الأماكن، الفنادق، عروض الأسعار والمسارات.
              التغيير يظهر خلال دقيقة.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="إغلاق"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5 p-5">
          {error ? (
            <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">{error}</p>
          ) : null}
          {notice ? (
            <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700">{notice}</p>
          ) : null}

          <form
            className="rounded-2xl border border-[#C59B4B]/30 bg-[#FBF8F1] p-4"
            onSubmit={async (e) => {
              e.preventDefault()
              const ok = await addCountry(form)
              if (ok) setForm({ name_ar: '', name_en: '', flag: '', cities: '' })
            }}
          >
            <p className="mb-3 text-sm font-bold text-slate-800">إضافة دولة جديدة</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-xs font-semibold text-slate-600">
                اسم الدولة بالعربي *
                <input
                  className={`${INPUT} mt-1`}
                  value={form.name_ar}
                  onChange={(e) => setForm((f) => ({ ...f, name_ar: e.target.value }))}
                  placeholder="مثلاً: اليونان"
                  required
                />
              </label>
              <label className="text-xs font-semibold text-slate-600">
                بالإنجليزي
                <input
                  className={`${INPUT} mt-1`}
                  value={form.name_en}
                  onChange={(e) => setForm((f) => ({ ...f, name_en: e.target.value }))}
                  placeholder="Greece"
                  dir="ltr"
                />
              </label>
              <label className="text-xs font-semibold text-slate-600">
                العلم (إيموجي)
                <input
                  className={`${INPUT} mt-1`}
                  value={form.flag}
                  onChange={(e) => setForm((f) => ({ ...f, flag: e.target.value }))}
                  placeholder="🇬🇷"
                />
              </label>
            </div>
            <label className="mt-3 block text-xs font-semibold text-slate-600">
              المدن (افصل بينها بفاصلة)
              <input
                className={`${INPUT} mt-1`}
                value={form.cities}
                onChange={(e) => setForm((f) => ({ ...f, cities: e.target.value }))}
                placeholder="أثينا، سانتوريني، ميكونوس"
              />
            </label>
            <button
              type="submit"
              disabled={adding || !form.name_ar.trim()}
              className="mt-3 inline-flex items-center gap-2 rounded-xl bg-[#C59B4B] px-5 py-2.5 text-xs font-bold text-slate-900 transition hover:bg-[#B2883A] disabled:opacity-50"
            >
              {adding ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}
              إضافة الدولة
            </button>
          </form>

          {unapproved.length ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
              <p className="text-sm font-bold text-amber-900">دول فيها أماكن في البنك لكنها مو معتمدة (مخفية من القوائم)</p>
              <p className="mt-1 text-xs text-amber-800">
                غالباً تكون نفس دولة معتمدة بس مكتوبة بشكل مختلف. اعتمدها كدولة جديدة، أو عدّل اسم الدولة في أماكنها.
              </p>
              <ul className="mt-3 space-y-2">
                {unapproved.map((u) => (
                  <li key={u.label} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-2">
                    <span className="text-sm font-bold text-slate-800">
                      {u.label}
                      {u.cities.length ? (
                        <span className="ms-2 text-xs font-medium text-slate-500">{u.cities.slice(0, 6).join('، ')}</span>
                      ) : null}
                    </span>
                    <button
                      type="button"
                      disabled={adding}
                      onClick={() => void addCountry({ name_ar: u.label, cities: u.cities })}
                      className="rounded-lg border border-amber-300 px-3 py-1 text-xs font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                    >
                      اعتمادها
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div>
            <p className="mb-2 text-sm font-bold text-slate-800">
              الدول المعتمدة ({rows.filter((r) => r.is_active).length})
            </p>
            {loading ? (
              <p className="flex items-center gap-2 py-6 text-sm text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> جاري التحميل…
              </p>
            ) : (
              <ul className="space-y-2">
                {sorted.map((country) => {
                  const busy = busyId === country.id
                  return (
                    <li
                      key={country.id}
                      className={`rounded-2xl border p-3 ${country.is_active ? 'border-slate-200 bg-white' : 'border-slate-100 bg-slate-50 opacity-70'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-bold text-slate-900">
                          <span className="me-1.5">{country.flag}</span>
                          {country.name_ar}
                          {country.name_en ? (
                            <span className="ms-2 text-xs font-medium text-slate-400" dir="ltr">
                              {country.name_en}
                            </span>
                          ) : null}
                          {!country.is_active ? (
                            <span className="ms-2 rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-600">موقوفة</span>
                          ) : null}
                        </p>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (
                              country.is_active &&
                              !window.confirm(`إيقاف «${country.name_ar}»؟ تختفي من كل القوائم ونموذج العميل (أماكنها تبقى محفوظة).`)
                            )
                              return
                            void patchCountry(
                              country.id,
                              { is_active: !country.is_active },
                              country.is_active ? `تم إيقاف «${country.name_ar}».` : `تم تفعيل «${country.name_ar}».`,
                            )
                          }}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold text-slate-500 hover:bg-slate-100 disabled:opacity-50"
                        >
                          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Power className="h-3.5 w-3.5" aria-hidden />}
                          {country.is_active ? 'إيقاف' : 'تفعيل'}
                        </button>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {country.cities.map((city) => (
                          <span
                            key={city}
                            className="inline-flex items-center gap-1 rounded-full bg-slate-50 px-2.5 py-0.5 text-xs text-slate-700 ring-1 ring-slate-100"
                          >
                            {city}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void patchCountry(
                                  country.id,
                                  { cities: country.cities.filter((c) => c !== city) },
                                  `تم حذف «${city}» من «${country.name_ar}».`,
                                )
                              }
                              className="text-slate-400 hover:text-rose-600"
                              aria-label={`حذف مدينة ${city}`}
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                        <input
                          value={cityDraft[country.id] ?? ''}
                          onChange={(e) => setCityDraft((d) => ({ ...d, [country.id]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              addCities(country)
                            }
                          }}
                          placeholder="+ مدينة"
                          aria-label={`إضافة مدينة إلى ${country.name_ar}`}
                          className="w-28 rounded-full border border-dashed border-slate-300 px-2.5 py-0.5 text-xs outline-none focus:border-[#C59B4B]"
                        />
                        {String(cityDraft[country.id] ?? '').trim() ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => addCities(country)}
                            className="rounded-full bg-[#C59B4B] px-2.5 py-0.5 text-xs font-bold text-slate-900"
                          >
                            حفظ
                          </button>
                        ) : null}
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
