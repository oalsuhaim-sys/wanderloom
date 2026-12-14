'use client';

import { useEffect, useRef } from 'react';

import { useCrmEmployee } from '@/app/crm/_components/CrmEmployeeProvider';
import { enablePushOnThisDevice } from '@/lib/crm-push-client';

/**
 * Keeps an already-enabled device registered while the CRM is open (silently — permission is only
 * ever asked from the «فعّل الإشعارات» button in the alerts panel, because browsers block prompts
 * that don't come from a tap). Notifications keep arriving via the service worker when closed.
 */
export function CrmPushNotifications() {
  const { employee } = useCrmEmployee();
  const attempted = useRef(false);

  useEffect(() => {
    if (attempted.current) return;
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;
    attempted.current = true;
    const t = window.setTimeout(() => {
      void enablePushOnThisDevice({ prompt: false, employeeId: employee?.id != null ? String(employee.id) : null }).catch(
        (err) => console.warn('[crm-push] refresh failed:', err),
      );
    }, 1200);
    return () => window.clearTimeout(t);
  }, [employee?.id]);

  return null;
}
