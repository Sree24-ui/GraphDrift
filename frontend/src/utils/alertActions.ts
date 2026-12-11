import type { AlertStatus } from '../api/types'

export const STATUS_LABELS: Record<AlertStatus, string> = {
  new: 'New',
  reviewing: 'Reviewing',
  confirmed: 'Confirmed',
  false_positive: 'False alarm',
  auto_closed: 'Auto-closed',
}

export const STATUS_OPTIONS: { value: AlertStatus | 'all'; label: string }[] = [
  ...(Object.keys(STATUS_LABELS) as AlertStatus[]).map((value) => ({
    value,
    label: STATUS_LABELS[value],
  })),
  { value: 'all', label: 'All' },
]

const ALLOWED_TRANSITIONS: Record<AlertStatus, AlertStatus[]> = {
  new: ['reviewing', 'confirmed', 'false_positive'],
  reviewing: ['confirmed', 'false_positive'],
  confirmed: [],
  false_positive: [],
  auto_closed: [],
}

export function canTransitionTo(
  current: AlertStatus,
  target: AlertStatus,
): boolean {
  return ALLOWED_TRANSITIONS[current].includes(target)
}

export interface QuickAction {
  label: string
  target: AlertStatus
  variant: 'primary' | 'danger' | 'neutral'
}

export function getQuickActions(status: AlertStatus): QuickAction[] {
  const actions: QuickAction[] = []

  if (canTransitionTo(status, 'reviewing')) {
    actions.push({
      label: 'Review',
      target: 'reviewing',
      variant: 'primary',
    })
  }
  if (canTransitionTo(status, 'confirmed')) {
    actions.push({
      label: 'Confirm fraud',
      target: 'confirmed',
      variant: 'danger',
    })
  }
  if (canTransitionTo(status, 'false_positive')) {
    actions.push({
      label: 'False alarm',
      target: 'false_positive',
      variant: 'neutral',
    })
  }

  return actions
}

export function actionButtonClass(variant: QuickAction['variant']): string {
  const base =
    'whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40'
  switch (variant) {
    case 'primary':
      return `${base} border-primary/20 bg-primary/10 text-primary hover:bg-primary/20`
    case 'danger':
      return `${base} border-error/40 bg-error/10 text-error hover:bg-error/20`
    default:
      return `${base} border-primary/10 text-on-surface hover:border-primary/30 hover:text-primary`
  }
}

export type DatePreset = '1h' | '24h' | '7d' | 'all'

export function datePresetToIso(preset: DatePreset): string | undefined {
  if (preset === 'all') {
    return undefined
  }

  const offsets: Record<Exclude<DatePreset, 'all'>, number> = {
    '1h': 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
  }

  return new Date(Date.now() - offsets[preset]).toISOString()
}
