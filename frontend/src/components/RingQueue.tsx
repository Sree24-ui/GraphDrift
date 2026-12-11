import { AnimatePresence, m } from 'motion/react'
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { errorMessage, getRingDetail, getRings, patchAlert, patchRing } from '../api/client'
import type {
  AlertStatus,
  GetRingsParams,
  RingDetail,
  RingListItem,
  RingMember,
} from '../api/types'
import { useMotionTransition } from '../hooks/useMotionTransition'
import { useQueueShortcuts } from '../hooks/useQueueShortcuts'
import { useToast } from '../hooks/useToast'
import {
  actionButtonClass,
  canTransitionTo,
  getQuickActions,
  STATUS_LABELS,
} from '../utils/alertActions'
import { formatRelativeTime, isPeripheralStructural } from '../utils/format'
import AlertExplainability from './AlertExplainability'
import ConfidenceBadge from './ConfidenceBadge'
import ErrorBanner from './ErrorBanner'
import LoadingSpinner from './LoadingSpinner'
import MaterialIcon from './MaterialIcon'
import PeripheralStructuralBadge from './PeripheralStructuralBadge'
import ShortcutHint from './ShortcutHint'
import StatusBadge from './StatusBadge'
import TableSkeleton from './TableSkeleton'

function roleLabel(role: string): string {
  if (role === 'hub') return 'Suspected mule'
  if (role === 'fan-in') return 'Paid in'
  if (role === 'fan-out') return 'Got paid'
  if (role === 'peripheral') return 'Linked'
  return 'Member'
}

interface RingQueueProps {
  queryParams: GetRingsParams
  onTotalChange?: (total: number) => void
}

export default function RingQueue({ queryParams, onTotalChange }: RingQueueProps) {
  const [items, setItems] = useState<RingListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [busyRingId, setBusyRingId] = useState<string | null>(null)
  const toast = useToast()
  const tableRef = useRef<HTMLDivElement>(null)
  const rowTransition = useMotionTransition()

  const fetchRings = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await getRings(queryParams)
      setItems(response.items)
      onTotalChange?.(response.pagination.total)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load rings')
      setItems([])
      onTotalChange?.(0)
    } finally {
      setLoading(false)
    }
  }, [queryParams, onTotalChange])

  useEffect(() => {
    fetchRings()
  }, [fetchRings])

  const handleBulk = async (
    ringId: string,
    status: 'confirmed' | 'false_positive' | 'reviewing',
  ) => {
    setBusyRingId(ringId)
    try {
      const result = await patchRing(ringId, { status })
      setItems((prev) =>
        prev.map((item) =>
          item.ring_id === ringId
            ? {
                ...item,
                status: result.ring.status,
                open_alert_count: result.ring.open_alert_count,
                aggregate_risk_score: result.ring.aggregate_risk_score,
                last_updated_at: result.ring.last_updated_at,
                reviewed_by_username: result.ring.reviewed_by_username,
              }
            : item,
        ),
      )
      toast(
        `Ring marked ${STATUS_LABELS[status].toLowerCase()}: ${result.updated_alert_ids.length} alerts updated`,
      )
    } catch (err) {
      toast(errorMessage(err, 'Failed to update ring'), 'error')
    } finally {
      setBusyRingId(null)
    }
  }

  const handleShortcutAction = useCallback(
    (rowId: string, action: 'confirmed' | 'false_positive') => handleBulk(rowId, action),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items],
  )

  const { helpOpen, setHelpOpen } = useQueueShortcuts({
    containerRef: tableRef,
    onAction: handleShortcutAction,
  })

  if (loading) {
    return <TableSkeleton rows={8} columns={6} />
  }

  if (error) {
    return <ErrorBanner message={error} onRetry={fetchRings} />
  }

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
        <p className="text-lg font-medium text-on-surface">No rings here</p>
        <p className="mt-2 max-w-sm text-sm text-on-surface-variant">
          A ring appears when one account collects from several people and quickly
          pays several others. Try a wider filter above.
        </p>
      </div>
    )
  }

  return (
    <div>
      <ShortcutHint open={helpOpen} onOpenChange={setHelpOpen} />
      <div className="overflow-x-auto" ref={tableRef}>
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead>
            <tr className="data-table-head">
              <th className="px-6 py-3 font-medium">Suspected mule</th>
              <th className="px-6 py-3 font-medium">Ring size</th>
              <th className="px-6 py-3 font-medium">Risk</th>
              <th className="px-6 py-3 font-medium">Detected</th>
              <th className="px-6 py-3 font-medium">Status</th>
              <th className="hidden px-6 py-3 font-medium min-[1400px]:table-cell">Reviewed by</th>
              <th className="bg-surface md:sticky md:right-0 md:z-10 md:shadow-[-10px_0_12px_-10px_rgba(0,0,0,0.7)] px-6 py-3 text-right font-medium">Decision</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-primary/5">
            {items.map((ring) => {
              const isExpanded = expandedId === ring.ring_id
              const busy = busyRingId === ring.ring_id
              return (
                <Fragment key={ring.ring_id}>
                  <tr
                    tabIndex={-1}
                    data-queue-row
                    data-queue-id={ring.ring_id}
                    data-queue-unreviewed={
                      ring.status === 'new' || ring.status === 'reviewing'
                    }
                    onClick={() => setExpandedId(isExpanded ? null : ring.ring_id)}
                    onKeyDown={(e) => {
                      // Only when the row itself holds focus, so links and
                      // buttons inside keep their own Enter/Space.
                      if (
                        e.target === e.currentTarget &&
                        (e.key === 'Enter' || e.key === ' ')
                      ) {
                        e.preventDefault()
                        setExpandedId(isExpanded ? null : ring.ring_id)
                      }
                    }}
                    className={[
                      'data-table-row cursor-pointer',
                      isExpanded ? 'bg-primary/5' : '',
                    ].join(' ')}
                  >
                    <td className="px-6 py-3">
                      <div className="flex items-start gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            setExpandedId(isExpanded ? null : ring.ring_id)
                          }}
                          aria-expanded={isExpanded}
                          aria-controls={`ring-detail-${ring.ring_id}`}
                          aria-label={`${isExpanded ? 'Hide' : 'Show'} members of ring ${ring.hub_account_id ?? ring.ring_id}`}
                          className="mt-0.5 shrink-0 rounded text-on-surface-variant hover:text-primary"
                        >
                          <MaterialIcon
                            name={isExpanded ? 'expand_more' : 'chevron_right'}
                            size={16}
                          />
                        </button>
                        <div className="flex flex-col">
                        <span className="font-medium text-primary">
                          {ring.hub_account_id ?? 'Unknown'}
                        </span>
                        <span className="font-mono text-[10px] text-on-surface-variant">
                          {ring.ring_id}
                        </span>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-3 text-on-surface-variant">
                      <span className="block whitespace-nowrap text-on-surface">
                        {ring.member_count} accounts
                      </span>
                      <span className="block whitespace-nowrap text-xs">
                        {ring.alert_count} alerts
                      </span>
                    </td>
                    <td className="px-6 py-3">
                      <div className="flex items-center gap-2">
                        <ConfidenceBadge confidence={ring.confidence} />
                        <span className="tabular-nums text-on-surface">
                          {ring.aggregate_risk_score.toFixed(2)}
                        </span>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-6 py-3 text-on-surface-variant">
                      {formatRelativeTime(ring.first_detected_at)}
                    </td>
                    <td className="px-6 py-3">
                      <StatusBadge status={ring.status} />
                    </td>
                    <td className="hidden px-6 py-3 text-xs text-on-surface-variant min-[1400px]:table-cell">
                      {ring.reviewed_by_username ?? '—'}
                    </td>
                    <td
                      className="bg-surface md:sticky md:right-0 md:z-10 md:shadow-[-10px_0_12px_-10px_rgba(0,0,0,0.7)] px-6 py-3"
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => e.stopPropagation()}
                    >
                      <div className="flex flex-col items-stretch justify-end gap-1.5 lg:flex-row">
                        {canTransitionTo(ring.status, 'confirmed') && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleBulk(ring.ring_id, 'confirmed')}
                            className={actionButtonClass('danger')}
                          >
                            Confirm fraud
                          </button>
                        )}
                        {canTransitionTo(ring.status, 'false_positive') && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleBulk(ring.ring_id, 'false_positive')}
                            className={actionButtonClass('neutral')}
                          >
                            False alarm
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  <AnimatePresence initial={false}>
                    {isExpanded && (
                      <tr
                        className="border-b border-primary/5"
                        id={`ring-detail-${ring.ring_id}`}
                      >
                        <td colSpan={7} className="p-0">
                          <m.div
                            initial={{ height: 0 }}
                            animate={{ height: 'auto' }}
                            exit={{ height: 0 }}
                            transition={rowTransition}
                            className="overflow-hidden"
                          >
                            <RingExpanded
                              ringId={ring.ring_id}
                              onMemberStatusChange={fetchRings}
                            />
                          </m.div>
                        </td>
                      </tr>
                    )}
                  </AnimatePresence>
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function RingExpanded({
  ringId,
  onMemberStatusChange,
}: {
  ringId: string
  onMemberStatusChange: () => void
}) {
  const toast = useToast()
  const [detail, setDetail] = useState<RingDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)

  const load = useCallback(() => {
    let cancelled = false
    getRingDetail(ringId)
      .then((data) => {
        if (!cancelled) {
          setDetail(data)
          setError(null)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load ring')
        }
      })
    return () => {
      cancelled = true
    }
  }, [ringId])

  useEffect(() => load(), [load])

  const handleMember = async (member: RingMember, status: AlertStatus) => {
    if (member.alert_id == null || member.status == null) return
    if (!canTransitionTo(member.status, status)) return
    setBusyId(member.alert_id)
    try {
      await patchAlert(member.alert_id, { status })
      onMemberStatusChange()
      const fresh = await getRingDetail(ringId)
      setDetail(fresh)
      toast(`${member.account_id} marked ${STATUS_LABELS[status].toLowerCase()}`)
    } catch (err) {
      toast(errorMessage(err, 'Failed to update member'), 'error')
    } finally {
      setBusyId(null)
    }
  }

  if (error) {
    return (
      <div className="px-4 py-3">
        <ErrorBanner message={error} onRetry={load} />
      </div>
    )
  }

  if (!detail) {
    return (
      <LoadingSpinner size="sm" label="Loading ring members…" className="py-6" />
    )
  }

  const explanation = detail.explanation

  return (
    <div className="space-y-4 border-t border-primary/10 bg-surface/40 px-6 py-5">
      {explanation.hub_alert_id != null ? (
        <AlertExplainability
          alertId={explanation.hub_alert_id}
          className="lg:grid lg:grid-cols-2 lg:gap-8 lg:space-y-0"
        />
      ) : (
        <p className="max-w-prose text-xs text-on-surface">
          {explanation.reason ?? 'No explanation was stored for this ring.'}
        </p>
      )}

      <div className="overflow-x-auto rounded-lg border border-primary/10">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="text-on-surface-variant">
              <th className="px-3 py-2 font-medium">Account</th>
              <th className="px-3 py-2 font-medium">Role</th>
              <th className="px-3 py-2 font-medium">Risk</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 text-right font-medium">Decision</th>
            </tr>
          </thead>
          <tbody>
            {detail.members.map((member) => {
              const actions = member.status ? getQuickActions(member.status) : []
              return (
                <tr key={member.account_id} className="border-t border-primary/5">
                  <td className="px-3 py-2">
                    <Link
                      to={`/accounts/${encodeURIComponent(member.account_id)}`}
                      className="text-primary hover:underline"
                    >
                      {member.account_id}
                    </Link>
                  </td>
                  <td className="px-3 py-2">
                    <span className="text-on-surface">{roleLabel(member.role)}</span>
                    {member.pattern_type &&
                      isPeripheralStructural(member.pattern_type) && (
                        <PeripheralStructuralBadge className="ml-2" />
                      )}
                  </td>
                  <td className="px-3 py-2">
                    {member.confidence ? (
                      <ConfidenceBadge confidence={member.confidence} />
                    ) : (
                      <span className="text-on-surface-variant">no alert</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {member.status ? (
                      <StatusBadge status={member.status} />
                    ) : (
                      <span className="text-on-surface-variant">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="flex flex-wrap justify-end gap-1">
                      {actions.map((action) => (
                        <button
                          key={action.target}
                          type="button"
                          disabled={busyId === member.alert_id}
                          onClick={() => handleMember(member, action.target)}
                          className={actionButtonClass(action.variant)}
                        >
                          {action.label}
                        </button>
                      ))}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
