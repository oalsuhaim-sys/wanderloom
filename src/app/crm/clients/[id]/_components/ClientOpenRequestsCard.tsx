'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ClipboardList, ExternalLink } from 'lucide-react';

import { getClientAccessToken } from '@/lib/crm-session-token';

type OpenRequest = {
  id: string;
  destination: string;
  stage: string;
  stageLabel: string;
  createdAt: string | null;
  travelDate: string | null;
  travelDays: number | null;
};

/** «طلبات العميل الجارية»: shows that this client has a request moving through the pipeline. */
export function ClientOpenRequestsCard({ clientId, refreshKey }: { clientId: string; refreshKey: number }) {
  const [requests, setRequests] = useState<OpenRequest[] | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const token = await getClientAccessToken();
        const res = await fetch(`/api/crm/clients/${encodeURIComponent(clientId)}/requests`, {
          cache: 'no-store',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        const json = (await res.json().catch(() => ({}))) as { ok?: boolean; requests?: OpenRequest[] };
        if (alive) setRequests(json.ok ? json.requests ?? [] : []);
      } catch {
        if (alive) setRequests([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [clientId, refreshKey]);

  if (!requests || requests.length === 0) return null;

  return (
    <section
      dir="rtl"
      aria-label="طلبات العميل الجارية"
      className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-500/30 dark:bg-amber-500/10">
      <h2 className="flex items-center gap-2 text-sm font-black text-amber-900 dark:text-amber-200">
        <ClipboardList className="h-4 w-4" aria-hidden />
        {requests.length === 1 ? 'لدى العميل طلب جارٍ' : `لدى العميل ${requests.length} طلبات جارية`}
      </h2>
      <ul className="mt-3 space-y-2">
        {requests.map((r) => (
          <li
            key={r.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-sm dark:bg-white/5">
            <span className="font-bold text-slate-800 dark:text-slate-100">
              {r.destination || 'رحلة'}
              {r.travelDate ? <span className="ms-2 text-xs font-semibold text-slate-500">· {r.travelDate}</span> : null}
              {r.travelDays ? <span className="ms-1 text-xs font-semibold text-slate-500">· {r.travelDays} أيام</span> : null}
            </span>
            <span className="flex items-center gap-2">
              <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-black text-amber-900">{r.stageLabel}</span>
              <Link
                href={r.stage === 'radar_pending' ? `/crm/radar/${encodeURIComponent(r.id)}` : '/crm/pipeline'}
                className="inline-flex items-center gap-1 text-xs font-black text-slate-700 underline underline-offset-2 dark:text-slate-200">
                متابعة الطلب <ExternalLink className="h-3 w-3" aria-hidden />
              </Link>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
