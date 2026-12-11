import { useCallback, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'

import type { GraphSnapshot, MetricsUpdate } from '../api/types'
import { useLiveFeed } from '../hooks/useLiveFeed'
import AlertFeedPanel from '../components/AlertFeedPanel'
import AnimatedNumber from '../components/AnimatedNumber'
import ErrorBanner from '../components/ErrorBanner'
import GraphView from '../components/GraphView'
import MaterialIcon from '../components/MaterialIcon'
import TimelineScrubber, {
  type TimelineMode,
} from '../components/TimelineScrubber'

interface MetricCardProps {
  label: string
  /** null renders the placeholder: an unknown count must not read as zero. */
  value: number | null
  icon: string
  accent: string
  trend?: string
}

function MetricCard({ label, value, icon, accent, trend }: MetricCardProps) {
  return (
    <div className="kpi-card">
      <div className="flex items-start justify-between">
        <h2 className="text-sm font-medium text-on-surface-variant">{label}</h2>
        <MaterialIcon name={icon} className={accent} size={20} />
      </div>
      <div className="mt-1 flex items-baseline gap-2">
        <AnimatedNumber
          value={value}
          className="text-3xl font-semibold tabular-nums tracking-tight text-on-surface"
        />
        {trend && <span className="text-xs font-medium text-on-surface-variant">{trend}</span>}
      </div>
    </div>
  )
}

function fallbackMetricsFromGraph(graph: GraphSnapshot | null) {
  return {
    active_node_count: graph?.nodes.length ?? 0,
    live_edge_count: graph?.edges.length ?? 0,
    peak_fused_score: graph
      ? Math.max(
          0,
          ...graph.nodes
            .map((n) => n.fused_score ?? 0)
            .filter((s) => s > 0),
        )
      : 0,
    active_alert_count: 0,
  }
}

export default function LiveMonitor() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const focusAccountId = searchParams.get('focus')
  const { transactions, alerts, metrics, connectionStatus } = useLiveFeed()
  const [graphLoaded, setGraphLoaded] = useState(false)
  const [initialGraph, setInitialGraph] = useState<GraphSnapshot | null>(null)

  const [timelineMode, setTimelineMode] = useState<TimelineMode>('live')
  const [replaySnapshot, setReplaySnapshot] = useState<GraphSnapshot | null>(
    null,
  )
  const [replayLoading, setReplayLoading] = useState(false)
  const [pulsingNodeIds, setPulsingNodeIds] = useState<Set<string>>(new Set())
  const pulseClearTimerRef = useRef<number | null>(null)

  const displayMetrics: MetricsUpdate = useMemo(() => {
    if (timelineMode === 'replay' && replaySnapshot) {
      return {
        active_node_count: replaySnapshot.nodes.length,
        live_edge_count: replaySnapshot.edges.length,
        peak_fused_score: Math.max(
          0,
          ...replaySnapshot.nodes
            .map((n) => n.fused_score ?? 0)
            .filter((s) => s > 0),
        ),
        active_alert_count: replaySnapshot.nodes.filter(
          (n) => n.confidence !== null,
        ).length,
      }
    }

    if (metrics) {
      return metrics
    }
    return fallbackMetricsFromGraph(initialGraph)
  }, [timelineMode, replaySnapshot, metrics, initialGraph])

  const newAlertCount = useMemo(
    () => alerts.filter((a) => a.data.action === 'CREATE').length,
    [alerts],
  )

  const handleNodeClick = useCallback(
    (accountId: string) => {
      navigate(`/accounts/${encodeURIComponent(accountId)}`)
    },
    [navigate],
  )

  const handleInitialLoad = useCallback((snapshot: GraphSnapshot) => {
    setInitialGraph(snapshot)
    setGraphLoaded(true)
  }, [])

  const handleReplaySnapshot = useCallback(
    (
      snapshot: GraphSnapshot | null,
      meta: { endMs: number; newlyFlagged: string[] },
    ) => {
      if (snapshot === null) {
        setReplayLoading(false)
        return
      }

      setReplaySnapshot(snapshot)
      setReplayLoading(false)

      if (meta.newlyFlagged.length > 0) {
        setPulsingNodeIds(new Set(meta.newlyFlagged))
        if (pulseClearTimerRef.current !== null) {
          window.clearTimeout(pulseClearTimerRef.current)
        }
        pulseClearTimerRef.current = window.setTimeout(() => {
          setPulsingNodeIds(new Set())
        }, 1200)
      }
    },
    [],
  )

  const handleTimelineModeChange = useCallback((mode: TimelineMode) => {
    setTimelineMode(mode)
    if (mode === 'live') {
      setReplaySnapshot(null)
      setReplayLoading(false)
      setPulsingNodeIds(new Set())
    } else {
      setReplayLoading(true)
    }
  }, [])

  const status =
    timelineMode === 'replay'
      ? { label: 'Replay', tone: 'border-tertiary/40 bg-tertiary/10 text-tertiary' }
      : connectionStatus === 'connected'
        ? { label: 'Live', tone: 'status-live' }
        : connectionStatus === 'connecting'
          ? { label: 'Connecting…', tone: 'border-tertiary/40 bg-tertiary/10 text-tertiary' }
          : { label: 'Disconnected', tone: 'border-error/40 bg-error/10 text-error' }

  return (
    <div className="flex flex-col gap-4 xl:h-[calc(100vh-4rem)]">
      <header className="flex shrink-0 items-start justify-between gap-4">
        <div>
          <h1 className="page-title">Live Monitor</h1>
          <p className="page-subtitle">UPI payments as they happen, and the accounts that look like mules.</p>
        </div>
        <span
          className={`flex shrink-0 items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold ${status.tone}`}
        >
          {status.tone === 'status-live' && <span className="live-dot" aria-hidden />}
          {status.label}
        </span>
      </header>

      <div className="grid shrink-0 grid-cols-1 gap-4 sm:grid-cols-3">
        <MetricCard
          label="Active accounts"
          value={displayMetrics.active_node_count}
          icon="group"
          accent="text-primary"
        />
        <MetricCard
          label="Payment connections"
          value={displayMetrics.live_edge_count}
          icon="sync_alt"
          accent="text-tertiary"
        />
        <MetricCard
          label={timelineMode === 'replay' ? 'Flagged accounts' : 'Open alerts'}
          value={
            // The graph fallback cannot know the open-alert count, so show it as
            // unknown until the first metrics message instead of a false 0.
            metrics || timelineMode === 'replay'
              ? displayMetrics.active_alert_count
              : null
          }
          icon="warning"
          accent="text-error"
          trend={timelineMode === 'live' && newAlertCount > 0 ? `${newAlertCount} new` : undefined}
        />
      </div>

      {timelineMode === 'live' && connectionStatus === 'disconnected' && (
        <ErrorBanner message="Lost the live connection, so this may be out of date. Reconnecting…" />
      )}

      <div className="relative grid min-w-0 shrink-0 grid-cols-1 gap-5 xl:min-h-0 xl:flex-1 xl:shrink xl:grid-cols-[minmax(0,1fr)_minmax(280px,320px)]">
        {!graphLoaded && timelineMode === 'live' && (
          <div className="absolute inset-0 z-20 flex items-center justify-center rounded-2xl glass-panel-elevated xl:right-[calc(320px+1.25rem)]">
            <div className="text-center">
              <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-2 border-primary/20 border-t-primary" />
              <p className="text-sm text-on-surface-variant">
                Loading payments…
              </p>
            </div>
          </div>
        )}

        <div className="flex min-w-0 flex-col gap-3 xl:min-h-0">
          <div className="glass-panel-elevated flex flex-1 flex-col overflow-hidden rounded-2xl xl:min-h-0">
            <h2 className="border-b border-primary/10 bg-surface/40 px-4 py-3 text-base font-semibold text-on-surface">
              Payment network
            </h2>
            <div className="relative min-h-[360px] flex-1 xl:min-h-0">
              <GraphView
                mode={timelineMode}
                staticSnapshot={
                  timelineMode === 'replay' ? replaySnapshot : null
                }
                pulsingNodeIds={pulsingNodeIds}
                replayLoading={replayLoading}
                transactions={transactions}
                alerts={alerts}
                focusNodeId={focusAccountId}
                onNodeClick={handleNodeClick}
                onInitialLoad={handleInitialLoad}
              />
            </div>
          </div>
          <TimelineScrubber
            mode={timelineMode}
            onModeChange={handleTimelineModeChange}
            onSnapshotChange={handleReplaySnapshot}
            onLoadingChange={setReplayLoading}
          />
        </div>

        <div className="h-[480px] min-w-0 xl:h-auto xl:min-h-0">
          <AlertFeedPanel alerts={alerts} />
        </div>
      </div>
    </div>
  )
}
