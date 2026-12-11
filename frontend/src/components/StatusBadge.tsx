import type { AlertStatus } from '../api/types'
import { STATUS_LABELS } from '../utils/alertActions'

interface StatusBadgeProps {
  status: AlertStatus
  className?: string
}

const styles: Record<AlertStatus, string> = {
  new: 'border-primary/40 bg-primary/10 text-primary',
  reviewing: 'border-tertiary/40 bg-tertiary/10 text-tertiary',
  confirmed: 'border-error/40 bg-error/10 text-error',
  false_positive: 'border-outline/40 bg-surface-bright/50 text-on-surface-variant',
  auto_closed:
    'border-outline-variant/50 bg-surface-bright/30 text-on-surface-variant italic',
}

const titles: Partial<Record<AlertStatus, string>> = {
  auto_closed:
    'Nobody reviewed it in time. It was not cleared as harmless.',
  false_positive: 'A reviewer decided this is not fraud',
}

export default function StatusBadge({ status, className = '' }: StatusBadgeProps) {
  return (
    <span
      title={titles[status]}
      className={[
        'inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold',
        styles[status],
        className,
      ].join(' ')}
    >
      {STATUS_LABELS[status]}
    </span>
  )
}
