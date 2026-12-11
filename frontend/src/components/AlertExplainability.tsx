import { useCallback, useEffect, useMemo, useState } from 'react'

import { getAlertDetail } from '../api/client'
import type { AlertDetail } from '../api/types'
import ErrorBanner from './ErrorBanner'
import MaterialIcon from './MaterialIcon'
import RingReplay from './RingReplay'

interface Layer1Factor {
  feature: string
  contribution_pct: number
}

interface Layer2Detail {
  reason: string
}

interface PeripheralDetail {
  linked_hub_account_id: string
  tx_count: number
}

const FACTOR_LABELS: Record<string, string> = {
  in_degree: 'People paying in',
  out_degree: 'People paid out to',
  in_count: 'Payments in',
  out_count: 'Payments out',
  amount_entropy: 'Mix of amounts',
  counterparty_diversity: 'Number of different people',
  fan_ratio: 'In and out balance',
  burstiness: 'Payments bunched together',
}

interface BurstDetail {
  role: 'hub' | 'sender' | 'receiver'
  hub_account_id: string
  started_at: string
  ended_at: string
  amount_in: number
  amount_out: number
  senders: string[]
  receivers: string[]
  /** Stored on the hub's alert only. */
  payments?: { at: string; incoming: boolean; account_id: string; amount: number }[]
}

interface AlertExplainabilityProps {
  alertId: number | null
  emptyMessage?: string
  className?: string
}

export default function AlertExplainability({
  alertId,
  emptyMessage = 'Pick an alert to see why it was flagged.',
  className = '',
}: AlertExplainabilityProps) {
  const [detail, setDetail] = useState<AlertDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [replayFor, setReplayFor] = useState<number | null>(null)

  const loadDetail = useCallback(() => {
    if (alertId === null) {
      return () => {}
    }

    let cancelled = false
    setLoading(true)
    setError(null)

    getAlertDetail(alertId)
      .then((data) => {
        if (!cancelled) {
          setDetail(data)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : 'Failed to load alert detail',
          )
          setDetail(null)
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [alertId])

  useEffect(() => {
    if (alertId === null) {
      setDetail(null)
      setError(null)
      return
    }
    return loadDetail()
  }, [alertId, loadDetail])

  const burst = (detail?.feature_breakdown?.burst_detail ?? null) as BurstDetail | null
  const ring = useMemo(
    () =>
      burst?.payments && {
        hubs: [burst.hub_account_id],
        payments: burst.payments.map((p) => ({
          at: Date.parse(p.at),
          sender: p.incoming ? p.account_id : burst.hub_account_id,
          receiver: p.incoming ? burst.hub_account_id : p.account_id,
          amount: p.amount,
        })),
        flagged: [burst.hub_account_id, ...burst.senders, ...burst.receivers],
      },
    [burst],
  )

  if (alertId === null) {
    return <p className={`text-xs text-on-surface-variant ${className}`}>{emptyMessage}</p>
  }

  if (loading) {
    return <p className={`text-xs text-on-surface-variant ${className}`}>Loading…</p>
  }

  if (error) {
    return (
      <ErrorBanner
        message={error}
        onRetry={loadDetail}
        className={className}
      />
    )
  }

  if (!detail?.feature_breakdown) {
    return (
      <p className={`text-xs text-on-surface-variant ${className}`}>No explanation was stored for this alert.</p>
    )
  }

  const breakdown = detail.feature_breakdown
  const primaryReason =
    typeof breakdown.primary_reason === 'string' ? breakdown.primary_reason : null
  // Anything that rounds to 0% explains nothing.
  const factors = (
    Array.isArray(breakdown.layer1_breakdown) ? (breakdown.layer1_breakdown as Layer1Factor[]) : []
  ).filter((factor) => factor.contribution_pct >= 0.5)
  const layer2 =
    breakdown.layer2_detail && typeof breakdown.layer2_detail === 'object'
      ? (breakdown.layer2_detail as Layer2Detail)
      : null
  const peripheral =
    breakdown.peripheral_detail && typeof breakdown.peripheral_detail === 'object'
      ? (breakdown.peripheral_detail as PeripheralDetail)
      : null
  const isStructural =
    breakdown.detection_method === 'peripheral_structural' || peripheral !== null

  return (
    <div className={`space-y-4 text-xs text-on-surface-variant ${className}`}>
      <div className="space-y-3">
        {isStructural && (
          <p className="rounded-lg border border-tertiary/30 bg-tertiary/10 px-2 py-1.5 text-tertiary">
            Weak evidence: flagged for dealing directly with a flagged account, not for
            its own payments.
          </p>
        )}

        {primaryReason && (
          <p className="max-w-prose leading-relaxed text-on-surface">{primaryReason}</p>
        )}

        {ring &&
          (replayFor === alertId ? (
            <RingReplay key={alertId} {...ring} />
          ) : (
            <button
              type="button"
              onClick={() => setReplayFor(alertId)}
              className="flex items-center gap-1.5 rounded-lg border border-primary/30 bg-primary/10 px-3 py-1.5 font-medium text-primary hover:bg-primary/20"
            >
              <MaterialIcon name="view_in_ar" size={16} />
              Replay in 3D
            </button>
          ))}

        {layer2 && !burst && layer2.reason !== primaryReason && <p className="max-w-prose">{layer2.reason}</p>}

        {peripheral && (
          <p>
            {peripheral.tx_count} payments with {peripheral.linked_hub_account_id}
          </p>
        )}
      </div>

      {factors.length > 0 && (
        <div className="space-y-2">
          <p className="font-medium text-on-surface">What is unusual here</p>
          {factors.map((factor) => (
            <div key={factor.feature} className="space-y-1">
              <div className="flex justify-between">
                <span>{FACTOR_LABELS[factor.feature] ?? factor.feature.replace(/_/g, ' ')}</span>
                <span className="tabular-nums">{Math.round(factor.contribution_pct)}%</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-surface-bright">
                <div
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${Math.min(100, factor.contribution_pct)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
