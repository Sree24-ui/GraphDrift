import { m } from 'motion/react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'

import { getAlerts } from '../api/client'
import type { LiveAlertMessage } from '../api/types'
import { useMotionTransition } from '../hooks/useMotionTransition'
import { DETECTION_CYCLE_INTERVAL_SECONDS } from '../knobs'
import { formatPatternType, formatRelativeTime } from '../utils/format'
import AlertExplainability from './AlertExplainability'
import ConfidenceBadge from './ConfidenceBadge'
import MaterialIcon from './MaterialIcon'

const RECENT_ALERTS = 25

interface AlertFeedPanelProps {
  alerts: LiveAlertMessage[]
}

export default function AlertFeedPanel({ alerts }: AlertFeedPanelProps) {
  // Open alerts raised before this page was opened; null until they load.
  const [recent, setRecent] = useState<LiveAlertMessage[] | null>(null)
  // undefined: nobody has chosen yet, so the newest alert stays open.
  const [chosenId, setChosenId] = useState<number | null | undefined>(undefined)
  const transition = useMotionTransition(0.25)

  useEffect(() => {
    let cancelled = false
    getAlerts({ statuses: ['new', 'reviewing'], page_size: RECENT_ALERTS })
      .then(({ items }) => {
        if (cancelled) return
        setRecent(
          items.map(({ account, ...alert }) => ({
            type: 'alert',
            timestamp: alert.detected_at,
            data: { ...alert, account_id: account.account_id, action: 'CREATE' },
          })),
        )
      })
      // Non-fatal: new alerts still arrive over the live feed.
      .catch(() => !cancelled && setRecent([]))
    return () => {
      cancelled = true
    }
  }, [])

  const feed = useMemo(() => {
    // One card per alert; a live message replaces the copy loaded at the start.
    const byId = new Map([...(recent ?? []), ...alerts].map((a) => [a.data.id, a]))
    return [...byId.values()].sort(
      (a, b) =>
        new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime() ||
        b.data.risk_score - a.data.risk_score,
    )
  }, [recent, alerts])

  const openId = chosenId === undefined ? feed[0]?.data.id : chosenId

  return (
    <div className="glass-panel flex h-full flex-col overflow-hidden rounded-2xl">
      <div className="flex items-center justify-between border-b border-primary/10 bg-surface/60 px-4 py-3">
        <h2 className="text-base font-semibold text-on-surface">Latest alerts</h2>
        <Link
          to="/alerts"
          className="text-xs font-medium text-primary transition-colors hover:text-primary/80"
        >
          View all
        </Link>
      </div>

      <ul className="flex-1 overflow-y-auto">
        {feed.length === 0 && (
          <li className="px-6 py-8 text-center text-xs text-on-surface-variant">
            {recent === null
              ? 'Loading alerts…'
              : `No open alerts. Payments are checked every ${DETECTION_CYCLE_INTERVAL_SECONDS} seconds.`}
          </li>
        )}
        {feed.map(({ data, timestamp }) => {
          const isOpen = openId === data.id
          return (
            <m.li
              key={data.id}
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              transition={transition}
              className={`border-b border-primary/5 px-4 py-3 ${isOpen ? 'bg-primary/5' : ''}`}
            >
              <div className="flex items-center justify-between gap-2">
                <Link
                  to={`/accounts/${encodeURIComponent(data.account_id)}`}
                  className="truncate text-sm font-medium text-on-surface transition-colors hover:text-primary"
                >
                  {data.account_id}
                </Link>
                <ConfidenceBadge confidence={data.confidence} className="shrink-0" />
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 text-xs text-on-surface-variant">
                <span className="truncate">
                  {formatPatternType(data.pattern_type)} · {formatRelativeTime(timestamp)}
                </span>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-label={`Why ${data.account_id} was flagged`}
                  onClick={() => setChosenId(isOpen ? null : data.id)}
                  className="flex shrink-0 items-center rounded font-medium text-primary hover:text-primary/80"
                >
                  Why?
                  <MaterialIcon name={isOpen ? 'expand_less' : 'expand_more'} size={16} />
                </button>
              </div>
              {isOpen && <AlertExplainability alertId={data.id} className="mt-3" />}
            </m.li>
          )
        })}
      </ul>
    </div>
  )
}
