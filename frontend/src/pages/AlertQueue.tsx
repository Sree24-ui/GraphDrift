import { AnimatePresence, m } from 'motion/react'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { errorMessage, getAlertDetail, getAlerts, patchAlert } from '../api/client'
import type {
  Alert,
  AlertDetail,
  AlertStatus,
  ConfidenceLevel,
  GetAlertsParams,
} from '../api/types'
import AlertExplainability from '../components/AlertExplainability'
import ConfidenceBadge from '../components/ConfidenceBadge'
import ErrorBanner from '../components/ErrorBanner'
import LoadingSpinner from '../components/LoadingSpinner'
import MaterialIcon from '../components/MaterialIcon'
import PeripheralStructuralBadge from '../components/PeripheralStructuralBadge'
import RingQueue from '../components/RingQueue'
import ShortcutHint from '../components/ShortcutHint'
import StatusBadge from '../components/StatusBadge'
import TableSkeleton from '../components/TableSkeleton'
import { useMotionTransition } from '../hooks/useMotionTransition'
import { useQueueShortcuts } from '../hooks/useQueueShortcuts'
import { useToast } from '../hooks/useToast'
import {
  actionButtonClass,
  canTransitionTo,
  datePresetToIso,
  getQuickActions,
  STATUS_LABELS,
  STATUS_OPTIONS,
  type DatePreset,
} from '../utils/alertActions'
import { formatPatternType, formatRelativeTime, isPeripheralStructural } from '../utils/format'
import {
  DEFAULT_STATUS_FILTER,
  loadDefaultConfidenceFilter,
  loadDefaultStatusFilter,
} from '../utils/settingsPreferences'

const CONFIDENCE_OPTIONS: { value: ConfidenceLevel | 'all'; label: string }[] = [
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
  { value: 'all', label: 'All' },
]

const DATE_OPTIONS: { value: DatePreset; label: string }[] = [
  { value: '1h', label: 'Last hour' },
  { value: '24h', label: 'Last 24 hours' },
  { value: '7d', label: 'Last 7 days' },
  { value: 'all', label: 'Any time' },
]

const PAGE_SIZE = 25

function filterChipClass(active: boolean): string {
  return ['filter-chip', active ? 'filter-chip-active' : 'filter-chip-inactive'].join(
    ' ',
  )
}

interface AlertRowDetailProps {
  alert: Alert
  onStatusChange: (
    alertId: number,
    newStatus: AlertStatus,
    notes?: string,
  ) => Promise<void>
  onNotesSaved: (alertId: number, notes: string) => void
  busy: boolean
}

function AlertRowDetail({
  alert,
  onStatusChange,
  onNotesSaved,
  busy,
}: AlertRowDetailProps) {
  const [detail, setDetail] = useState<AlertDetail | null>(null)
  const [notes, setNotes] = useState('')
  const [notesDirty, setNotesDirty] = useState(false)
  const [savingNotes, setSavingNotes] = useState(false)
  const [notesError, setNotesError] = useState<string | null>(null)
  const toast = useToast()

  const [detailError, setDetailError] = useState<string | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const loadDetail = useCallback(() => {
    let cancelled = false
    setDetailLoading(true)
    setDetailError(null)
    getAlertDetail(alert.id)
      .then((data) => {
        if (!cancelled) {
          setDetail(data)
          setNotes(data.analyst_notes ?? '')
          setNotesDirty(false)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setDetail(null)
          setDetailError(
            err instanceof Error ? err.message : 'Failed to load alert detail',
          )
        }
      })
      .finally(() => {
        if (!cancelled) {
          setDetailLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [alert.id])

  useEffect(() => {
    return loadDetail()
  }, [loadDetail])

  const quickActions = getQuickActions(alert.status)

  const handleSaveNotes = async () => {
    setSavingNotes(true)
    setNotesError(null)
    try {
      const updated = await patchAlert(alert.id, {
        status: alert.status,
        analyst_notes: notes,
      })
      setDetail(updated)
      setNotesDirty(false)
      onNotesSaved(alert.id, notes)
      toast('Notes saved')
    } catch (err) {
      const message = errorMessage(err, 'Failed to save notes')
      setNotesError(message)
      toast(message, 'error')
    } finally {
      setSavingNotes(false)
    }
  }

  return (
    <div className="space-y-4 border-t border-primary/10 bg-surface/40 px-4 py-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <AlertExplainability
            alertId={alert.id}
            emptyMessage="Loading explanation..."
          />
          {detailError && (
            <ErrorBanner
              message={detailError}
              onRetry={loadDetail}
              className="mt-2"
            />
          )}
          {detailLoading && !detail && (
            <LoadingSpinner size="sm" label="Loading alert detail…" className="py-4" />
          )}
        </div>

        <div className="space-y-3">
          {detail?.escalation_history && detail.escalation_history.length > 0 && (
            <div className="rounded border border-amber-soft/30 bg-amber-soft/5 px-3 py-2 text-xs text-amber-soft">
              <p className="font-medium">How the risk rose</p>
              <ul className="mt-1 space-y-1 text-[11px] text-amber-soft/80">
                {detail.escalation_history.map((entry, index) => (
                  <li key={`${entry.escalated_at}-${index}`}>
                    {formatRelativeTime(entry.escalated_at)} · score{' '}
                    {entry.previous_risk_score?.toFixed(2) ?? '?'} →{' '}
                    {entry.new_risk_score.toFixed(2)} · confidence{' '}
                    {entry.previous_confidence ?? '?'} → {entry.new_confidence}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div>
            <label
              htmlFor={`notes-${alert.id}`}
              className="mb-1 block text-xs font-medium text-on-surface"
            >
              Your notes
            </label>
            <textarea
              id={`notes-${alert.id}`}
              value={notes}
              onChange={(e) => {
                setNotes(e.target.value)
                setNotesDirty(true)
              }}
              rows={3}
              placeholder="What did you find?"
              className="w-full resize-y rounded border border-primary/10 bg-surface px-3 py-2 text-xs text-on-surface placeholder:text-on-surface-variant focus:border-primary/40 focus:outline-none"
            />
            {notesError && (
              <p className="mt-1 text-[11px] text-red-300">{notesError}</p>
            )}
            <button
              type="button"
              onClick={handleSaveNotes}
              disabled={!notesDirty || savingNotes}
              className={`mt-2 ${actionButtonClass('primary')}`}
            >
              {savingNotes ? 'Saving...' : 'Save notes'}
            </button>
          </div>

          {quickActions.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {quickActions.map((action) => (
                <button
                  key={action.target}
                  type="button"
                  disabled={busy}
                  onClick={() => onStatusChange(alert.id, action.target, notes)}
                  className={actionButtonClass(action.variant)}
                >
                  {action.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default function AlertQueue() {
  const [statusFilter, setStatusFilter] = useState<Set<AlertStatus | 'all'>>(
    () => loadDefaultStatusFilter(),
  )
  const [confidenceFilter, setConfidenceFilter] = useState<
    ConfidenceLevel | 'all'
  >(() => loadDefaultConfidenceFilter())
  const [datePreset, setDatePreset] = useState<DatePreset>('all')
  const [sortBy, setSortBy] = useState<'detected_at' | 'risk_score'>(
    'detected_at',
  )
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [page, setPage] = useState(1)

  const [items, setItems] = useState<Alert[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [expandedId, setExpandedId] = useState<number | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set())
  const [actionBusyIds, setActionBusyIds] = useState<Set<number>>(new Set())
  const [bulkBusy, setBulkBusy] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [viewMode, setViewMode] = useState<'account' | 'ring'>('ring')
  const [ringTotal, setRingTotal] = useState<number | null>(null)
  const toast = useToast()
  const tableRef = useRef<HTMLDivElement>(null)
  const rowTransition = useMotionTransition()

  const queryParams = useMemo((): GetAlertsParams => {
    const params: GetAlertsParams = {
      page,
      page_size: PAGE_SIZE,
      sort_by: sortBy,
      sort_dir: sortDir,
    }

    const hasAll = statusFilter.has('all')
    if (!hasAll && statusFilter.size > 0) {
      params.statuses = [...statusFilter] as AlertStatus[]
    }

    if (confidenceFilter !== 'all') {
      params.confidence = confidenceFilter
    }

    const detectedAfter = datePresetToIso(datePreset)
    if (detectedAfter) {
      params.detected_after = detectedAfter
    }

    return params
  }, [statusFilter, confidenceFilter, datePreset, page, sortBy, sortDir])

  const fetchAlerts = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await getAlerts(queryParams)
      setItems(response.items)
      setTotal(response.pagination.total)
      setSelectedIds(new Set())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load alerts')
      setItems([])
      setTotal(0)
    } finally {
      setLoading(false)
    }
  }, [queryParams])

  useEffect(() => {
    fetchAlerts()
  }, [fetchAlerts])

  const toggleStatus = (value: AlertStatus | 'all') => {
    setPage(1)
    setExpandedId(null)

    if (value === 'all') {
      setStatusFilter(new Set(['all']))
      return
    }

    setStatusFilter((prev) => {
      const next = new Set(prev)
      next.delete('all')

      if (next.has(value)) {
        next.delete(value)
      } else {
        next.add(value)
      }

      if (next.size === 0) {
        return new Set(DEFAULT_STATUS_FILTER)
      }

      return next
    })
  }

  const clearFilters = () => {
    setStatusFilter(loadDefaultStatusFilter())
    setConfidenceFilter(loadDefaultConfidenceFilter())
    setDatePreset('all')
    setSortBy('detected_at')
    setSortDir('desc')
    setPage(1)
    setExpandedId(null)
  }

  const toggleSort = (column: 'detected_at' | 'risk_score') => {
    setPage(1)
    if (sortBy === column) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))
    } else {
      setSortBy(column)
      setSortDir('desc')
    }
  }

  const updateAlertInList = (alertId: number, patch: Partial<Alert>) => {
    setItems((prev) =>
      prev.map((item) => (item.id === alertId ? { ...item, ...patch } : item)),
    )
  }

  const handleStatusChange = async (
    alertId: number,
    newStatus: AlertStatus,
    notes?: string,
  ) => {
    const current = items.find((a) => a.id === alertId)
    if (!current) {
      return
    }
    if (!canTransitionTo(current.status, newStatus)) {
      toast(`This alert is already ${STATUS_LABELS[current.status].toLowerCase()}`, 'error')
      return
    }

    const previousStatus = current.status
    setActionBusyIds((prev) => new Set(prev).add(alertId))
    updateAlertInList(alertId, { status: newStatus })

    try {
      const updated = await patchAlert(alertId, {
        status: newStatus,
        ...(notes !== undefined ? { analyst_notes: notes } : {}),
      })
      updateAlertInList(alertId, {
        status: updated.status,
        updated_at: updated.updated_at,
        reviewed_by_username: updated.reviewed_by_username,
      })

      toast(
        `${current.account.account_id} marked ${STATUS_LABELS[updated.status].toLowerCase()}`,
      )

      if (
        !statusFilter.has('all') &&
        !statusFilter.has(newStatus)
      ) {
        setItems((prev) => prev.filter((a) => a.id !== alertId))
        setTotal((t) => Math.max(0, t - 1))
        if (expandedId === alertId) {
          setExpandedId(null)
        }
      }
    } catch (err) {
      updateAlertInList(alertId, { status: previousStatus })
      toast(errorMessage(err, 'Failed to update alert status'), 'error')
    } finally {
      setActionBusyIds((prev) => {
        const next = new Set(prev)
        next.delete(alertId)
        return next
      })
    }
  }

  const handleBulkFalsePositive = async () => {
    const eligible = items.filter(
      (a) => selectedIds.has(a.id) && canTransitionTo(a.status, 'false_positive'),
    )
    if (eligible.length === 0) {
      return
    }

    setBulkBusy(true)

    const previousStatuses = new Map(
      eligible.map((a) => [a.id, a.status] as const),
    )

    for (const alert of eligible) {
      updateAlertInList(alert.id, { status: 'false_positive' })
    }

    const results = await Promise.allSettled(
      eligible.map((a) =>
        patchAlert(a.id, { status: 'false_positive' }),
      ),
    )

    const failedIds: number[] = []
    results.forEach((result, index) => {
      const alert = eligible[index]
      if (result.status === 'rejected') {
        failedIds.push(alert.id)
        updateAlertInList(alert.id, {
          status: previousStatuses.get(alert.id)!,
        })
      }
    })

    if (failedIds.length > 0) {
      toast(
        `Could not update ${failedIds.length}. They were left as they were.`,
        'error',
      )
    }

    const succeededIds = eligible
      .filter((a) => !failedIds.includes(a.id))
      .map((a) => a.id)

    if (
      succeededIds.length > 0 &&
      !statusFilter.has('all') &&
      !statusFilter.has('false_positive')
    ) {
      setItems((prev) => prev.filter((a) => !succeededIds.includes(a.id)))
      setTotal((t) => Math.max(0, t - succeededIds.length))
    }

    const succeeded = eligible.length - failedIds.length
    if (succeeded > 0) {
      toast(`${succeeded} marked false alarm`)
    }

    setSelectedIds(new Set())
    setBulkBusy(false)
  }

  const selectableOnPage = items.filter((a) =>
    canTransitionTo(a.status, 'false_positive'),
  )
  const allOnPageSelected =
    selectableOnPage.length > 0 &&
    selectableOnPage.every((a) => selectedIds.has(a.id))

  const toggleSelectAll = () => {
    if (allOnPageSelected) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(selectableOnPage.map((a) => a.id)))
    }
  }

  const toggleSelect = (alertId: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(alertId)) {
        next.delete(alertId)
      } else {
        next.add(alertId)
      }
      return next
    })
  }

  const sortIndicator = (column: 'detected_at' | 'risk_score') => {
    if (sortBy !== column) {
      return ''
    }
    return sortDir === 'desc' ? ' ↓' : ' ↑'
  }

  const handleShortcutAction = useCallback(
    (rowId: string, action: AlertStatus) =>
      handleStatusChange(Number(rowId), action),
    // handleStatusChange is redefined every render; the ref-based hook only
    // needs the latest one at key-press time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, statusFilter, expandedId],
  )

  const { helpOpen, setHelpOpen } = useQueueShortcuts({
    containerRef: tableRef,
    onAction: handleShortcutAction,
    enabled: viewMode === 'account',
  })

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return items
    return items.filter((a) =>
      a.account.account_id.toLowerCase().includes(q),
    )
  }, [items, searchQuery])

  // Both views page through the same way; only the count differs.
  const shownTotal = viewMode === 'ring' ? ringTotal : loading ? null : total
  const totalPages = Math.ceil((shownTotal ?? 0) / PAGE_SIZE)

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">Alert Queue</h1>
          <p className="page-subtitle">
            {shownTotal === null
              ? 'Loading…'
              : `${shownTotal.toLocaleString()} ${viewMode === 'ring' ? 'suspected ring' : 'alert'}${shownTotal === 1 ? '' : 's'}. Confirm the fraud, dismiss the false alarms.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex rounded-lg border border-primary/15 bg-surface/40 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setViewMode('account')
                setPage(1)
              }}
              className={[
                'rounded-md px-3 py-1.5 font-medium',
                viewMode === 'account'
                  ? 'bg-primary/15 text-primary'
                  : 'text-on-surface-variant hover:text-on-surface',
              ].join(' ')}
            >
              By account
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode('ring')
                setPage(1)
              }}
              className={[
                'rounded-md px-3 py-1.5 font-medium',
                viewMode === 'ring'
                  ? 'bg-primary/15 text-primary'
                  : 'text-on-surface-variant hover:text-on-surface',
              ].join(' ')}
            >
              By ring
            </button>
          </div>
          {viewMode === 'account' && (
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Find an account on this page"
              aria-label="Find an account on this page"
              className="w-60 rounded-lg border border-primary/15 bg-surface/50 px-3 py-1.5 text-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary/40"
            />
          )}

          {selectedIds.size > 0 && (
            <button
              type="button"
              onClick={handleBulkFalsePositive}
              disabled={bulkBusy}
              className="shrink-0 rounded-lg border border-primary/20 bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/20 disabled:opacity-40"
            >
              {bulkBusy
                ? 'Updating…'
                : `Mark ${selectedIds.size} false alarm`}
            </button>
          )}
        </div>
      </header>

      <div className="glass-panel flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-on-surface-variant">
            Status
          </span>
          {STATUS_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => toggleStatus(opt.value)}
              className={filterChipClass(statusFilter.has(opt.value))}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-on-surface-variant">
            Risk
          </span>
          {CONFIDENCE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => {
                setConfidenceFilter(opt.value)
                setPage(1)
              }}
              className={filterChipClass(confidenceFilter === opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-on-surface-variant">
            When
          </span>
          {DATE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => {
                setDatePreset(opt.value)
                setPage(1)
              }}
              className={filterChipClass(datePreset === opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={clearFilters}
          className="text-xs text-on-surface-variant underline underline-offset-2 hover:text-on-surface"
        >
          Reset filters
        </button>
      </div>

      {error && (
        <ErrorBanner message={error} onRetry={fetchAlerts} />
      )}

      <div className="glass-panel min-h-[320px] overflow-hidden rounded-xl">
        {viewMode === 'ring' ? (
          <RingQueue queryParams={queryParams} onTotalChange={setRingTotal} />
        ) : loading ? (
          <TableSkeleton rows={8} columns={7} />
        ) : visibleItems.length === 0 && !error ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <p className="text-lg font-medium text-on-surface">Nothing here</p>
            <p className="mt-2 max-w-sm text-sm text-on-surface-variant">
              {searchQuery
                ? 'No account on this page matches your search.'
                : 'No alerts match these filters. Try a wider one.'}
            </p>
          </div>
        ) : (
          <>
          <ShortcutHint open={helpOpen} onOpenChange={setHelpOpen} />
          <div className="overflow-x-auto" ref={tableRef}>
            <table className="w-full min-w-[860px] text-left text-sm">
              <thead>
                <tr className="data-table-head">
                  <th className="w-10 px-4 py-3">
                    <input
                      type="checkbox"
                      checked={allOnPageSelected}
                      onChange={toggleSelectAll}
                      aria-label="Select all on page"
                      className="rounded border-primary/20 bg-surface"
                    />
                  </th>
                  <th className="px-3 py-3 font-medium">Account</th>
                  <th className="px-3 py-3 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('risk_score')}
                      className="hover:text-on-surface"
                    >
                      Risk{sortIndicator('risk_score')}
                    </button>
                  </th>
                  <th className="px-3 py-3 font-medium">What happened</th>
                  <th className="px-3 py-3 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('detected_at')}
                      className="hover:text-on-surface"
                    >
                      Detected{sortIndicator('detected_at')}
                    </button>
                  </th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="hidden px-3 py-3 font-medium min-[1400px]:table-cell">Reviewed by</th>
                  <th className="bg-surface md:sticky md:right-0 md:z-10 md:shadow-[-10px_0_12px_-10px_rgba(0,0,0,0.7)] px-3 py-3 text-right font-medium">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-primary/5">
                {visibleItems.map((alert) => {
                  const isExpanded = expandedId === alert.id
                  const quickActions = getQuickActions(alert.status)
                  const isBusy = actionBusyIds.has(alert.id)
                  const canSelect = canTransitionTo(
                    alert.status,
                    'false_positive',
                  )

                  return (
                    <Fragment key={alert.id}>
                      <tr
                        tabIndex={-1}
                        data-queue-row
                        data-queue-id={alert.id}
                        data-queue-unreviewed={
                          alert.status === 'new' || alert.status === 'reviewing'
                        }
                        onClick={() =>
                          setExpandedId(isExpanded ? null : alert.id)
                        }
                        onKeyDown={(e) => {
                          // Only when the row itself holds focus: a link or
                          // button inside must keep its own Enter/Space.
                          if (
                            e.target === e.currentTarget &&
                            (e.key === 'Enter' || e.key === ' ')
                          ) {
                            e.preventDefault()
                            setExpandedId(isExpanded ? null : alert.id)
                          }
                        }}
                        className={[
                          'data-table-row cursor-pointer',
                          isExpanded ? 'bg-primary/5' : '',
                        ].join(' ')}
                      >
                        <td
                          className="px-4 py-3"
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={selectedIds.has(alert.id)}
                            disabled={!canSelect}
                            onChange={() => toggleSelect(alert.id)}
                            aria-label={`Select alert ${alert.id}`}
                            className="rounded border-primary/20 bg-surface disabled:opacity-30"
                          />
                        </td>

                        <td className="px-3 py-3">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                setExpandedId(isExpanded ? null : alert.id)
                              }}
                              aria-expanded={isExpanded}
                              aria-controls={`alert-detail-${alert.id}`}
                              aria-label={`${isExpanded ? 'Hide' : 'Show'} details for alert on ${alert.account.account_id}`}
                              className="shrink-0 rounded text-on-surface-variant hover:text-primary"
                            >
                              <MaterialIcon
                                name={isExpanded ? 'expand_more' : 'chevron_right'}
                                size={16}
                              />
                            </button>
                            <Link
                              to={`/accounts/${encodeURIComponent(alert.account.account_id)}`}
                              onClick={(e) => e.stopPropagation()}
                              className="truncate font-medium text-primary hover:underline"
                            >
                              {alert.account.account_id}
                            </Link>
                            {alert.is_escalated && (
                              <span className="shrink-0 rounded-full border border-tertiary/40 bg-tertiary/10 px-2 py-0.5 text-[11px] font-semibold text-tertiary">
                                Risk rose
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-3 py-3 text-on-surface">
                          <div className="flex items-center gap-2">
                            <ConfidenceBadge confidence={alert.confidence} />
                            <span className="tabular-nums">{alert.risk_score.toFixed(2)}</span>
                            {isPeripheralStructural(alert.pattern_type) && (
                              <PeripheralStructuralBadge />
                            )}
                          </div>
                        </td>

                        <td className="whitespace-nowrap px-3 py-3 text-on-surface-variant">
                          {formatPatternType(alert.pattern_type)}
                        </td>

                        <td className="whitespace-nowrap px-3 py-3 text-on-surface-variant">
                          {formatRelativeTime(alert.detected_at)}
                        </td>

                        <td className="px-3 py-3">
                          <StatusBadge status={alert.status} />
                        </td>

                        <td className="hidden px-3 py-3 text-xs text-on-surface-variant min-[1400px]:table-cell">
                          {alert.reviewed_by_username ?? '—'}
                        </td>

                        <td
                          className="bg-surface md:sticky md:right-0 md:z-10 md:shadow-[-10px_0_12px_-10px_rgba(0,0,0,0.7)] px-3 py-3"
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                        >
                          <div className="flex flex-col items-stretch justify-end gap-1.5 lg:flex-row">
                            {quickActions.map((action) => (
                              <button
                                key={action.target}
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  handleStatusChange(alert.id, action.target)
                                }
                                className={actionButtonClass(action.variant)}
                              >
                                {action.label}
                              </button>
                            ))}
                          </div>
                        </td>
                      </tr>

                      <AnimatePresence initial={false}>
                        {isExpanded && (
                          <tr
                            className="border-b border-primary/5"
                            id={`alert-detail-${alert.id}`}
                          >
                            <td colSpan={8} className="p-0">
                              <m.div
                                initial={{ height: 0 }}
                                animate={{ height: 'auto' }}
                                exit={{ height: 0 }}
                                transition={rowTransition}
                                className="overflow-hidden"
                              >
                                <AlertRowDetail
                                  alert={alert}
                                  onStatusChange={handleStatusChange}
                                  onNotesSaved={() => {}}
                                  busy={isBusy}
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
          </>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-primary/10 bg-surface/20 px-6 py-4 text-xs text-on-surface-variant">
            <span>
              Showing {(page - 1) * PAGE_SIZE + 1} to{' '}
              {Math.min(page * PAGE_SIZE, shownTotal ?? 0)} of{' '}
              {shownTotal?.toLocaleString()}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-primary/10 text-on-surface-variant transition-all hover:border-primary/30 hover:text-primary disabled:opacity-40"
                aria-label="Previous page"
              >
                <MaterialIcon name="chevron_left" size={16} />
              </button>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-primary/10 text-on-surface-variant transition-all hover:border-primary/30 hover:text-primary disabled:opacity-40"
                aria-label="Next page"
              >
                <MaterialIcon name="chevron_right" size={16} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
