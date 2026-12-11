import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

import {
  getAccountDetail,
  getAccountScoreHistory,
  getAlerts,
} from '../api/client'
import type {
  AccountDetail,
  Alert,
  ScoreHistoryPoint,
  TransactionItem,
} from '../api/types'
import AlertExplainability from '../components/AlertExplainability'
import ConfidenceBadge from '../components/ConfidenceBadge'
import ErrorBanner from '../components/ErrorBanner'
import LoadingSpinner from '../components/LoadingSpinner'
import StatusBadge from '../components/StatusBadge'
import {
  formatCurrency,
  formatDateTime,
  formatPatternType,
  formatRelativeTime,
  isPeripheralStructural,
} from '../utils/format'
import MaterialIcon from '../components/MaterialIcon'
import { GDI_MAX } from '../knobs'
import PeripheralStructuralBadge from '../components/PeripheralStructuralBadge'

const TX_PAGE_SIZE = 15

type TxSortKey = 'timestamp' | 'amount'
type TxSortDir = 'asc' | 'desc'

function ScoreTrendChart({ points }: { points: ScoreHistoryPoint[] }) {
  const chartData = useMemo(
    () =>
      points.map((point) => ({
        time: new Date(point.recorded_at).getTime(),
        label: formatDateTime(point.recorded_at),
        score: point.score,
      })),
    [points],
  )

  const spanMs = chartData.length > 0 ? chartData[chartData.length - 1].time - chartData[0].time : 0

  if (chartData.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-on-surface-variant">
        No score yet. One is added each time payments are checked.
      </p>
    )
  }

  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#2a3a48" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="time"
            type="number"
            domain={['dataMin', 'dataMax']}
            tickFormatter={(value) =>
              new Date(value).toLocaleTimeString(undefined, {
                hour: '2-digit',
                minute: '2-digit',
                // A few minutes of history would otherwise repeat one label.
                second: spanMs < 600_000 ? '2-digit' : undefined,
              })
            }
            stroke="#a0b4c4"
            fontSize={10}
            tickLine={false}
          />
          <YAxis
            domain={[0, GDI_MAX]}
            tickCount={GDI_MAX + 1}
            stroke="#a0b4c4"
            fontSize={10}
            tickLine={false}
            width={28}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: '#0f1524',
              border: '1px solid #2a3a48',
              borderRadius: 6,
              fontSize: 12,
            }}
            labelFormatter={(_, payload) =>
              payload?.[0]?.payload?.label ?? ''
            }
            formatter={(value) => [
              typeof value === 'number' ? value.toFixed(2) : value,
              'Risk score',
            ]}
          />
          <Line
            type="monotone"
            dataKey="score"
            stroke="#7dd3fc"
            strokeWidth={2}
            dot={chartData.length <= 24}
            activeDot={{ r: 4, fill: '#7dd3fc' }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

interface AlertHistoryItemProps {
  alert: Alert
  expanded: boolean
  onToggle: () => void
}

function AlertHistoryItem({ alert, expanded, onToggle }: AlertHistoryItemProps) {
  return (
    <div className="glass-panel rounded-xl">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-primary/5"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-on-surface">
              Alert #{alert.id}
            </span>
            <StatusBadge status={alert.status} />
            <ConfidenceBadge confidence={alert.confidence} />
            {isPeripheralStructural(alert.pattern_type) && (
              <PeripheralStructuralBadge />
            )}
            {alert.is_escalated && (
              <span className="rounded-full border border-tertiary/40 bg-tertiary/10 px-2 py-0.5 text-[11px] font-semibold text-tertiary">
                Risk rose
              </span>
            )}
          </div>
          <p className="mt-1 truncate text-xs text-on-surface-variant">
            {formatPatternType(alert.pattern_type)} · risk{' '}
            {alert.risk_score.toFixed(2)} · {formatRelativeTime(alert.detected_at)}
          </p>
        </div>
        <MaterialIcon
          name={expanded ? 'expand_less' : 'expand_more'}
          className="text-on-surface-variant"
        />
      </button>
      {expanded && (
        <div className="border-t border-primary/10 px-4 py-4">
          <AlertExplainability alertId={alert.id} className="md:grid md:grid-cols-2 md:gap-8 md:space-y-0" />
        </div>
      )}
    </div>
  )
}

export default function AccountDetail() {
  const { accountId: rawAccountId } = useParams<{ accountId: string }>()
  const accountId = rawAccountId ? decodeURIComponent(rawAccountId) : ''

  const [account, setAccount] = useState<AccountDetail | null>(null)
  const [scoreHistory, setScoreHistory] = useState<ScoreHistoryPoint[]>([])
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [txPage, setTxPage] = useState(1)
  const [txSortKey, setTxSortKey] = useState<TxSortKey>('timestamp')
  const [txSortDir, setTxSortDir] = useState<TxSortDir>('desc')
  // undefined: nobody has chosen yet, so the worst open alert starts open.
  const [chosenAlertId, setChosenAlertId] = useState<number | null | undefined>(undefined)

  const fetchAccountPage = useCallback(async () => {
    if (!accountId) {
      return
    }

    setLoading(true)
    setError(null)

    try {
      const [detail, history, alertResponse] =
        await Promise.all([
          getAccountDetail(accountId, { page: txPage, page_size: TX_PAGE_SIZE }),
          getAccountScoreHistory(accountId),
          getAlerts({
            account_id: accountId,
            page_size: 100,
            sort_by: 'detected_at',
            sort_dir: 'desc',
          }),
        ])

      setAccount(detail)
      setScoreHistory(history.points)
      setAlerts(alertResponse.items)
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load account detail',
      )
      setAccount(null)
    } finally {
      setLoading(false)
    }
  }, [accountId, txPage])

  useEffect(() => {
    fetchAccountPage()
  }, [fetchAccountPage])

  const sortedTransactions = useMemo(() => {
    if (!account) {
      return []
    }

    const rows = [...account.transactions]
    rows.sort((a: TransactionItem, b: TransactionItem) => {
      let cmp = 0
      if (txSortKey === 'timestamp') {
        cmp =
          new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
      } else {
        cmp = a.amount - b.amount
      }
      return txSortDir === 'asc' ? cmp : -cmp
    })
    return rows
  }, [account, txSortKey, txSortDir])

  const toggleTxSort = (key: TxSortKey) => {
    if (txSortKey === key) {
      setTxSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setTxSortKey(key)
      setTxSortDir('desc')
    }
  }

  const sortIndicator = (key: TxSortKey) => {
    if (txSortKey !== key) {
      return ''
    }
    return txSortDir === 'desc' ? ' ↓' : ' ↑'
  }

  if (!accountId) {
    return (
      <p className="text-sm text-on-surface-variant">No account ID provided in the URL.</p>
    )
  }

  if (loading && !account) {
    return <LoadingSpinner label="Loading account…" className="py-16" />
  }

  if (error || !account) {
    return (
      <div className="max-w-lg">
        <ErrorBanner
          message={error ?? 'Account not found'}
          onRetry={fetchAccountPage}
        />
      </div>
    )
  }

  const { pagination } = account
  const openAlertPeers = new Set(account.connected_accounts_with_open_alerts)
  // Risk comes from the open alerts: account.confidence ranks every active
  // account, so it calls ordinary ones "medium" too.
  const openAlerts = alerts.filter((a) => a.status === 'new' || a.status === 'reviewing')
  const worstAlert = openAlerts.reduce<Alert | null>(
    (worst, a) => (worst && worst.risk_score >= a.risk_score ? worst : a),
    null,
  )
  const openAlertId = chosenAlertId === undefined ? worstAlert?.id : chosenAlertId

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <Link
            to="/alerts"
            className="mb-1 inline-flex items-center gap-1 text-sm text-on-surface-variant transition-colors hover:text-primary"
          >
            <MaterialIcon name="arrow_back" size={16} />
            Alert Queue
          </Link>
          <h1 className="page-title truncate">{account.account_id}</h1>
        </div>
        <Link
          to={`/?focus=${encodeURIComponent(account.account_id)}`}
          className="rounded-lg border border-primary/20 bg-primary/10 px-4 py-2 text-sm font-medium text-primary transition-colors hover:bg-primary/20"
        >
          Show on the live graph
        </Link>
      </header>

      <dl className="glass-panel grid grid-cols-2 gap-4 rounded-xl px-5 py-4 text-lg font-semibold text-on-surface md:grid-cols-4">
        <div>
          <dt className="mb-1 text-xs font-normal text-on-surface-variant">Risk</dt>
          <dd>
            {worstAlert ? (
              <ConfidenceBadge confidence={worstAlert.confidence} className="!text-sm" />
            ) : (
              'No open alert'
            )}
          </dd>
        </div>
        <div>
          <dt className="mb-1 text-xs font-normal text-on-surface-variant">Open alerts</dt>
          <dd className="tabular-nums">{openAlerts.length}</dd>
        </div>
        <div>
          <dt className="mb-1 text-xs font-normal text-on-surface-variant">Payments</dt>
          <dd className="tabular-nums">{pagination.total.toLocaleString()}</dd>
        </div>
        <div>
          <dt className="mb-1 text-xs font-normal text-on-surface-variant">Last payment</dt>
          <dd>{formatRelativeTime(account.last_active_at)}</dd>
        </div>
      </dl>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        <div className="flex min-w-0 flex-col gap-5 lg:col-span-8">
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-on-surface">Alerts on this account</h2>
        {alerts.length === 0 ? (
          <p className="glass-panel rounded-xl px-4 py-6 text-center text-sm text-on-surface-variant">
            This account has never been flagged.
          </p>
        ) : (
          <div className="space-y-2">
            {alerts.map((alert) => (
              <AlertHistoryItem
                key={alert.id}
                alert={alert}
                expanded={openAlertId === alert.id}
                onToggle={() =>
                  setChosenAlertId(openAlertId === alert.id ? null : alert.id)
                }
              />
            ))}
          </div>
        )}
      </section>

      <section className="glass-panel rounded-xl p-5">
        <h2 className="text-base font-semibold text-on-surface">How unusual this account looks</h2>
        <p className="mb-3 text-xs text-on-surface-variant">
          Compared with every other active account, from 0 to {GDI_MAX}
        </p>
        {/* No threshold line: there is no fixed score at which an account is flagged. */}
        <ScoreTrendChart points={scoreHistory} />
      </section>

      <section className="glass-panel rounded-xl">
        <div className="border-b border-primary/10 px-4 py-3">
          <h2 className="text-base font-semibold text-on-surface">Payments</h2>
        </div>

        {sortedTransactions.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-on-surface-variant">
            No payments yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="data-table-head">
                  <th className="px-4 py-2 font-medium">Direction</th>
                  <th className="px-4 py-2 font-medium">Other account</th>
                  <th className="px-4 py-2 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleTxSort('amount')}
                      className="hover:text-on-surface"
                    >
                      Amount{sortIndicator('amount')}
                    </button>
                  </th>
                  <th className="px-4 py-2 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleTxSort('timestamp')}
                      className="hover:text-on-surface"
                    >
                      Time{sortIndicator('timestamp')}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedTransactions.map((tx) => (
                  <tr
                    key={tx.id}
                    className="border-b border-primary/5 text-on-surface"
                  >
                    <td className="px-4 py-2 capitalize text-on-surface-variant">
                      {tx.direction}
                    </td>
                    <td className="px-4 py-2">
                      <Link
                        to={`/accounts/${encodeURIComponent(tx.counterparty_id)}`}
                        className="text-primary hover:underline"
                      >
                        {tx.counterparty_id}
                      </Link>
                    </td>
                    <td className="px-4 py-2 tabular-nums">
                      {formatCurrency(tx.amount)}
                    </td>
                    <td className="px-4 py-2 text-on-surface-variant">
                      {formatDateTime(tx.timestamp)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {pagination.total_pages > 1 && (
          <div className="flex items-center justify-between border-t border-primary/10 px-4 py-3 text-xs text-on-surface-variant">
            <span>
              Page {pagination.page} of {pagination.total_pages}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={txPage <= 1}
                onClick={() => setTxPage((p) => Math.max(1, p - 1))}
                className="rounded border border-primary/10 px-3 py-1 hover:bg-primary/5 disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={txPage >= pagination.total_pages}
                onClick={() =>
                  setTxPage((p) => Math.min(pagination.total_pages, p + 1))
                }
                className="rounded border border-primary/10 px-3 py-1 hover:bg-primary/5 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>
        </div>

        <aside aria-label="Connected accounts" className="lg:col-span-4">
          <section className="glass-panel rounded-xl">
            <div className="border-b border-primary/10 px-4 py-3">
              <h2 className="text-base font-semibold text-on-surface">Connected accounts</h2>
              <p className="text-xs text-on-surface-variant">Paid or were paid recently</p>
            </div>
            {account.connected_accounts.length === 0 ? (
              <p className="px-4 py-4 text-sm text-on-surface-variant">
                No payments in the last few minutes.
              </p>
            ) : (
              <ul className="max-h-[36rem] divide-y divide-primary/5 overflow-y-auto">
                {account.connected_accounts.map((peerId) => (
                  <li key={peerId}>
                    <Link
                      to={`/accounts/${encodeURIComponent(peerId)}`}
                      className="flex items-center justify-between gap-2 px-4 py-2.5 text-sm text-on-surface transition-colors hover:bg-primary/5 hover:text-primary"
                    >
                      <span className="truncate">{peerId}</span>
                      {openAlertPeers.has(peerId) && (
                        <span className="shrink-0 rounded-full border border-error/30 bg-error/10 px-2 py-0.5 text-[11px] font-semibold text-error">
                          Flagged
                        </span>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  )
}
