'use client';

import type { ReactNode } from 'react';
import { Suspense, useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { useSearchParams } from 'next/navigation';
import { Check, Loader2, Sparkles } from 'lucide-react';

import { submitCustomerLead, type CustomerLeadState } from '@/app/actions/submitCustomerLead';
import { InstantDnaSuccess } from '@/app/_components/home/InstantDnaSuccess';
import { LandmarkIcon } from '@/app/_components/home/loom/LandmarkIcon';
import { SELECT_DESTINATION_EVENT, type SelectDestinationDetail } from '@/app/_components/home/loom/destination-intent';
import { clearPendingDna, readPendingDna, type PendingDna } from '@/lib/instant-dna-status';
import { useLanguage } from '@/context/LanguageContext';
import { ReferralCodeField } from '@/components/ReferralCodeField';
import { WhatsAppInput } from '@/components/WhatsAppInput';
import { useTripDestinations } from '@/hooks/useCountries';
import {
  normalizeAffiliateRef,
  persistAffiliateRef,
  readPersistedAffiliateRef,
} from '@/lib/referral-url';
import { requireValidPhone, WHATSAPP_INCOMPLETE_ERROR } from '@/lib/phoneUtils';
import { getTripCountryById } from '@/lib/trip-destination-data';
import {
  canonicalCityId,
  canonicalTripCountryId,
  cityMatches,
  englishPlaceName,
  findTripDestination,
} from '@/lib/destination-match';

const INPUT_CLASS =
  'h-10 w-full rounded-lg border border-gray-200/90 bg-white/50 px-3 text-sm font-bold text-[#1C2E3A] outline-none transition placeholder:text-gray-400 focus:border-[#D9B238] focus:ring-2 focus:ring-[#D9B238]/60';

const DATE_INPUT_CLASS = `${INPUT_CLASS} [color-scheme:light] cursor-pointer [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-50 hover:[&::-webkit-calendar-picker-indicator]:opacity-100`;

const TEXTAREA_CLASS =
  'w-full resize-y rounded-lg border border-gray-200/90 bg-white/50 px-3 py-2.5 text-sm font-bold leading-relaxed text-[#1C2E3A] outline-none transition placeholder:text-gray-400 focus:border-[#D9B238] focus:ring-2 focus:ring-[#D9B238]/60';

const FIELD_LABEL = 'mb-1.5 block text-right text-xs font-black tracking-wide text-[#9C7A3C]';

const PILL_ROW = 'flex flex-wrap gap-3 justify-start dir-rtl';

const QUESTION_BLOCK = 'flex flex-col space-y-3';

const PILL_BASE =
  'inline-flex cursor-pointer select-none items-center justify-center rounded-full px-4 py-1.5 text-sm font-bold transition-all duration-200';

const PILL_OFF =
  'border border-gray-300/90 bg-transparent text-[#1C2E3A] hover:border-[#9C7A3C]/45 hover:bg-[#f4f0e6]/40';

const PILL_ON = 'border border-[#9C7A3C] bg-[#1C2E3A] text-[#F4EFE6] shadow-sm';

function SectionCard({
  n,
  title,
  subtitle,
  children,
}: {
  n: number;
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{title}</legend>
      <div className="mb-6 flex items-start gap-3 border-b border-amber-100/70 pb-4">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#D9B238]/15 text-xs font-black text-[#8A6A12]">
          {n}
        </span>
        <div className="min-w-0 flex-1 text-right">
          <h3 className="text-base font-black text-[#1C2E3A] sm:text-lg">{title}</h3>
          {subtitle ? (
            <p className="mt-1 text-xs font-bold leading-relaxed text-gray-500">{subtitle}</p>
          ) : null}
        </div>
      </div>
      <div className="space-y-5">{children}</div>
    </fieldset>
  );
}

function DestinationTag({
  label,
  selected,
  onToggle,
}: {
  label: string;
  selected: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`${PILL_BASE} ${selected ? PILL_ON : PILL_OFF}`}
    >
      {label}
    </button>
  );
}

function CheckboxPill({
  name,
  value,
  label,
  checked,
  onChange,
}: {
  name: string;
  value: string;
  label: string;
  checked?: boolean;
  onChange?: (checked: boolean) => void;
}) {
  if (onChange !== undefined && checked !== undefined) {
    return (
      <label className={`${PILL_BASE} ${checked ? PILL_ON : PILL_OFF}`}>
        <input
          type="checkbox"
          name={name}
          value={value}
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="sr-only"
        />
        {label}
      </label>
    );
  }

  return (
    <label className="cursor-pointer">
      <input type="checkbox" name={name} value={value} className="peer sr-only" />
      <span
        className={`${PILL_BASE} ${PILL_OFF} peer-checked:border-[#9C7A3C] peer-checked:bg-[#1C2E3A] peer-checked:text-[#F4EFE6] peer-checked:shadow-sm`}
      >
        {label}
      </span>
    </label>
  );
}

function RadioPill({
  name,
  value,
  label,
  defaultChecked,
}: {
  name: string;
  value: string;
  label: string;
  defaultChecked?: boolean;
}) {
  return (
    <label className="cursor-pointer">
      <input
        type="radio"
        name={name}
        value={value}
        defaultChecked={defaultChecked}
        className="peer sr-only"
      />
      <span
        className={`${PILL_BASE} ${PILL_OFF} peer-checked:border-[#9C7A3C] peer-checked:bg-[#1C2E3A] peer-checked:text-[#F4EFE6] peer-checked:shadow-sm`}
      >
        {label}
      </span>
    </label>
  );
}

function PillGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={QUESTION_BLOCK}>
      <p className="text-right text-xs font-black text-[#1C2E3A]">{label}</p>
      <div className={PILL_ROW}>{children}</div>
    </div>
  );
}

function PreferenceWithOther({
  label,
  otherLabel,
  otherFieldName,
  otherSelected,
  onOtherSelected,
  otherText,
  onOtherTextChange,
  otherPlaceholder,
  children,
  extraPill,
  after,
}: {
  label: string;
  otherLabel: string;
  otherFieldName: string;
  otherSelected: boolean;
  onOtherSelected: (on: boolean) => void;
  otherText: string;
  onOtherTextChange: (value: string) => void;
  otherPlaceholder: string;
  children: ReactNode;
  /** زر إضافي بعد «أخرى» (مثل: أعرف فندقاً معيّناً) */
  extraPill?: ReactNode;
  /** حقول تظهر تحت المجموعة */
  after?: ReactNode;
}) {
  return (
    <div className={QUESTION_BLOCK}>
      <p className="text-right text-xs font-black text-[#1C2E3A]">{label}</p>
      <div className={PILL_ROW}>
        {children}
        <label className={`${PILL_BASE} ${otherSelected ? PILL_ON : PILL_OFF}`}>
          <input
            type="checkbox"
            checked={otherSelected}
            onChange={(e) => onOtherSelected(e.target.checked)}
            className="sr-only"
          />
          {otherLabel}
        </label>
        {extraPill}
      </div>
      {otherSelected ? (
        <input
          type="text"
          name={otherFieldName}
          value={otherText}
          onChange={(e) => onOtherTextChange(e.target.value)}
          className={INPUT_CLASS}
          placeholder={otherPlaceholder}
        />
      ) : null}
      {after}
    </div>
  );
}

function toggleListItem(list: string[], value: string, on: boolean): string[] {
  if (on) return list.includes(value) ? list : [...list, value];
  return list.filter((x) => x !== value);
}

/* ───────────────────────── Zero-Wait multi-step form ───────────────────────── */

const DRAFT_KEY = 'wl:trip-draft:v1';
const DRAFT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const STEP_COUNT = 4;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** One tap → country + its signature city (satisfies the «at least one city» rule). */
const POPULAR_PICKS = [
  { country: 'japan', city: 'tokyo' },
  { country: 'korea', city: 'seoul' },
  { country: 'uk', city: 'london' },
] as const;

/** ?dest=<country> (from the destinations thread / advisor) pre-selects country + signature city */
const SIGNATURE_CITY: Record<string, string> = {
  japan: 'tokyo',
  korea: 'seoul',
  uk: 'london',
  france: 'paris',
  italy: 'rome',
  switzerland: 'zermatt',
};

/** Values held in React state — restored through state, never written back into the DOM. */
const STATE_FIELDS = new Set([
  'dest_countries',
  'cities',
  'cities_ui',
  'phone_wa',
  'birth_date',
  'interests_other',
  'food_prefs_other',
  'lodging_prefs_other',
  'preferred_hotel',
  'preferred_room_type',
  'ref_code',
  'referral_code',
]);

type DraftState = {
  selectedCountries: string[];
  selectedCities: string[];
  isOtherCountry: boolean;
  customCountry: string;
  customCities: Record<string, string>;
  interestOther: boolean;
  interestOtherText: string;
  foodOther: boolean;
  foodOtherText: string;
  lodgingOther: boolean;
  lodgingOtherText: string;
  knownHotel?: boolean;
  knownHotelName?: string;
  knownHotelRoom?: string;
  birthDate: string;
  fullPhone: string;
};

type TripDraft = {
  v: 1;
  savedAt: number;
  step: number;
  fields: Array<[string, string]>;
  state: DraftState;
};

type SuccessState = {
  name: string;
  phone: string;
  dnaPath: string | null;
  autoWelcomeQueued: boolean;
};

function readDraft(): TripDraft | null {
  try {
    const raw = window.localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const draft = JSON.parse(raw) as TripDraft;
    if (draft?.v !== 1 || !draft.state || !Array.isArray(draft.fields)) return null;
    if (Date.now() - Number(draft.savedAt ?? 0) > DRAFT_MAX_AGE_MS) {
      window.localStorage.removeItem(DRAFT_KEY);
      return null;
    }
    return draft;
  } catch {
    return null;
  }
}

function writeDraft(draft: TripDraft) {
  try {
    window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    /* private mode / quota — the form still works without a draft */
  }
}

function clearDraft() {
  try {
    window.localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
}

/** Writes saved uncontrolled values (text, selects, pills) back into the form. */
function applyDraftFields(form: HTMLFormElement, fields: Array<[string, string]>) {
  const byName = new Map<string, string[]>();
  for (const [k, v] of fields) {
    if (STATE_FIELDS.has(k)) continue;
    byName.set(k, [...(byName.get(k) ?? []), v]);
  }
  for (const el of Array.from(form.elements)) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) continue;
    const name = el.name;
    if (!name || STATE_FIELDS.has(name) || !byName.has(name)) continue;
    const values = byName.get(name) ?? [];
    if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
      el.checked = values.includes(el.value);
    } else if (!(el instanceof HTMLInputElement && el.type === 'hidden')) {
      el.value = values[0] ?? '';
    }
  }
}

export function TripDesignForm() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto flex min-h-[200px] max-w-3xl items-center justify-center rounded-2xl border border-gray-100 bg-white p-8">
          <Loader2 className="h-8 w-8 animate-spin text-[#9C7A3C]" aria-hidden />
        </div>
      }
    >
      <TripDesignFormInner />
    </Suspense>
  );
}

function TripDesignFormInner() {
  const searchParams = useSearchParams();
  const { dir, t, locale } = useLanguage();
  const f = t.form;
  const m = t.instant;
  const labels = t.tripLabels;
  const { tripDestinations } = useTripDestinations();
  const countryNames = labels.countries as Record<string, string>;
  const cityNames = labels.cities as Record<string, Record<string, string>>;

  // Bank ids/labels are Arabic free text («كوريا», «سيول»): resolve to canonical ids so each
  // language shows its own names, and English pages never show Arabic place names.
  const countryLabel = (id: string) => {
    const bankLabel = tripDestinations.find((country) => country.id === id)?.labelAr;
    const canon = canonicalTripCountryId(id, bankLabel);
    const fromLocale = countryNames[id] ?? (canon ? countryNames[canon] : undefined);
    if (locale === 'en') return fromLocale ?? englishPlaceName(bankLabel ?? id, countryNames) ?? id;
    return bankLabel ?? fromLocale ?? getTripCountryById(id)?.labelAr ?? id;
  };

  const cityLabel = (countryId: string, cityId: string) => {
    const bankCountry = tripDestinations.find((country) => country.id === countryId);
    const bankCity = bankCountry?.cities.find((c) => c.id === cityId);
    const canonCountry = canonicalTripCountryId(countryId, bankCountry?.labelAr);
    const canonCity = canonCountry && bankCity ? canonicalCityId(canonCountry, bankCity) : undefined;
    const fromLocale =
      cityNames[countryId]?.[cityId] ?? (canonCountry && canonCity ? cityNames[canonCountry]?.[canonCity] : undefined);
    if (locale === 'en') return fromLocale ?? englishPlaceName(bankCity?.labelAr ?? cityId, countryNames) ?? cityId;
    return bankCity?.labelAr ?? fromLocale ?? getTripCountryById(countryId)?.cities.find((c) => c.id === cityId)?.labelAr ?? cityId;
  };

  const formRef = useRef<HTMLFormElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<CustomerLeadState | null>(null);
  const [pending, startTransition] = useTransition();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitLockRef = useRef(false);
  const [step, setStep] = useState(0);
  const [stepDirection, setStepDirection] = useState<'fwd' | 'back'>('fwd');
  const [maxStep, setMaxStep] = useState(0);
  const [stepError, setStepError] = useState<string | null>(null);
  const [success, setSuccess] = useState<SuccessState | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const [pendingDna, setPendingDna] = useState<PendingDna | null>(null);
  const [draftSaved, setDraftSaved] = useState(false);
  const [pendingDomFields, setPendingDomFields] = useState<Array<[string, string]> | null>(null);
  const hydratedRef = useRef(false);
  const saveTimerRef = useRef<number | undefined>(undefined);

  const [selectedCountries, setSelectedCountries] = useState<string[]>([]);
  const [selectedCities, setSelectedCities] = useState<string[]>([]);
  const [isOtherCountry, setIsOtherCountry] = useState(false);
  const [customCountry, setCustomCountry] = useState('');
  const [activeCustomCityFor, setActiveCustomCityFor] = useState<string | null>(null);
  const [customCities, setCustomCities] = useState<Record<string, string>>({});
  const [interestOther, setInterestOther] = useState(false);
  const [interestOtherText, setInterestOtherText] = useState('');
  const [foodOther, setFoodOther] = useState(false);
  const [foodOtherText, setFoodOtherText] = useState('');
  const [lodgingOther, setLodgingOther] = useState(false);
  const [lodgingOtherText, setLodgingOtherText] = useState('');
  const [knownHotel, setKnownHotel] = useState(false);
  const [knownHotelName, setKnownHotelName] = useState('');
  const [knownHotelRoom, setKnownHotelRoom] = useState('');
  const [referralCode, setReferralCode] = useState('');
  const [formData, setFormData] = useState({ birth_date: '' });
  const [fullPhone, setFullPhone] = useState('');
  const [isPhoneValid, setIsPhoneValid] = useState(false);

  useEffect(() => {
    const fromUrl = normalizeAffiliateRef(searchParams.get('ref'));
    if (fromUrl) {
      persistAffiliateRef(fromUrl);
      setReferralCode(fromUrl);
      return;
    }
    const stored = readPersistedAffiliateRef();
    if (stored) setReferralCode(stored);
  }, [searchParams]);

  // ── Draft restore (once, after mount — localStorage is browser-only) ──
  useEffect(() => {
    // A previous request whose Travel DNA was postponed («أكملها لاحقاً»)
    const pending = readPendingDna();
    // localStorage only exists after hydration — syncing from it here is intentional.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (pending) setPendingDna(pending);
    const draft = readDraft();
    hydratedRef.current = true;
    if (!draft) return;
    const d = draft.state;
    setSelectedCountries(d.selectedCountries ?? []);
    setSelectedCities(d.selectedCities ?? []);
    setIsOtherCountry(Boolean(d.isOtherCountry));
    setCustomCountry(d.customCountry ?? '');
    setCustomCities(d.customCities ?? {});
    setActiveCustomCityFor(null);
    setInterestOther(Boolean(d.interestOther));
    setInterestOtherText(d.interestOtherText ?? '');
    setFoodOther(Boolean(d.foodOther));
    setFoodOtherText(d.foodOtherText ?? '');
    setLodgingOther(Boolean(d.lodgingOther));
    setLodgingOtherText(d.lodgingOtherText ?? '');
    setKnownHotel(Boolean(d.knownHotel));
    setKnownHotelName(d.knownHotelName ?? '');
    setKnownHotelRoom(d.knownHotelRoom ?? '');
    setFormData({ birth_date: d.birthDate ?? '' });
    if (d.fullPhone) {
      setFullPhone(d.fullPhone);
      setIsPhoneValid(requireValidPhone(d.fullPhone).isValid);
    }
    const restoredStep = Math.min(Math.max(Number(draft.step) || 0, 0), STEP_COUNT - 1);
    setStep(restoredStep);
    setMaxStep(restoredStep);
    setPendingDomFields(draft.fields);
    setDraftRestored(true);
  }, []);

  // ?dest=<country> (or an in-page «اختر وجهتك» shortcut) pre-selects country + signature city
  const applyDestination = useCallback(
    (destRaw: string) => {
      const raw = String(destRaw ?? '').trim();
      if (!raw) return false;
      // Bank ids can be free text («كوريا»): resolve canonical ids («korea») to the entry the form shows.
      const match = findTripDestination(tripDestinations, raw) ?? findTripDestination(tripDestinations, raw.toLowerCase());
      const dest = match?.id ?? raw.toLowerCase();
      const cities = match?.cities ?? getTripCountryById(dest)?.cities ?? [];
      if (!cities.length) return false;
      const canon = canonicalTripCountryId(dest, match?.labelAr);
      const signature = canon ? SIGNATURE_CITY[canon] : undefined;
      const cityId = (canon && signature ? cities.find((c) => cityMatches(c, canon, signature))?.id : undefined) ?? cities[0]!.id;
      setSelectedCountries((prev) => (prev.includes(dest) ? prev : [...prev, dest]));
      setSelectedCities((prev) => (prev.some((k) => k.startsWith(`${dest}:`)) ? prev : [...prev, `${dest}:${cityId}`]));
      setStepError(null);
      return true;
    },
    [tripDestinations],
  );

  const appliedDestRef = useRef<string | null>(null);
  useEffect(() => {
    const dest = String(searchParams.get('dest') ?? '').trim().toLowerCase();
    if (!dest || appliedDestRef.current === dest || !hydratedRef.current) return;
    if (applyDestination(dest)) appliedDestRef.current = dest;
  }, [searchParams, applyDestination]);

  useEffect(() => {
    const onSelect = (e: Event) => {
      const country = (e as CustomEvent<SelectDestinationDetail>).detail?.country;
      if (country && applyDestination(country)) appliedDestRef.current = country;
    };
    window.addEventListener(SELECT_DESTINATION_EVENT, onSelect);
    return () => window.removeEventListener(SELECT_DESTINATION_EVENT, onSelect);
  }, [applyDestination]);

  // Second pass: dependent inputs (cities, «visited before» radios) now exist in the DOM.
  useEffect(() => {
    if (!pendingDomFields || !formRef.current) return;
    applyDraftFields(formRef.current, pendingDomFields);
    setPendingDomFields(null);
  }, [pendingDomFields]);

  const latestRef = useRef<{ step: number; state: DraftState }>({ step: 0, state: {} as DraftState });
  // Keep the latest snapshot for the debounced saver (declared before the save effect below).
  useEffect(() => {
    latestRef.current = {
    step,
    state: {
      selectedCountries,
      selectedCities,
      isOtherCountry,
      customCountry,
      customCities,
      interestOther,
      interestOtherText,
      foodOther,
      foodOtherText,
      lodgingOther,
      lodgingOtherText,
      knownHotel,
      knownHotelName,
      knownHotelRoom,
      birthDate: formData.birth_date,
      fullPhone,
    },
    };
  });

  const scheduleSave = useCallback(() => {
    if (!hydratedRef.current) return;
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      const form = formRef.current;
      if (!form) return;
      const fields: Array<[string, string]> = [];
      new FormData(form).forEach((value, key) => {
        if (typeof value === 'string' && !STATE_FIELDS.has(key)) fields.push([key, value]);
      });
      const { step: currentStep, state: snapshot } = latestRef.current;
      const hasContent =
        fields.some(([k, v]) => ['full_name', 'email', 'dream_feeling'].includes(k) && v.trim() !== '') ||
        snapshot.selectedCountries.length > 0 ||
        snapshot.isOtherCountry ||
        snapshot.fullPhone !== '';
      if (!hasContent) return;
      writeDraft({ v: 1, savedAt: Date.now(), step: currentStep, fields, state: snapshot });
      setDraftSaved(true);
    }, 450);
  }, []);

  useEffect(() => {
    scheduleSave();
  }, [
    scheduleSave,
    step,
    selectedCountries,
    selectedCities,
    isOtherCountry,
    customCountry,
    customCities,
    interestOther,
    interestOtherText,
    foodOther,
    foodOtherText,
    lodgingOther,
    lodgingOtherText,
    knownHotel,
    knownHotelName,
    knownHotelRoom,
    formData.birth_date,
    fullPhone,
  ]);

  useEffect(() => () => window.clearTimeout(saveTimerRef.current), []);

  /** Any edit: clear the inline hint (the visitor is fixing it) and queue a draft save. */
  function onFormEdit() {
    setStepError(null);
    scheduleSave();
  }

  function resetAllState() {
    setFormData({ birth_date: '' });
    setSelectedCountries([]);
    setSelectedCities([]);
    setIsOtherCountry(false);
    setCustomCountry('');
    setActiveCustomCityFor(null);
    setCustomCities({});
    setInterestOther(false);
    setInterestOtherText('');
    setFoodOther(false);
    setFoodOtherText('');
    setLodgingOther(false);
    setLodgingOtherText('');
    setKnownHotel(false);
    setKnownHotelName('');
    setKnownHotelRoom('');
    setFullPhone('');
    setIsPhoneValid(false);
    setStep(0);
    setMaxStep(0);
    setStepError(null);
    setDraftRestored(false);
    setDraftSaved(false);
  }

  function startOver() {
    window.clearTimeout(saveTimerRef.current);
    clearDraft();
    formRef.current?.reset();
    resetAllState();
    setState(null);
  }

  function setCountry(id: string, on: boolean) {
    setSelectedCountries((prev) => toggleListItem(prev, id, on));
    if (!on) {
      setSelectedCities((prev) => prev.filter((k) => !k.startsWith(`${id}:`)));
      setCustomCities((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setActiveCustomCityFor((cur) => (cur === id ? null : cur));
    }
  }

  function setCity(composite: string, on: boolean) {
    setSelectedCities((prev) => toggleListItem(prev, composite, on));
  }

  function countryCities(id: string) {
    return tripDestinations.find((c) => c.id === id)?.cities ?? getTripCountryById(id)?.cities ?? [];
  }

  function togglePopular(pick: (typeof POPULAR_PICKS)[number]) {
    const on = selectedCountries.includes(pick.country);
    setStepError(null);
    if (on) {
      setCountry(pick.country, false);
      return;
    }
    setCountry(pick.country, true);
    if (countryCities(pick.country).some((c) => c.id === pick.city)) {
      setCity(`${pick.country}:${pick.city}`, true);
    }
  }

  function toggleOtherCountry(on: boolean) {
    setIsOtherCountry(on);
    if (on) {
      // Other country has no catalog cities — open custom city input immediately
      setCity('other:other', true);
      setActiveCustomCityFor('other');
    } else {
      setCustomCountry('');
      setSelectedCities((prev) => prev.filter((k) => !k.startsWith('other:')));
      setCustomCities((prev) => {
        if (!('other' in prev)) return prev;
        const next = { ...prev };
        delete next.other;
        return next;
      });
      setActiveCustomCityFor((cur) => (cur === 'other' ? null : cur));
    }
  }

  function toggleOtherCity(countryId: string, on: boolean) {
    const composite = `${countryId}:other`;
    setCity(composite, on);
    if (on) {
      setActiveCustomCityFor(countryId);
    } else {
      setActiveCustomCityFor((cur) => (cur === countryId ? null : cur));
      setCustomCities((prev) => {
        if (!(countryId in prev)) return prev;
        const next = { ...prev };
        delete next[countryId];
        return next;
      });
    }
  }

  function displayCountryLabel(id: string): string {
    if (id === 'other') return customCountry.trim() || f.otherCountry;
    return countryLabel(id);
  }

  /** Client-side gate per step — the server re-validates everything on submit. */
  function validateStep(n: number): string | null {
    const form = formRef.current;
    const value = (name: string) => String((form?.elements.namedItem(name) as HTMLInputElement | null)?.value ?? '').trim();
    if (n === 0) {
      if (!value('full_name')) return m.nameRequired;
      const phoneCheck = requireValidPhone(fullPhone);
      if (!isPhoneValid || !phoneCheck.isValid) return phoneCheck.error ?? WHATSAPP_INCOMPLETE_ERROR;
      const email = value('email');
      if (email && !EMAIL_RE.test(email)) return m.emailInvalid;
      if (!formData.birth_date) return f.birthDateRequired;
      return null;
    }
    if (n === 1) {
      if (selectedCountries.length === 0 && !isOtherCountry) return m.countryRequired;
      if (isOtherCountry && !customCountry.trim()) return f.otherCountryRequired;
      for (const composite of selectedCities) {
        if (!composite.endsWith(':other')) continue;
        const countryId = composite.slice(0, composite.lastIndexOf(':'));
        if (!String(customCities[countryId] ?? '').trim()) return f.otherCityRequired;
      }
      if (isOtherCountry && !selectedCities.some((k) => k.startsWith('other:'))) return f.otherCityRequired;
      if (selectedCities.length === 0) return m.cityRequired;
      return null;
    }
    if (n === 2) {
      const days = Number(value('travel_days'));
      if (!Number.isFinite(days) || days < 3 || days > 30) return m.travelDaysInvalid;
      const travelers = Number(value('travelers_count'));
      if (!Number.isFinite(travelers) || travelers < 1 || travelers > 20) return m.travelersInvalid;
      return null;
    }
    if (n === 3) {
      const consent = form?.querySelector<HTMLInputElement>('input[name="media_consent"]:checked')?.value;
      if (consent !== 'yes' && consent !== 'no') return m.consentRequired;
      if (!value('dream_feeling')) return m.dreamRequired;
    }
    return null;
  }

  function scrollToTop() {
    window.requestAnimationFrame(() => {
      const el = topRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY - 96;
      if (el.getBoundingClientRect().top < 0 || el.getBoundingClientRect().top > window.innerHeight * 0.6) {
        window.scrollTo({ top, behavior: 'smooth' });
      }
    });
  }

  function goToStep(n: number) {
    const target = Math.min(Math.max(n, 0), STEP_COUNT - 1);
    setStepDirection(target >= step ? 'fwd' : 'back');
    setStepError(null);
    setState(null);
    setStep(target);
    setMaxStep((prev) => Math.max(prev, target));
    scrollToTop();
  }

  function goNext() {
    const err = validateStep(step);
    if (err) {
      setStepError(err);
      return;
    }
    goToStep(step + 1);
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isSubmitting || pending || submitLockRef.current) return;

    // Enter key on an earlier step = «next», never a premature submit
    if (step < STEP_COUNT - 1) {
      goNext();
      return;
    }

    for (let n = 0; n < STEP_COUNT; n += 1) {
      const err = validateStep(n);
      if (err) {
        if (n !== step) goToStep(n);
        setStepError(err);
        return;
      }
    }

    const form = e.currentTarget;
    const fd = new FormData(form);
    const phoneCheck = requireValidPhone(fullPhone || String(fd.get('phone_wa') ?? ''));
    if (!isPhoneValid || !phoneCheck.isValid) {
      goToStep(0);
      setStepError(phoneCheck.error ?? WHATSAPP_INCOMPLETE_ERROR);
      return;
    }
    fd.set('phone_wa', phoneCheck.formattedPhone);

    submitLockRef.current = true;
    setIsSubmitting(true);

    // Sanitize "Other" placeholders → typed values (server also re-sanitizes before insert)
    if (isOtherCountry) {
      const countryName = customCountry.trim();
      fd.append('dest_countries', 'other');
      fd.set('dest_countries_other', countryName);
    }

    // Drop any stale city_other_* then write only active custom cities
    for (const key of [...fd.keys()]) {
      if (key.startsWith('city_other_')) fd.delete(key);
    }
    for (const [countryId, cityName] of Object.entries(customCities)) {
      const trimmed = cityName.trim();
      if (!trimmed) continue;
      if (!selectedCities.includes(`${countryId}:other`)) continue;
      // Never send the literal label "أخرى" / "Other" as the city name
      if (trimmed === 'أخرى' || trimmed === 'Other' || trimmed.toLowerCase() === 'other') {
        goToStep(1);
        setStepError(f.otherCityRequired);
        submitLockRef.current = false;
        setIsSubmitting(false);
        return;
      }
      fd.set(`city_other_${countryId}`, trimmed);
    }

    if (
      isOtherCountry &&
      (customCountry.trim() === 'أخرى' ||
        customCountry.trim() === 'Other' ||
        customCountry.trim().toLowerCase() === 'other')
    ) {
      goToStep(1);
      setStepError(f.otherCountryRequired);
      submitLockRef.current = false;
      setIsSubmitting(false);
      return;
    }
    if (interestOther) {
      fd.append('interests', 'other');
      if (interestOtherText.trim()) fd.set('interests_other', interestOtherText.trim());
    }
    if (foodOther) {
      fd.append('food_prefs', 'other');
      if (foodOtherText.trim()) fd.set('food_prefs_other', foodOtherText.trim());
    }
    if (lodgingOther) {
      fd.append('lodging_prefs', 'other');
      if (lodgingOtherText.trim()) fd.set('lodging_prefs_other', lodgingOtherText.trim());
    }
    fd.delete('preferred_hotel');
    fd.delete('preferred_room_type');
    if (knownHotel && knownHotelName.trim()) {
      fd.set('preferred_hotel', knownHotelName.trim());
      if (knownHotelRoom.trim()) fd.set('preferred_room_type', knownHotelRoom.trim());
    }
    const ref = normalizeAffiliateRef(referralCode) || normalizeAffiliateRef(fd.get('ref_code') as string) || normalizeAffiliateRef(fd.get('referral_code') as string);
    if (ref) fd.set('ref_code', ref);
    const submittedName = String(fd.get('full_name') ?? '').trim();
    const submittedPhone = phoneCheck.formattedPhone;
    setState(null);
    setStepError(null);
    startTransition(() => {
      void (async () => {
        try {
          const res = await submitCustomerLead(fd);
          setState(res);
          if (res.ok) {
            window.clearTimeout(saveTimerRef.current);
            clearDraft();
            form.reset();
            resetAllState();
            setSuccess({
              name: submittedName,
              phone: submittedPhone,
              dnaPath: res.dnaPath ?? null,
              autoWelcomeQueued: Boolean(res.autoWelcomeQueued),
            });
            scrollToTop();
          }
        } catch (err) {
          console.error('Supabase Error:', err);
          const detail =
            err instanceof Error
              ? err.message
              : typeof err === 'string'
                ? err
                : 'Unknown client error';
          setState({ ok: false, error: `${t.ui.saveFailed} ${detail}` });
        } finally {
          submitLockRef.current = false;
          setIsSubmitting(false);
        }
      })();
    });
  }

  const effectiveCountries = [
    ...selectedCountries,
    ...(isOtherCountry ? (['other'] as const) : []),
  ];
  const showCityPicker = effectiveCountries.length > 0;
  const stepLabels = [m.stepContact, m.stepDestination, m.stepPrefs, m.stepDna];
  const isLastStep = step === STEP_COUNT - 1;
  const busy = pending || isSubmitting;
  const progressPct = Math.round(((step + 1) / STEP_COUNT) * 100);
  const lockedReferral = normalizeAffiliateRef(referralCode);
  const popularPicks = POPULAR_PICKS.filter(
    (p) => tripDestinations.some((c) => c.id === p.country) || Boolean(getTripCountryById(p.country)),
  );
  const panelClass = `wl-step-panel ${stepDirection === 'back' ? 'wl-step-back' : 'wl-step-fwd'}`;

  if (success) {
    return (
      <div ref={topRef}>
        <InstantDnaSuccess
          name={success.name}
          dnaPath={success.dnaPath}
          onReset={() => {
            setSuccess(null);
            setState(null);
          }}
          onLater={() => {
            setSuccess(null);
            setState(null);
            setPendingDna(readPendingDna());
            scrollToTop();
          }}
        />
      </div>
    );
  }

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      onInput={onFormEdit}
      onChange={onFormEdit}
      noValidate
      className="mx-auto max-w-3xl space-y-5"
      dir={dir}
    >
      {selectedCountries.map((id) => (
        <input key={id} type="hidden" name="dest_countries" value={id} />
      ))}
      {selectedCities.map((k) => (
        <input key={k} type="hidden" name="cities" value={k} />
      ))}

      {pendingDna ? (
        <div className="wl-instant-success flex flex-col gap-3 rounded-2xl border border-[#D9B238]/40 bg-white px-4 py-4 shadow-sm sm:flex-row sm:items-center sm:px-6">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#D9B238]/15 text-[#8A6A12]" aria-hidden>
            <Sparkles className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1 text-start">
            <p className="text-sm font-black text-[#1C2E3A]">
              {m.resumeTitle.replace('{name}', pendingDna.name).replace(/\s+،/, '،')}
            </p>
            <p className="mt-0.5 text-xs font-bold leading-relaxed text-gray-500">{m.resumeBody}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <a
              href={`${pendingDna.path}${pendingDna.path.includes('?') ? '&' : '?'}arrived=1`}
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-[#D9B238] px-5 text-xs font-black text-[#1C2E3A] shadow-sm transition hover:brightness-95"
            >
              {m.resumeCta}
            </a>
            <button
              type="button"
              onClick={() => {
                clearPendingDna();
                setPendingDna(null);
              }}
              className="h-10 rounded-full px-3 text-[11px] font-bold text-gray-400 hover:text-[#1C2E3A]"
            >
              {m.resumeDismiss}
            </button>
          </div>
        </div>
      ) : null}

      {/* ── The wizard card ── */}
      <div ref={topRef} className="overflow-hidden rounded-3xl border border-amber-100/50 bg-white shadow-xl shadow-[#1C2E3A]/[0.06]">
        {/* Luxury progress stepper */}
        <div className="border-b border-amber-100/60 bg-gradient-to-b from-[#FBF8F1] to-white px-4 pb-5 pt-5 sm:px-8">
          <ol className="flex items-start" aria-label={m.stepOf.replace('{n}', String(step + 1)).replace('{total}', String(STEP_COUNT))}>
            {stepLabels.map((label, i) => {
              const done = i < step;
              const current = i === step;
              const reachable = i <= maxStep;
              return (
                <li key={label} className="flex min-w-0 flex-1 items-start">
                  <button
                    type="button"
                    disabled={!reachable || busy || current}
                    onClick={() => (i < step ? goToStep(i) : goNext())}
                    aria-current={current ? 'step' : undefined}
                    className="group flex w-full min-w-0 flex-col items-center gap-1.5 disabled:cursor-default"
                  >
                    <span
                      className={`flex h-9 w-9 items-center justify-center rounded-full text-sm font-black transition-all duration-300 ${
                        current
                          ? 'bg-[#D9B238] text-[#1C2E3A] shadow-[0_0_0_5px_rgba(217,178,56,0.18)]'
                          : done
                            ? 'border-2 border-[#D9B238] bg-white text-[#B8921E]'
                            : 'border border-gray-200 bg-white text-gray-400'
                      }`}
                    >
                      {done ? <Check className="h-4 w-4" strokeWidth={3} aria-hidden /> : i + 1}
                    </span>
                    <span
                      className={`max-w-full truncate px-0.5 text-[11px] font-black sm:text-xs ${
                        current ? 'text-[#1C2E3A]' : done ? 'text-[#B8921E]' : 'text-gray-400'
                      }`}
                    >
                      {label}
                    </span>
                  </button>
                  {i < STEP_COUNT - 1 ? (
                    <span aria-hidden className="mt-[18px] h-0.5 min-w-[12px] flex-1 overflow-hidden rounded-full bg-gray-200">
                      <span
                        className="block h-full rounded-full bg-[#D9B238] transition-[width] duration-500 ease-out"
                        style={{ width: done ? '100%' : '0%' }}
                      />
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ol>

          <div className="mt-4 flex items-center gap-3">
            <div
              className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#F1EADB]"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progressPct}
            >
              <div
                className="h-full rounded-full bg-gradient-to-l from-[#D9B238] to-[#E9CB6A] transition-[width] duration-500 ease-out"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <span className="w-11 shrink-0 text-end text-[11px] font-black tabular-nums text-[#8A6A12]">{progressPct}%</span>
          </div>

          <div className="mt-2 flex min-h-[16px] items-center justify-between gap-3">
            <p className="text-[11px] font-bold text-gray-400">
              {m.stepOf.replace('{n}', String(step + 1)).replace('{total}', String(STEP_COUNT))}
            </p>
            <p className={`flex items-center gap-1 text-[10px] font-bold text-gray-400 transition-opacity duration-300 ${draftSaved ? 'opacity-100' : 'opacity-0'}`} aria-live="polite">
              <Check className="h-3 w-3 text-[#D9B238]" aria-hidden />
              {m.draftSaved}
            </p>
          </div>

          {draftRestored ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F4EFE6] px-3 py-2 text-[11px] font-bold text-[#1C2E3A]">
              <span>{m.draftRestored}</span>
              <button type="button" onClick={startOver} className="font-black text-[#8A6A12] underline underline-offset-4">
                {m.draftClear}
              </button>
            </div>
          ) : null}
        </div>

        <div className="px-4 py-6 sm:px-8 sm:py-8">
          {/* ── 1 · التواصل ── */}
          <div hidden={step !== 0} className={panelClass}>
            <SectionCard n={1} title={m.step1Title} subtitle={f.section1Subtitle}>
              <div>
                <label className={FIELD_LABEL} htmlFor="trip-full-name">{f.fullName}</label>
                <input
                  id="trip-full-name"
                  name="full_name"
                  required
                  autoComplete="name"
                  enterKeyHint="next"
                  className={INPUT_CLASS}
                  placeholder={f.fullNamePlaceholder}
                />
              </div>
              <WhatsAppInput
                name="phone_wa"
                value={fullPhone}
                autoDetectCountry
                onChange={(phone, isValid) => {
                  setFullPhone(phone);
                  setIsPhoneValid(isValid);
                }}
                required
              />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className={FIELD_LABEL} htmlFor="trip-birth-date">{f.birthDateLabel}</label>
                  <input
                    id="trip-birth-date"
                    name="birth_date"
                    required
                    type="date"
                    className={`${DATE_INPUT_CLASS}`}
                    value={formData.birth_date}
                    onChange={(e) => setFormData((prev) => ({ ...prev, birth_date: e.target.value }))}
                    onClick={(e) => {
                      try {
                        e.currentTarget.showPicker?.();
                      } catch {
                        /* native date input still works */
                      }
                    }}
                  />
                </div>
                <div>
                  <label className={FIELD_LABEL} htmlFor="trip-source">{f.sourceLabel}</label>
                  <select id="trip-source" name="source" className={INPUT_CLASS} defaultValue="">
                    <option value="" disabled>
                      {f.sourcePlaceholder}
                    </option>
                    <option value="instagram">{f.sourceInstagram}</option>
                    <option value="tiktok">{f.sourceTiktok}</option>
                    <option value="snap">{f.sourceSnap}</option>
                    <option value="friend">{f.sourceFriend}</option>
                    <option value="google">{f.sourceGoogle}</option>
                    <option value="event">{f.sourceEvent}</option>
                    <option value="other">{f.sourceOther}</option>
                  </select>
                </div>
              </div>
              <div>
                <label className={FIELD_LABEL} htmlFor="trip-email">{m.emailLabel}</label>
                <input
                  id="trip-email"
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  enterKeyHint="next"
                  dir="ltr"
                  className={`${INPUT_CLASS} text-left`}
                  placeholder={m.emailPlaceholder}
                />
              </div>
              <div>
                <ReferralCodeField
                  value={referralCode}
                  onChange={setReferralCode}
                  autoPrefill={false}
                  inputClassName={INPUT_CLASS}
                />
                {lockedReferral ? (
                  <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[#D9B238]/12 px-3 py-1 text-[11px] font-black text-[#8A6A12]">
                    <span aria-hidden>🎁</span>
                    {m.referralLocked.replace('{code}', lockedReferral)}
                  </p>
                ) : null}
              </div>
            </SectionCard>
          </div>

          {/* ── 2 · الوجهة ── */}
          <div hidden={step !== 1} className={panelClass}>
            <SectionCard n={2} title={m.step2Title} subtitle={f.section2Subtitle}>
              {popularPicks.length ? (
                <div className="rounded-2xl border border-amber-100 bg-[#FBF8F1] p-3">
                  <p className="flex items-center gap-1.5 text-right text-[11px] font-black text-[#8A6A12]">
                    <Sparkles className="h-3.5 w-3.5" aria-hidden />
                    {m.popularTitle}
                  </p>
                  <div className="mt-2.5 grid grid-cols-3 gap-2">
                    {popularPicks.map((pick) => {
                      const on = selectedCountries.includes(pick.country);
                      return (
                        <button
                          key={pick.country}
                          type="button"
                          onClick={() => togglePopular(pick)}
                          aria-pressed={on}
                          className={`flex flex-col items-center justify-center gap-0.5 rounded-xl border px-2 py-2.5 transition-all duration-200 active:scale-[0.97] ${
                            on
                              ? 'border-[#D9B238] bg-[#1C2E3A] text-[#F4EFE6] shadow-sm'
                              : 'border-gray-200 bg-white text-[#1C2E3A] hover:border-[#D9B238]'
                          }`}
                        >
                          <LandmarkIcon id={pick.country} size={28} strokeWidth={2.4} className={on ? 'text-[#E9CB6A]' : 'text-[#1C2E3A]'} />
                          <span className="text-sm font-black">{countryLabel(pick.country)}</span>
                          <span className={`text-[10px] font-bold ${on ? 'text-[#E9CB6A]' : 'text-gray-400'}`}>
                            {on ? <Check className="inline h-3 w-3" aria-hidden /> : null} {cityLabel(pick.country, pick.city)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div className={QUESTION_BLOCK}>
                <p className="text-right text-xs font-black text-[#1C2E3A]">{f.countriesLabel}</p>
                <div className={PILL_ROW}>
                  {tripDestinations.map((c) => {
                    const isSelected = selectedCountries.includes(c.id);
                    return (
                      <DestinationTag
                        key={c.id}
                        label={countryLabel(c.id)}
                        selected={isSelected}
                        onToggle={() => {
                          setStepError(null);
                          setCountry(c.id, !isSelected);
                        }}
                      />
                    );
                  })}
                  <DestinationTag
                    label={f.otherCountry}
                    selected={isOtherCountry}
                    onToggle={() => toggleOtherCountry(!isOtherCountry)}
                  />
                </div>
                {isOtherCountry ? (
                  <div className="mt-4">
                    <input
                      type="text"
                      value={customCountry}
                      onChange={(e) => setCustomCountry(e.target.value)}
                      placeholder={f.otherCountryPlaceholder}
                      className={`${INPUT_CLASS} md:w-1/2`}
                    />
                  </div>
                ) : null}
              </div>

              {showCityPicker ? (
                <div className="space-y-4 border-t border-amber-100/70 pt-4">
                  <p className="text-right text-xs font-black text-[#1C2E3A]">{f.citiesHeading}</p>
                  {effectiveCountries.map((cid) => {
                    const country = cid === 'other' ? null : tripDestinations.find((c) => c.id === cid) ?? getTripCountryById(cid);
                    if (cid !== 'other' && !country) return null;
                    const otherCityOn = selectedCities.includes(`${cid}:other`) || activeCustomCityFor === cid;
                    return (
                      <div key={cid} className={QUESTION_BLOCK}>
                        <p className="text-right text-[11px] font-black text-gray-500">{displayCountryLabel(cid)}</p>
                        <div className={PILL_ROW}>
                          {country?.cities.map((city) => {
                            const composite = `${cid}:${city.id}`;
                            const isSelected = selectedCities.includes(composite);
                            return (
                              <CheckboxPill
                                key={composite}
                                name="cities_ui"
                                value={composite}
                                label={cityLabel(cid, city.id)}
                                checked={isSelected}
                                onChange={(on) => {
                                  setStepError(null);
                                  setCity(composite, on);
                                }}
                              />
                            );
                          })}
                          <DestinationTag
                            label={f.otherCity}
                            selected={otherCityOn}
                            onToggle={() => toggleOtherCity(cid, !otherCityOn)}
                          />
                        </div>
                        {otherCityOn ? (
                          <input
                            type="text"
                            value={customCities[cid] || ''}
                            onChange={(e) => setCustomCities((prev) => ({ ...prev, [cid]: e.target.value }))}
                            placeholder={f.otherCityPlaceholder.replace('{country}', displayCountryLabel(cid))}
                            className={`${INPUT_CLASS} mt-2 max-w-md`}
                          />
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {effectiveCountries.length > 0 ? (
                <div className="space-y-4 border-t border-amber-100/70 pt-4">
                  <p className="text-right text-xs font-black text-[#1C2E3A]">{f.visitSectionTitle}</p>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {effectiveCountries.map((cid) => {
                      if (cid !== 'other' && !tripDestinations.some((country) => country.id === cid) && !getTripCountryById(cid)) {
                        return null;
                      }
                      return (
                        <div key={cid} className={QUESTION_BLOCK}>
                          <p className="text-right text-[11px] font-bold text-gray-600">
                            {f.visitBeforeCountry.replace('{country}', displayCountryLabel(cid))}
                          </p>
                          <div className={PILL_ROW}>
                            <RadioPill name={`visited_before_${cid}`} value="yes" label={f.yes} />
                            <RadioPill name={`visited_before_${cid}`} value="no" label={f.no} defaultChecked />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </SectionCard>
          </div>

          {/* ── 3 · تفضيلات وتوقيت الرحلة ── */}
          <div hidden={step !== 2} className={panelClass}>
            <SectionCard n={3} title={m.step3Title} subtitle={m.step3Subtitle}>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className={FIELD_LABEL} htmlFor="trip-travelers">{f.travelersCount}</label>
                  <input id="trip-travelers" name="travelers_count" type="number" inputMode="numeric" min={1} max={20} defaultValue={2} required className={INPUT_CLASS} />
                </div>
                <div>
                  <label className={FIELD_LABEL} htmlFor="trip-budget">{f.budget}</label>
                  <select id="trip-budget" name="budget_range" className={INPUT_CLASS} defaultValue="">
                    <option value="">{f.budgetUndecided}</option>
                    <option value="economical">{f.budgetEconomical}</option>
                    <option value="moderate">{f.budgetModerate}</option>
                    <option value="comfortable">{f.budgetComfortable}</option>
                    <option value="premium">{f.budgetPremium}</option>
                  </select>
                </div>
                <div>
                  <label className={FIELD_LABEL} htmlFor="trip-start">{f.travelDate}</label>
                  <input id="trip-start" name="travel_start_date" type="date" className={DATE_INPUT_CLASS} />
                </div>
                <div>
                  <label className={FIELD_LABEL} htmlFor="trip-days">{f.travelDays}</label>
                  <input id="trip-days" name="travel_days" type="number" inputMode="numeric" min={3} max={30} defaultValue={10} required className={INPUT_CLASS} />
                </div>
              </div>

              <PillGroup label={m.seasonLabel}>
                <RadioPill name="travel_season" value="winter" label={m.seasonWinter} />
                <RadioPill name="travel_season" value="spring" label={m.seasonSpring} />
                <RadioPill name="travel_season" value="summer" label={m.seasonSummer} />
                <RadioPill name="travel_season" value="autumn" label={m.seasonAutumn} />
                <RadioPill name="travel_season" value="flexible" label={m.seasonFlexible} />
              </PillGroup>

              <PreferenceWithOther
                label={f.lodgingLabel}
                otherLabel={f.sourceOther}
                otherFieldName="lodging_prefs_other"
                otherSelected={lodgingOther}
                onOtherSelected={setLodgingOther}
                otherText={lodgingOtherText}
                onOtherTextChange={setLodgingOtherText}
                otherPlaceholder={t.ui.lodgingOtherPh}
                extraPill={
                  <label className={`${PILL_BASE} ${knownHotel ? PILL_ON : PILL_OFF}`}>
                    <input
                      type="checkbox"
                      checked={knownHotel}
                      onChange={(e) => setKnownHotel(e.target.checked)}
                      className="sr-only"
                    />
                    {f.lodgingKnownHotel}
                  </label>
                }
                after={
                  knownHotel ? (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label className={FIELD_LABEL} htmlFor="preferred-hotel">{f.knownHotelName}</label>
                        <input
                          id="preferred-hotel"
                          type="text"
                          name="preferred_hotel"
                          value={knownHotelName}
                          onChange={(e) => setKnownHotelName(e.target.value)}
                          maxLength={120}
                          autoComplete="off"
                          className={INPUT_CLASS}
                          placeholder={f.knownHotelNamePh}
                        />
                      </div>
                      <div>
                        <label className={FIELD_LABEL} htmlFor="preferred-room-type">{f.knownHotelRoom}</label>
                        <input
                          id="preferred-room-type"
                          type="text"
                          name="preferred_room_type"
                          value={knownHotelRoom}
                          onChange={(e) => setKnownHotelRoom(e.target.value)}
                          maxLength={120}
                          autoComplete="off"
                          className={INPUT_CLASS}
                          placeholder={f.knownHotelRoomPh}
                        />
                      </div>
                    </div>
                  ) : null
                }
              >
                <CheckboxPill name="lodging_prefs" value="boutique" label={f.lodgingBoutique} />
                <CheckboxPill name="lodging_prefs" value="star4" label={f.lodging4} />
                <CheckboxPill name="lodging_prefs" value="star5" label={f.lodging5} />
                <CheckboxPill name="lodging_prefs" value="ryokan" label={f.lodgingRyokan} />
              </PreferenceWithOther>

              <PreferenceWithOther
                label={f.foodLabel}
                otherLabel={f.sourceOther}
                otherFieldName="food_prefs_other"
                otherSelected={foodOther}
                onOtherSelected={setFoodOther}
                otherText={foodOtherText}
                onOtherTextChange={setFoodOtherText}
                otherPlaceholder={t.ui.foodOtherPh}
              >
                <CheckboxPill name="food_prefs" value="halal" label={f.foodHalal} />
                <CheckboxPill name="food_prefs" value="seafood" label={f.foodSeafood} />
                <CheckboxPill name="food_prefs" value="vegetarian" label={f.foodVegetarian} />
                <CheckboxPill name="food_prefs" value="flex" label={f.foodFlex} />
              </PreferenceWithOther>
            </SectionCard>
          </div>

          {/* ── 4 · بصمة السفر (Travel DNA) ── */}
          <div hidden={step !== 3} className={panelClass}>
            <SectionCard n={4} title={m.step4Title} subtitle={m.step4Subtitle}>
              <PillGroup label={m.travelStyleLabel}>
                <RadioPill name="day_start" value="early" label={f.startEarly} />
                <RadioPill name="day_start" value="mid" label={f.startMid} defaultChecked />
                <RadioPill name="day_start" value="late" label={f.startLate} />
              </PillGroup>
              <PillGroup label={f.paceLabel}>
                <RadioPill name="pace" value="calm" label={f.paceCalm} />
                <RadioPill name="pace" value="medium" label={f.paceMedium} defaultChecked />
                <RadioPill name="pace" value="active" label={f.paceActive} />
              </PillGroup>
              <PillGroup label={f.walkingLabel}>
                <RadioPill name="walking" value="low" label={f.walkLow} />
                <RadioPill name="walking" value="medium" label={f.walkMed} defaultChecked />
                <RadioPill name="walking" value="high" label={f.walkHigh} />
              </PillGroup>

              <PreferenceWithOther
                label={f.section3Title}
                otherLabel={f.sourceOther}
                otherFieldName="interests_other"
                otherSelected={interestOther}
                onOtherSelected={setInterestOther}
                otherText={interestOtherText}
                onOtherTextChange={setInterestOtherText}
                otherPlaceholder={t.ui.interestOtherPh}
              >
                <CheckboxPill name="interests" value="anime" label={f.interestAnime} />
                <CheckboxPill name="interests" value="history" label={f.interestHistory} />
                <CheckboxPill name="interests" value="nature" label={f.interestNature} />
                <CheckboxPill name="interests" value="kpop" label={f.interestKpop} />
                <CheckboxPill name="interests" value="shopping" label={f.interestShopping} />
                <CheckboxPill name="interests" value="seasonal_festivals" label={f.interestSeasonal} />
                <CheckboxPill name="interests" value="adventure_local" label={f.interestAdventure} />
                <CheckboxPill name="interests" value="workshops_crafts" label={f.interestWorkshops} />
                <CheckboxPill name="interests" value="spa_wellness" label={f.interestSpa} />
                <CheckboxPill name="interests" value="photo_tours" label={f.interestPhoto} />
              </PreferenceWithOther>

              <div className="rounded-2xl border border-amber-100 bg-[#FBF8F1] p-4">
                <p className="text-start text-xs font-black text-[#1C2E3A]">📷 {m.consentLabel}</p>
                <p className="mt-1 text-[11px] font-bold leading-relaxed text-gray-500">{m.consentHint}</p>
                <div className={`${PILL_ROW} mt-3`}>
                  <RadioPill name="media_consent" value="yes" label={m.consentYes} />
                  <RadioPill name="media_consent" value="no" label={m.consentNo} />
                </div>
              </div>

              <div>
                <label className={FIELD_LABEL} htmlFor="trip-dream">{f.dreamLabel}</label>
                <textarea id="trip-dream" name="dream_feeling" required rows={4} className={TEXTAREA_CLASS} placeholder={f.dreamPlaceholder} />
              </div>
            </SectionCard>
          </div>

          {stepError || state?.error ? (
            <div role="alert" className="mt-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-[#7A5A0E]">
              {stepError || state?.error}
            </div>
          ) : null}

          <div className="mt-8 flex flex-col-reverse gap-3 border-t border-amber-100/70 pt-6 sm:flex-row sm:items-center sm:justify-between">
            {step > 0 ? (
              <button
                type="button"
                onClick={() => goToStep(step - 1)}
                disabled={busy}
                className="inline-flex h-12 items-center justify-center rounded-full border border-transparent bg-transparent px-6 text-sm font-black text-[#1C2E3A]/70 transition hover:border-[#1C2E3A]/15 hover:text-[#1C2E3A] disabled:opacity-50"
              >
                {dir === 'rtl' ? '→' : '←'} {m.back}
              </button>
            ) : (
              <span className="hidden sm:block" />
            )}

            {isLastStep ? (
              <button
                type="submit"
                disabled={busy}
                className="inline-flex h-12 min-w-[240px] items-center justify-center gap-2 rounded-full bg-[#D9B238] px-8 text-sm font-black text-[#1C2E3A] shadow-[0_12px_28px_-12px_rgba(217,178,56,0.9)] transition-all hover:-translate-y-0.5 hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                {m.submitSmart}
              </button>
            ) : (
              <button
                type="button"
                onClick={goNext}
                className="inline-flex h-12 min-w-[220px] items-center justify-center gap-2 rounded-full bg-[#D9B238] px-7 text-sm font-black text-[#1C2E3A] shadow-[0_12px_28px_-12px_rgba(217,178,56,0.9)] transition-all hover:-translate-y-0.5 hover:brightness-95"
              >
                {m.continueTo.replace('{step}', stepLabels[step + 1] ?? '')} {dir === 'rtl' ? '←' : '→'}
              </button>
            )}
          </div>
        </div>
      </div>
    </form>
  );
}
