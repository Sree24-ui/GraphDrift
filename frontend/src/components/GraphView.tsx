import { useReducedMotion } from 'motion/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ForceGraph2D, {
  type ForceGraphMethods,
} from 'react-force-graph-2d'

import { getAlerts, getGraphCurrent } from '../api/client'
import type {
  Alert,
  ConfidenceLevel,
  GetAlertsParams,
  GraphSnapshot,
  LiveAlertMessage,
  LiveTransactionMessage,
} from '../api/types'
import { formatCurrency } from '../utils/format'
import { isReplayFlagged } from '../utils/replayFlagged'

const RESYNC_INTERVAL_MS = 60_000
const PRIMARY = '#7dd3fc'
const TERTIARY = '#c8a0f0'
const ERROR = '#ff6b6b'
const PULSE_DURATION_MS = 900
const NODE_FADE_IN_MS = 600
const FIT_PADDING_PX = 44
const FIT_MAX_ZOOM = 3
const GRAVITY = 0.08
const ALERTS_PER_PAGE = 100

const LEGEND = [
  { label: 'High risk', color: ERROR },
  { label: 'Medium or low risk', color: TERTIARY },
  { label: 'Not flagged', color: PRIMARY },
]

/** Pulls every node to the middle: separate rings have no link between them, so
    without this their mutual repulsion drifts them out of view. */
function gravity() {
  let nodes: GraphNodeObject[] = []
  const force = (alpha: number) => {
    for (const node of nodes as (GraphNodeObject & { vx: number; vy: number })[]) {
      node.vx -= (node.x ?? 0) * GRAVITY * alpha
      node.vy -= (node.y ?? 0) * GRAVITY * alpha
    }
  }
  force.initialize = (all: GraphNodeObject[]) => {
    nodes = all
  }
  return force
}

export interface GraphNodeObject {
  id: string
  fused_score: number | null
  confidence: ConfidenceLevel | null
  alertConfidence?: ConfidenceLevel
  x?: number
  y?: number
}

export interface GraphLinkObject {
  source: string
  target: string
  weight: number
  total_amount: number
}

export type GraphViewMode = 'live' | 'replay'

interface GraphViewProps {
  mode?: GraphViewMode
  staticSnapshot?: GraphSnapshot | null
  pulsingNodeIds?: Set<string>
  replayLoading?: boolean
  transactions: LiveTransactionMessage[]
  alerts: LiveAlertMessage[]
  onNodeClick: (accountId: string) => void
  onInitialLoad?: (snapshot: GraphSnapshot) => void
  focusNodeId?: string | null
}

function ensureNode(
  nodesMap: Map<string, GraphNodeObject>,
  accountId: string,
): GraphNodeObject {
  let node = nodesMap.get(accountId)
  if (!node) {
    node = {
      id: accountId,
      fused_score: null,
      confidence: null,
    }
    nodesMap.set(accountId, node)
  }
  return node
}

function linkKey(source: string, target: string): string {
  return `${source}|${target}`
}

function mergeSnapshot(
  snapshot: GraphSnapshot,
  nodesMap: Map<string, GraphNodeObject>,
  linksMap: Map<string, GraphLinkObject>,
) {
  for (const node of snapshot.nodes) {
    const existing = ensureNode(nodesMap, node.account_id)
    if (node.fused_score !== null) {
      existing.fused_score = node.fused_score
    }
    if (node.confidence !== null) {
      existing.confidence = node.confidence
    }
  }

  for (const edge of snapshot.edges) {
    const key = linkKey(edge.sender, edge.receiver)
    const existing = linksMap.get(key)
    if (existing) {
      existing.weight = edge.weight
      existing.total_amount = edge.total_amount
    } else {
      linksMap.set(key, {
        source: edge.sender,
        target: edge.receiver,
        weight: edge.weight,
        total_amount: edge.total_amount,
      })
    }
  }
}

function snapshotToGraphData(snapshot: GraphSnapshot): {
  nodes: GraphNodeObject[]
  links: GraphLinkObject[]
} {
  const nodes: GraphNodeObject[] = snapshot.nodes.map((node) => ({
    id: node.account_id,
    fused_score: node.fused_score,
    confidence: node.confidence,
    alertConfidence: isReplayFlagged(node) ? node.confidence ?? 'low' : undefined,
  }))

  const links: GraphLinkObject[] = snapshot.edges.map((edge) => ({
    source: edge.sender,
    target: edge.receiver,
    weight: edge.weight,
    total_amount: edge.total_amount,
  }))

  return { nodes, links }
}

/** Every open alert, newest first. */
// ponytail: one request per 100 open alerts; needs its own endpoint past a few thousand.
async function getOpenAlerts(): Promise<Alert[]> {
  const params: GetAlertsParams = { statuses: ['new', 'reviewing'], page_size: ALERTS_PER_PAGE }
  const first = await getAlerts(params)
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, first.pagination.total_pages - 1) }, (_, i) =>
      getAlerts({ ...params, page: i + 2 }),
    ),
  )
  return [first, ...rest].flatMap((page) => page.items)
}

function nodeRadius(node: GraphNodeObject): number {
  if (node.fused_score != null && node.fused_score > 0) {
    return 3 + Math.min(node.fused_score, 5) * 1.4
  }
  return 4
}

function linkEndpointId(endpoint: string | GraphNodeObject): string {
  return typeof endpoint === 'string' ? endpoint : endpoint.id
}

function computeFlaggedNetwork(
  nodes: GraphNodeObject[],
  links: GraphLinkObject[],
  flaggedIds: Set<string>,
): { nodes: GraphNodeObject[]; links: GraphLinkObject[] } {
  if (flaggedIds.size === 0) {
    return { nodes: [], links: [] }
  }

  const visibleIds = new Set(flaggedIds)

  for (const link of links) {
    const sourceId = linkEndpointId(link.source)
    const targetId = linkEndpointId(link.target)

    if (flaggedIds.has(sourceId)) {
      visibleIds.add(targetId)
    }
    if (flaggedIds.has(targetId)) {
      visibleIds.add(sourceId)
    }
  }

  const visibleNodes = nodes.filter((node) => visibleIds.has(node.id))
  const visibleLinks = links.filter((link) => {
    const sourceId = linkEndpointId(link.source)
    const targetId = linkEndpointId(link.target)
    return visibleIds.has(sourceId) && visibleIds.has(targetId)
  })

  return { nodes: visibleNodes, links: visibleLinks }
}

export default function GraphView({
  mode = 'live',
  staticSnapshot = null,
  pulsingNodeIds = new Set(),
  replayLoading = false,
  transactions,
  alerts,
  onNodeClick,
  onInitialLoad,
  focusNodeId = null,
}: GraphViewProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const graphRef = useRef<ForceGraphMethods<GraphNodeObject, GraphLinkObject> | undefined>(
    undefined,
  )
  const nodesMapRef = useRef(new Map<string, GraphNodeObject>())
  const linksMapRef = useRef(new Map<string, GraphLinkObject>())
  const lastTxIndexRef = useRef(0)
  const initialLoadDoneRef = useRef(false)
  const pulseStartedAtRef = useRef<Map<string, number>>(new Map())
  const firstSeenAtRef = useRef<Map<string, number>>(new Map())
  const reducedMotion = useReducedMotion()

  const [dimensions, setDimensions] = useState({ width: 800, height: 520 })
  const [graphVersion, setGraphVersion] = useState(0)
  const [showFlaggedOnly, setShowFlaggedOnly] = useState(true)
  const [restFlaggedIds, setRestFlaggedIds] = useState<Set<string>>(new Set())
  const [pulseFrame, setPulseFrame] = useState(0)

  useEffect(() => {
    if (focusNodeId) {
      setShowFlaggedOnly(false)
    }
  }, [focusNodeId])

  const isReplay = mode === 'replay'

  const bumpGraph = useCallback(() => {
    setGraphVersion((v) => v + 1)
  }, [])

  const liveGraphData = useMemo(() => {
    void graphVersion
    return {
      nodes: Array.from(nodesMapRef.current.values()),
      links: Array.from(linksMapRef.current.values()),
    }
  }, [graphVersion])

  const replayGraphData = useMemo(() => {
    if (!staticSnapshot) {
      return { nodes: [], links: [] }
    }
    return snapshotToGraphData(staticSnapshot)
  }, [staticSnapshot])

  const graphData = isReplay ? replayGraphData : liveGraphData

  const flaggedIds = useMemo(() => {
    if (isReplay && staticSnapshot) {
      return new Set(
        staticSnapshot.nodes
          .filter(isReplayFlagged)
          .map((node) => node.account_id),
      )
    }

    const ids = new Set(restFlaggedIds)
    for (const alert of alerts) {
      ids.add(alert.data.account_id)
    }
    return ids
  }, [alerts, isReplay, restFlaggedIds, staticSnapshot])

  const network = useMemo(() => {
    if (!showFlaggedOnly) {
      return graphData
    }
    return computeFlaggedNetwork(graphData.nodes, graphData.links, flaggedIds)
  }, [graphData, flaggedIds, showFlaggedOnly])
  // A new object restarts the layout, so hand the graph the same one until the
  // accounts or links on show really change (a payment elsewhere must not).
  const networkKey = `${network.nodes.map((node) => node.id).join()}|${network.links.length}`
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const displayGraphData = useMemo(() => network, [networkKey, staticSnapshot])

  const totalNodeCount = graphData.nodes.length
  const visibleNodeCount = displayGraphData.nodes.length

  const refreshActiveAlerts = useCallback(async () => {
    try {
      const open = await getOpenAlerts()
      const confidences = new Map<string, ConfidenceLevel>()
      // Oldest first, so an account's newest alert wins.
      for (const item of [...open].reverse()) {
        confidences.set(item.account.account_id, item.confidence)
      }
      setRestFlaggedIds(
        new Set(open.slice(0, ALERTS_PER_PAGE).map((item) => item.account.account_id)),
      )

      let changed = false
      for (const node of nodesMapRef.current.values()) {
        const next = confidences.get(node.id)
        if (node.alertConfidence !== next) {
          node.alertConfidence = next
          changed = true
        }
      }
      if (changed) {
        bumpGraph()
      }
    } catch {
      // Non-fatal: WS alerts still drive live highlighting.
    }
  }, [bumpGraph])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setDimensions({
        width,
        height,
      })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (isReplay) return

    let cancelled = false

    async function loadInitial() {
      try {
        const snapshot = await getGraphCurrent()
        if (cancelled) return
        mergeSnapshot(snapshot, nodesMapRef.current, linksMapRef.current)
        bumpGraph()
        if (!initialLoadDoneRef.current) {
          initialLoadDoneRef.current = true
          onInitialLoad?.(snapshot)
          void refreshActiveAlerts()
        }
      } catch {
        if (!cancelled && !initialLoadDoneRef.current) {
          initialLoadDoneRef.current = true
          onInitialLoad?.({
            window_start: '',
            window_end: '',
            nodes: [],
            edges: [],
          })
        }
      }
    }

    loadInitial()
    const interval = window.setInterval(() => {
      void loadInitial()
    }, RESYNC_INTERVAL_MS)

    const alertInterval = window.setInterval(() => {
      void refreshActiveAlerts()
    }, RESYNC_INTERVAL_MS)

    return () => {
      cancelled = true
      window.clearInterval(interval)
      window.clearInterval(alertInterval)
    }
  }, [bumpGraph, isReplay, onInitialLoad, refreshActiveAlerts])

  useEffect(() => {
    if (isReplay) return

    for (let i = lastTxIndexRef.current; i < transactions.length; i++) {
      const tx = transactions[i].data
      ensureNode(nodesMapRef.current, tx.sender)
      ensureNode(nodesMapRef.current, tx.receiver)

      const key = linkKey(tx.sender, tx.receiver)
      const existing = linksMapRef.current.get(key)
      if (existing) {
        existing.weight += 1
        existing.total_amount += tx.amount
      } else {
        linksMapRef.current.set(key, {
          source: tx.sender,
          target: tx.receiver,
          weight: 1,
          total_amount: tx.amount,
        })
      }
    }
    lastTxIndexRef.current = transactions.length
    if (transactions.length > 0) {
      bumpGraph()
    }
  }, [transactions, bumpGraph, isReplay])

  useEffect(() => {
    if (isReplay) return

    // Only ever adds: an account missing from this rolling buffer may still have
    // an open alert, so clearing is left to refreshActiveAlerts.
    let changed = false
    for (const alert of alerts) {
      const node = nodesMapRef.current.get(alert.data.account_id)
      if (node && node.alertConfidence !== alert.data.confidence) {
        node.alertConfidence = alert.data.confidence
        changed = true
      }
    }

    if (changed) {
      bumpGraph()
    }
  }, [alerts, bumpGraph, isReplay])

  useEffect(() => {
    if (reducedMotion) return
    const now = Date.now()
    for (const nodeId of pulsingNodeIds) {
      if (!pulseStartedAtRef.current.has(nodeId)) {
        pulseStartedAtRef.current.set(nodeId, now)
      }
    }
  }, [pulsingNodeIds, reducedMotion])

  useEffect(() => {
    if (pulsingNodeIds.size === 0 || reducedMotion) return

    let frame = 0
    let raf = 0
    const tick = () => {
      frame += 1
      setPulseFrame(frame)
      const now = Date.now()
      for (const [nodeId, startedAt] of pulseStartedAtRef.current) {
        if (now - startedAt > PULSE_DURATION_MS) {
          pulseStartedAtRef.current.delete(nodeId)
        }
      }
      if (pulseStartedAtRef.current.size > 0) {
        raf = requestAnimationFrame(tick)
      }
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [pulsingNodeIds, pulseFrame, reducedMotion])

  useEffect(() => {
    if (!focusNodeId || isReplay) {
      return
    }

    const centerOnFocus = () => {
      const node =
        nodesMapRef.current.get(focusNodeId) ??
        displayGraphData.nodes.find((n) => n.id === focusNodeId)
      if (
        node?.x != null &&
        node?.y != null &&
        graphRef.current
      ) {
        const duration = reducedMotion ? 0 : 800
        graphRef.current.centerAt(node.x, node.y, duration)
        graphRef.current.zoom(2.4, duration)
      }
    }

    const timer = window.setTimeout(centerOnFocus, 600)
    const retry = window.setTimeout(centerOnFocus, 1500)
    return () => {
      window.clearTimeout(timer)
      window.clearTimeout(retry)
    }
  }, [focusNodeId, displayGraphData, graphVersion, isReplay, reducedMotion])

  // Keep everything in view until the person moves the graph themselves.
  const autoFitRef = useRef(true)
  const stopAutoFit = () => {
    autoFitRef.current = false
  }
  const fit = () => {
    const graph = graphRef.current
    if (!graph || !autoFitRef.current || focusNodeId) return
    graph.zoomToFit(0, FIT_PADDING_PX)
    if (graph.zoom() > FIT_MAX_ZOOM) graph.zoom(FIT_MAX_ZOOM)
  }

  useEffect(() => {
    graphRef.current?.d3Force('gravity', gravity())
  }, [])

  const drawNode = useCallback(
    (node: GraphNodeObject, ctx: CanvasRenderingContext2D, globalScale: number) => {
      const x = node.x ?? 0
      const y = node.y ?? 0
      // Nodes used to appear at full opacity the instant the feed added them.
      const now = Date.now()
      let firstSeen = firstSeenAtRef.current.get(node.id)
      if (firstSeen === undefined) {
        firstSeen = now
        firstSeenAtRef.current.set(node.id, now)
      }
      // A new node only appears alongside a data change, which reheats the
      // force simulation and repaints for us; no extra frame loop needed.
      const fade = reducedMotion
        ? 1
        : Math.min(1, (now - firstSeen) / NODE_FADE_IN_MS)
      const previousAlpha = ctx.globalAlpha
      ctx.globalAlpha = previousAlpha * fade
      const radius = nodeRadius(node)
      const alertConf = node.alertConfidence
      const isFocused = focusNodeId === node.id

      if (isFocused) {
        ctx.beginPath()
        ctx.arc(x, y, radius + 6, 0, 2 * Math.PI)
        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = 3 / globalScale
        ctx.stroke()
      }

      const pulseStart = pulseStartedAtRef.current.get(node.id)
      if (pulseStart !== undefined) {
        const t = (Date.now() - pulseStart) / PULSE_DURATION_MS
        if (t < 1) {
          const pulseRadius = radius + 4 + t * 14
          ctx.beginPath()
          ctx.arc(x, y, pulseRadius, 0, 2 * Math.PI)
          ctx.strokeStyle = `rgba(200, 160, 240, ${0.85 * (1 - t)})`
          ctx.lineWidth = (2.5 + (1 - t) * 2) / globalScale
          ctx.stroke()
        }
      }

      ctx.beginPath()
      ctx.arc(x, y, radius, 0, 2 * Math.PI)

      ctx.fillStyle = alertConf === 'high' ? ERROR : alertConf ? TERTIARY : PRIMARY
      ctx.fill()

      ctx.globalAlpha = previousAlpha
    },
    [focusNodeId, reducedMotion],
  )

  return (
    <div
      ref={containerRef}
      className="relative h-full min-h-[360px] w-full overflow-hidden bg-[radial-gradient(circle_at_center,rgba(125,211,252,0.05)_0%,transparent_70%)] xl:min-h-0"
    >
      <div className="glass-panel absolute left-3 top-3 z-10 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-x-4 gap-y-1 rounded-lg px-3 py-2">
        <label className="flex cursor-pointer items-center gap-2 text-xs text-on-surface">
          <input
            type="checkbox"
            checked={showFlaggedOnly}
            onChange={(e) => {
              autoFitRef.current = true
              setShowFlaggedOnly(e.target.checked)
            }}
            className="accent-primary"
          />
          Latest flagged accounts only
        </label>
        <span className="text-xs tabular-nums text-on-surface-variant">
          {visibleNodeCount.toLocaleString()} of {totalNodeCount.toLocaleString()} accounts
        </span>
      </div>

      <ul className="pointer-events-none absolute bottom-3 left-3 z-10 flex flex-wrap gap-x-4 gap-y-1 text-xs text-on-surface-variant">
        {LEGEND.map(({ label, color }) => (
          <li key={label} className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
            {label}
          </li>
        ))}
      </ul>

      {showFlaggedOnly && totalNodeCount > 0 && visibleNodeCount === 0 && (
        <p className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center text-sm text-on-surface-variant">
          Nothing is flagged right now.
        </p>
      )}

      {isReplay && replayLoading && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-surface/50">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-primary/20 border-t-primary" />
        </div>
      )}

      {/* The canvas itself is opaque to assistive tech: name it and summarise
          what it shows. The controls above stay outside this role="img". */}
      <div
        role="img"
        aria-label={`Transaction network graph: ${visibleNodeCount} of ${totalNodeCount} accounts shown${showFlaggedOnly ? ', flagged accounts only' : ''}. Colour shows risk; the Alert Queue table carries the same data as text.`}
        onWheelCapture={stopAutoFit}
        onPointerDownCapture={stopAutoFit}
      >
      <ForceGraph2D
        ref={graphRef}
        width={dimensions.width}
        height={dimensions.height}
        graphData={displayGraphData}
        backgroundColor="rgba(0,0,0,0)"
        nodeRelSize={1}
        nodeLabel={(node) =>
          `${node.id}${node.fused_score != null ? ` · risk ${node.fused_score.toFixed(2)}` : ''}`
        }
        nodeCanvasObject={drawNode}
        nodeCanvasObjectMode={() => 'replace'}
        onNodeClick={(node) => onNodeClick(node.id)}
        linkDirectionalArrowLength={3.5}
        linkDirectionalArrowRelPos={1}
        linkColor={() => 'rgba(125, 211, 252, 0.35)'}
        linkWidth={(link) => Math.max(0.5, Math.log2((link.weight ?? 1) + 1))}
        linkLabel={(link) =>
          `${formatCurrency(link.total_amount ?? 0)} in ${link.weight} payment${link.weight === 1 ? '' : 's'}`
        }
        // Reduced motion: work the layout out before drawing instead of showing it move.
        warmupTicks={reducedMotion ? 40 : 0}
        cooldownTicks={reducedMotion ? 0 : isReplay ? 40 : 80}
        onEngineTick={fit}
        onEngineStop={fit}
        d3AlphaDecay={0.02}
        d3VelocityDecay={0.3}
      />
      </div>
    </div>
  )
}
