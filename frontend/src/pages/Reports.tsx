import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

import { exportReportsCsv, getReportsSummary } from '../api/client'
import type { AlertStatus, ReportPeriod, ReportSummary } from '../api/types'
import ErrorBanner from '../components/ErrorBanner'
import LoadingSpinner from '../components/LoadingSpinner'
import { STATUS_LABELS } from '../utils/alertActions'
import { formatDateTime } from '../utils/format'

const PERIODS: { value: ReportPeriod; label: string }[] = [
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
]

const STATUS_CHART_COLORS: Record<string, string> = {
  new: '#7dd3fc',
  reviewing: '#c8a0f0',
  confirmed: '#ff6b6b',
  false_positive: '#4a6070',
  auto_closed: '#88b4cc',
}

const CONFIDENCE_COLORS: Record<string, string> = {
  high: '#ff6b6b',
  medium: '#c8a0f0',
  low: '#7dd3fc',
}

function formatDuration(seconds: number | null): string {
  if (seconds == null) {
    return '—'
  }
  if (seconds < 60) {
    return `${Math.round(seconds)}s`
  }
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) {
    return `${minutes}m`
  }
  const hours = Math.floor(minutes / 60)
  const rem = minutes % 60
  return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`
}

function MetricCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="kpi-card">
      <p className="text-sm text-on-surface-variant">{label}</p>
      <p className="mt-1 text-3xl font-semibold tabular-nums text-on-surface">{value}</p>
      {hint && <p className="mt-1 text-xs text-on-surface-variant">{hint}</p>}
    </div>
  )
}

const AXIS = { stroke: '#a0b4c4', fontSize: 11, tickLine: false } as const
const COUNT_AXIS = {
  ...AXIS,
  allowDecimals: false,
  width: 44,
  tickFormatter: (value: number) => value.toLocaleString(),
} as const
const TOOLTIP = {
  contentStyle: {
    backgroundColor: '#0f1524',
    border: '1px solid #2a3a48',
    borderRadius: 6,
    fontSize: 12,
  },
  itemStyle: { color: '#e0e8f0' },
  cursor: { fill: 'rgba(125,211,252,0.06)' },
  formatter: (value: unknown) => [Number(value).toLocaleString(), 'Alerts'] as [string, string],
} as const

function periodChipClass(active: boolean): string {
  return ['filter-chip', active ? 'filter-chip-active' : 'filter-chip-inactive'].join(
    ' ',
  )
}

export default function Reports() {
  const [period, setPeriod] = useState<ReportPeriod>('24h')
  const [summary, setSummary] = useState<ReportSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)

  const fetchSummary = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await getReportsSummary(period)
      setSummary(data)
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load report summary',
      )
      setSummary(null)
    } finally {
      setLoading(false)
    }
  }, [period])

  useEffect(() => {
    fetchSummary()
  }, [fetchSummary])

  const statusChartData = useMemo(() => {
    if (!summary) {
      return []
    }
    return (Object.keys(STATUS_LABELS) as AlertStatus[]).map((key) => ({
      key,
      label: STATUS_LABELS[key],
      count: summary.by_status[key],
      fill: STATUS_CHART_COLORS[key],
    }))
  }, [summary])

  const confidenceChartData = useMemo(() => {
    if (!summary) {
      return []
    }
    const { by_confidence } = summary
    return (['high', 'medium', 'low'] as const).map((key) => ({
      key,
      label: key.charAt(0).toUpperCase() + key.slice(1),
      count: by_confidence[key],
      fill: CONFIDENCE_COLORS[key],
    }))
  }, [summary])

  const volumeChartData = useMemo(() => {
    if (!summary) {
      return []
    }
    return summary.daily_counts.map((row) => ({
      date: row.date,
      label: new Date(`${row.date}T12:00:00`).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
      }),
      count: row.count,
    }))
  }, [summary])

  const confirmed = summary?.by_status.confirmed ?? 0
  const falseAlarms = summary?.by_status.false_positive ?? 0
  const judged = confirmed + falseAlarms

  const handleExport = async () => {
    setExporting(true)
    try {
      const blob = await exportReportsCsv(period)
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `fraudgraph-alerts-${period}.csv`
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(url)
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to export report CSV',
      )
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">Reports</h1>
          <p className="page-subtitle">
            {summary
              ? `${formatDateTime(summary.period_start)} to ${formatDateTime(summary.period_end)}`
              : 'How many alerts were raised, and how they turned out.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {PERIODS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setPeriod(opt.value)}
              className={periodChipClass(period === opt.value)}
            >
              {opt.label}
            </button>
          ))}
          <button
            type="button"
            onClick={handleExport}
            disabled={exporting || loading || summary?.total_alerts === 0}
            className="ml-2 rounded-lg border border-primary/20 bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {exporting ? 'Downloading…' : 'Download CSV'}
          </button>
        </div>
      </header>

      {error && (
        <ErrorBanner message={error} onRetry={fetchSummary} />
      )}

      {loading ? (
        <LoadingSpinner label="Loading reports…" className="py-16" />
      ) : !summary || summary.total_alerts === 0 ? (
        <div className="glass-panel flex flex-col items-center justify-center rounded-2xl px-6 py-16 text-center">
          <p className="text-lg font-medium text-on-surface">No alerts in this period</p>
          <p className="mt-2 max-w-md text-sm text-on-surface-variant">
            Try a longer period.
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <MetricCard label="Alerts raised" value={summary.total_alerts.toLocaleString()} />
            <MetricCard label="Confirmed fraud" value={confirmed.toLocaleString()} />
            <MetricCard label="False alarms" value={falseAlarms.toLocaleString()} />
            <MetricCard
              label="Average time to review"
              value={formatDuration(summary.average_time_to_review_seconds)}
              hint={
                summary.average_time_to_review_seconds == null ? 'Nothing reviewed yet' : undefined
              }
            />
          </div>

          <section className="glass-panel rounded-xl px-5 py-4">
            <h2 className="text-sm font-medium text-on-surface">How often was an alert right?</h2>
            {judged === 0 ? (
              <p className="mt-1 text-sm text-on-surface-variant">
                No one has decided on an alert yet. Confirm or dismiss a few in the Alert Queue to
                find out.
              </p>
            ) : (
              <p className="mt-1 text-sm text-on-surface-variant">
                <span className="mr-2 text-2xl font-semibold tabular-nums text-on-surface">
                  {((confirmed / judged) * 100).toFixed(0)}%
                </span>
                {confirmed.toLocaleString()} of {judged.toLocaleString()} reviewed alerts were real
                fraud.
                {judged < summary.min_reviewed_sample &&
                  ` Too few to rely on yet: wait for ${summary.min_reviewed_sample}.`}
              </p>
            )}
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="glass-panel rounded-xl p-4">
              <h2 className="text-sm font-medium text-on-surface">Where alerts stand</h2>
              <div className="mt-4 h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={statusChartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke="#2a3a48" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" {...AXIS} />
                    <YAxis {...COUNT_AXIS} />
                    <Tooltip {...TOOLTIP} />
                    <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={72} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="glass-panel rounded-xl p-4">
              <h2 className="text-sm font-medium text-on-surface">Alerts by risk</h2>
              <div className="mt-4 h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={confidenceChartData}
                    margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid stroke="#2a3a48" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" {...AXIS} />
                    <YAxis {...COUNT_AXIS} />
                    <Tooltip {...TOOLTIP} />
                    <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={72} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          {/* Counts are per day, so a 24-hour period has nothing to plot. */}
          {volumeChartData.length > 2 && (
          <section className="glass-panel rounded-xl p-4">
            <h2 className="text-sm font-medium text-on-surface">Alerts per day</h2>
            <div className="mt-4 h-56">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={volumeChartData}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="volumeFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#7dd3fc" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#7dd3fc" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="#2a3a48" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" {...AXIS} interval="preserveStartEnd" />
                  <YAxis {...COUNT_AXIS} />
                  <Tooltip
                    {...TOOLTIP}
                    labelFormatter={(_, payload) =>
                      payload?.[0]?.payload?.date ?? ''
                    }
                  />
                  <Area
                    type="monotone"
                    dataKey="count"
                    stroke="#7dd3fc"
                    fill="url(#volumeFill)"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </section>
          )}
        </>
      )}
    </div>
  )
}
