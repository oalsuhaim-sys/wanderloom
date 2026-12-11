'use client';

import { useEffect, useState } from 'react';

import type { AgencyBankDetails } from '@/lib/system-settings';

/**
 * Transfer details from «إعدادات الوكالة», for public payment pages. Null while loading (or if the
 * settings can't be read) — pages show «—» and disable copy rather than an outdated account.
 */
export function useAgencyBank(): AgencyBankDetails | null {
  const [bank, setBank] = useState<AgencyBankDetails | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/agency-bank', { cache: 'no-store' });
        const json = (await res.json()) as { ok?: boolean; bank?: AgencyBankDetails };
        if (!cancelled && json.ok && json.bank) setBank(json.bank);
      } catch {
        /* keep null */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return bank;
}
