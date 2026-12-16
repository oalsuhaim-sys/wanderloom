'use client'

import {
  Crown,
  Loader2,
  Mail,
  MessageCircle,
  Pencil,
  Phone,
  Trash2,
} from 'lucide-react'

import ClientPaymentWhatsAppButton from '@/app/crm/clients/_components/ClientPaymentWhatsAppButton'
import { ClientReferralBadge } from '@/components/crm/ClientReferralBadge'
import ClientSalesStageControl from '@/app/crm/clients/_components/ClientSalesStageControl'
import {
  clientDisplayTierBadge,
  engagementDotClass,
  engagementStatusLabel,
  formatSarClv,
  parseTravelDnaChips,
  resolveClientDisplayAge,
  resolveClientLifetimeValue,
} from '@/lib/client-crm-profile'
import { whatsAppHref } from '@/lib/crm-lead-actions'
import { CRM_CARD_INTERACTIVE, partnerInitials } from '@/lib/crm-luxury-ui'
import {
  activityLevelBadgeClass,
  parseDnaInterests,
  resolveClientDnaDisplay,
  type VipClientProfile,
} from '@/lib/clientsTravelDna'

/**
 * Status badge — `total_trips` + `status` only (single source of truth).
 * total_trips > 0 → عميل | status مهتم/interested → مهتم | else عميل جديد
 */
export function resolveClientCardStatusBadge(
  client: VipClientProfile,
  tripsFallback: number = 0,
): { label: string; className: string } {
  const totalTrips = Math.max(
    0,
    Math.floor(Number(client.total_trips || 0)),
    Math.floor(Number(tripsFallback) || 0),
  )

  let badgeLabel = 'عميل جديد'
  let badgeStyle =
    'border-slate-200 bg-slate-100 text-slate-700 dark:border-[#2D3F3A] dark:bg-[#1A2421] dark:text-slate-300'

  if (totalTrips > 0) {
    badgeLabel = 'عميل'
    badgeStyle =
      'border-emerald-300 bg-emerald-100 text-emerald-800 dark:border-emerald-700/50 dark:bg-emerald-950/40 dark:text-emerald-300'
  } else {
    const status = String(client.status ?? '').trim()
    const normalized = status.toLowerCase()
    if (status === 'مهتم' || normalized === 'مهتم' || normalized === 'interested') {
      badgeLabel = 'مهتم'
      badgeStyle =
        'border-amber-300 bg-amber-100 text-amber-800 dark:border-[#D4AF37]/45 dark:bg-[#D4AF37]/20 dark:text-[#D4AF37]'
    }
  }

  return { label: badgeLabel, className: badgeStyle }
}

export type ClientCardProps = {
  client: VipClientProfile
  trips: number
  deletingId?: string | null
  manageProfileLabel?: string
  noContactLabel?: string
  editLabel?: string
  deleteLabel?: string
  onOpenProfile: (client: VipClientProfile) => void
  onEdit: (client: VipClientProfile) => void
  onDelete: (client: VipClientProfile) => void
  onSalesStageUpdated: (clientId: string, stage: string) => void
}

/** CRM directory card — reads DNA directly from the `clients` row (with travel_dna fallbacks). */
export default function ClientCard({
  client,
  trips,
  deletingId = null,
  manageProfileLabel = 'إدارة الملف',
  noContactLabel = 'لا توجد بيانات اتصال',
  editLabel = 'تعديل',
  deleteLabel = 'حذف',
  onOpenProfile,
  onEdit,
  onDelete,
  onSalesStageUpdated,
}: ClientCardProps) {
  const tier = clientDisplayTierBadge(client)
  const clv = resolveClientLifetimeValue(client)
  const displayName = client.name?.trim() || '—'
  // Age from birth_date (preferred), fallback to persisted clients.age
  const displayAge = resolveClientDisplayAge(client)
  const dna = resolveClientDnaDisplay(client)
  const interestTags = parseDnaInterests(dna.dna_interests)
  const activity = dna.dna_activity_level?.trim()
  const dnaChips = parseTravelDnaChips({
    travel_dna: client.travel_dna,
    dna_interests: client.dna_interests,
    dna_activity_level: client.dna_activity_level,
    food_allergies: client.food_allergies,
    dietary: client.dietary,
    tags: client.tags,
  })
  const engagement = client.engagement_status
  const wa = client.phone_wa?.trim() ? whatsAppHref(client.phone_wa) : null
  const totalTrips = Math.max(
    0,
    Math.floor(Number(client.total_trips || 0)),
    Math.floor(Number(trips) || 0),
  )
  const statusBadge = resolveClientCardStatusBadge(client, trips)

  // Compact card: at most 3 DNA chips on the card; the rest live in the client file.
  const chipLabels = (dnaChips.length > 0 ? dnaChips.map((c) => c.label) : interestTags).filter(Boolean)
  const shownChips = chipLabels.slice(0, 3)
  const moreChips = chipLabels.length - shownChips.length

  return (
    <article
      className={`group relative flex cursor-pointer flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-start shadow-sm dark:border-[#2D3F3A] dark:bg-[#22302C] ${CRM_CARD_INTERACTIVE}`}
      onClick={() => onOpenProfile(client)}
    >
      {/* Header: avatar · name, age, contact · status */}
      <header className="flex items-start gap-3">
        <div className="relative shrink-0">
          <div
            className="flex h-12 w-12 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-base font-bold text-slate-700 dark:border-[#D4AF37]/30 dark:bg-[#1A2421] dark:text-[#D4AF37]"
            aria-hidden
          >
            {partnerInitials(displayName)}
          </div>
          {engagement ? (
            <span
              className={`absolute -bottom-0.5 -start-0.5 h-3 w-3 rounded-full ring-2 ring-white dark:ring-[#22302C] ${engagementDotClass(engagement)}`}
              title={engagementStatusLabel(engagement)}
              aria-label={`التفاعل: ${engagementStatusLabel(engagement)}`}
            />
          ) : null}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <h2 className="truncate text-base font-bold leading-snug text-slate-900 dark:text-white" title={displayName}>
              {displayName}
            </h2>
            {displayAge ? (
              <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300">
                {`${displayAge} سنة`}
              </span>
            ) : null}
          </div>
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
            {client.phone_wa ? (
              <a
                href={`tel:${client.phone_wa.replace(/\s+/g, '')}`}
                dir="ltr"
                className="inline-flex items-center gap-1 transition hover:text-slate-800 dark:hover:text-[#D4AF37]"
                onClick={(e) => e.stopPropagation()}
              >
                <Phone className="h-3 w-3 shrink-0" aria-hidden />
                {client.phone_wa}
              </a>
            ) : null}
            {client.email ? (
              <a
                href={`mailto:${client.email}`}
                dir="ltr"
                title={client.email}
                className="inline-flex min-w-0 max-w-full items-center gap-1 transition hover:text-slate-800 dark:hover:text-[#D4AF37]"
                onClick={(e) => e.stopPropagation()}
              >
                <Mail className="h-3 w-3 shrink-0" aria-hidden />
                <span className="truncate">{client.email}</span>
              </a>
            ) : null}
            {!client.phone_wa && !client.email ? <span>{noContactLabel}</span> : null}
          </div>
        </div>

        <span
          className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-black ${statusBadge.className}`}
          title={`الحالة: ${statusBadge.label}`}
        >
          {statusBadge.label}
        </span>
      </header>

      {/* Value · tier · trips · sales stage */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className="rounded-md border border-emerald-200/80 bg-emerald-50 px-2 py-1 text-[10px] font-bold text-emerald-800 dark:border-emerald-800/40 dark:bg-emerald-950/30 dark:text-emerald-300"
          dir="ltr"
          title="Lifetime Value"
        >
          {formatSarClv(clv)}
        </span>
        <span className={`inline-flex items-center gap-1 ${tier.className}`}>
          {client.client_tier === 'vip' ||
          client.client_tier === 'vvip' ||
          tier.label.includes('VIP') ? (
            <Crown className="h-3 w-3" aria-hidden />
          ) : null}
          {tier.label}
        </span>
        <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] font-medium text-slate-600 dark:border-[#2D3F3A] dark:bg-[#1A2421] dark:text-slate-300">
          {`${totalTrips || 0} رحلات`}
        </span>
        <div className="ms-auto" onClick={(e) => e.stopPropagation()}>
          <ClientSalesStageControl
            clientId={client.id}
            value={client.sales_stage ?? ''}
            compact
            className="min-w-0"
            onUpdated={(stage) => onSalesStageUpdated(client.id, stage)}
          />
        </div>
      </div>

      {client.used_code?.trim() ? (
        <div className="w-full" onClick={(e) => e.stopPropagation()}>
          <ClientReferralBadge clientName={displayName} referralCodeUsed={client.used_code.trim()} />
        </div>
      ) : null}

      {activity || shownChips.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {activity ? (
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-black ${activityLevelBadgeClass(activity)}`}
            >
              ⚡ {activity}
            </span>
          ) : null}
          {shownChips.map((label) => (
            <span
              key={label}
              className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-700 dark:border-[#2D3F3A] dark:bg-[#1A2421] dark:text-slate-300"
            >
              {label}
            </span>
          ))}
          {moreChips > 0 ? (
            <span className="text-[10px] font-bold text-slate-400">+{moreChips}</span>
          ) : null}
        </div>
      ) : null}

      {/* Actions — always visible (touch screens have no hover) */}
      <footer
        className="mt-auto flex items-center gap-2 border-t border-slate-100 pt-3 dark:border-[#2D3F3A]"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => onOpenProfile(client)}
          className="flex flex-1 items-center justify-center rounded-xl border border-slate-200 bg-white py-2 text-xs font-bold text-slate-900 transition-all hover:bg-slate-900 hover:text-white dark:border-[#D4AF37]/50 dark:bg-transparent dark:text-[#D4AF37] dark:hover:bg-[#D4AF37]/10"
        >
          {manageProfileLabel}
        </button>
        {wa ? (
          <a
            href={wa}
            target="_blank"
            rel="noopener noreferrer"
            title="واتساب"
            aria-label={`واتساب ${displayName}`}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 text-emerald-700 transition hover:bg-emerald-600 hover:text-white dark:border-emerald-800/50 dark:bg-emerald-950/40 dark:text-emerald-300"
          >
            <MessageCircle className="h-4 w-4" aria-hidden />
          </a>
        ) : (
          <ClientPaymentWhatsAppButton
            clientId={client.id}
            clientName={client.name ?? '—'}
            phone={client.phone_wa}
            targetTrip={client.target_trip}
            salesStage={client.sales_stage}
            compact
            className="!h-9 !w-9 shrink-0 !rounded-full"
          />
        )}
        <button
          type="button"
          onClick={() => onEdit(client)}
          disabled={deletingId === client.id}
          title={editLabel}
          aria-label={`${editLabel} ${client.name ?? ''}`}
          className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 dark:hover:bg-[#1A2421] dark:hover:text-[#D4AF37]"
        >
          <Pencil className="h-4 w-4" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => onDelete(client)}
          disabled={deletingId === client.id}
          title={deleteLabel}
          aria-label={`${deleteLabel} ${client.name ?? ''}`}
          className="rounded-lg p-2 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 dark:hover:bg-rose-950/30 dark:hover:text-rose-400"
        >
          {deletingId === client.id ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Trash2 className="h-4 w-4" aria-hidden />
          )}
        </button>
      </footer>
    </article>
  )
}
