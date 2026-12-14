'use client';

import { useEffect, useState } from 'react';
import { BellRing, Loader2 } from 'lucide-react';

import { enablePushOnThisDevice, getPushDeviceState, sendTestPush, type PushDeviceState } from '@/lib/crm-push-client';

const HINT: Record<PushDeviceState, string> = {
  on: 'مفعّلة على هذا الجهاز — يوصلك إشعار مع كل طلب جديد.',
  off: 'فعّلها ويوصلك إشعار على هذا الجهاز مع كل طلب جديد، حتى والنظام مقفول.',
  denied: 'الإشعارات محظورة لهذا الموقع من إعدادات المتصفح — اسمح بها ثم ارجع هنا.',
  unsupported: 'هذا المتصفح لا يدعم إشعارات الجوال — جرّب Chrome أو Safari الحديث.',
  ios_install: 'على الآيفون: ثبّت النظام على الشاشة الرئيسية أولاً، ثم افتحه منها وفعّل الإشعارات.',
  server_off: 'الإشعارات غير مفعّلة على الخادم بعد (ملف SQL لم يُنفّذ).',
};

/** «إشعارات الجوال» inside the alerts panel: enable on this device + send a test. */
export function CrmPushToggle() {
  const [state, setState] = useState<PushDeviceState | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void getPushDeviceState().then((s) => {
      if (alive) setState(s);
    });
    return () => {
      alive = false;
    };
  }, []);

  const enable = async () => {
    setBusy(true);
    setNote(null);
    try {
      const s = await enablePushOnThisDevice({ prompt: true });
      setState(s);
      if (s === 'on') {
        const r = await sendTestPush();
        setNote(r && r.sent > 0 ? 'تم — أرسلنا لك إشعار تجربة.' : null);
      }
    } catch {
      setNote('تعذّر التفعيل — حاول مرة ثانية.');
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setNote(null);
    try {
      const r = await sendTestPush();
      setNote(!r ? 'تعذّر الإرسال.' : r.sent > 0 ? 'أُرسل — شوف إشعارات جهازك.' : 'ما وصل لأي جهاز — فعّلها من جديد.');
    } finally {
      setBusy(false);
    }
  };

  if (!state) return null;

  return (
    <div className="rounded-xl border border-slate-100 p-3">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-700">
          <BellRing className="h-5 w-5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <strong className="block text-sm font-black text-slate-900">إشعارات الجوال</strong>
          <span className="text-xs font-semibold text-slate-500">{HINT[state]}</span>
        </span>
      </div>
      {state === 'off' || state === 'on' ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {state === 'off' ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void enable()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-black text-white disabled:opacity-60">
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null} فعّل الإشعارات على هذا الجهاز
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void test()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-black text-slate-700 disabled:opacity-60">
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null} جرّب إشعار
            </button>
          )}
          {note ? (
            <span className="text-[11px] font-bold text-slate-500" aria-live="polite">
              {note}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
