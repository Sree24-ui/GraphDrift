import { useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'

import { formatCurrency } from '../utils/format'
import MaterialIcon from './MaterialIcon'
import type { RingPayment, RingScene } from './ringScene'

const REPLAY_SECONDS = 7
const TICK_MS = 33
const STEP = TICK_MS / (REPLAY_SECONDS * 1000)

function formatElapsed(ms: number): string {
  const seconds = Math.round(ms / 1000)
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`
}

interface RingReplayProps {
  hubs: string[]
  payments: RingPayment[]
  /** Accounts that turn red once the replay reaches the end. */
  flagged: string[]
}

/** Scrubbable 3D replay of a burst of payments. Remount (key) to load another. */
export default function RingReplay({ hubs, payments, flagged }: RingReplayProps) {
  const reduced = useReducedMotion()
  const hostRef = useRef<HTMLDivElement>(null)
  const [scene, setScene] = useState<RingScene | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  // With reduced motion it opens as a finished still, and nothing autoplays.
  const [progress, setProgress] = useState(reduced ? 1 : 0)
  const [playing, setPlaying] = useState(!reduced)

  useEffect(() => {
    let cancelled = false
    let created: RingScene | null = null
    import('./ringScene')
      .then(({ createRingScene }) => {
        if (cancelled || !hostRef.current) return
        created = createRingScene(hostRef.current, hubs, payments, new Set(flagged))
        setScene(created)
      })
      .catch(() => !cancelled && setUnavailable(true))
    return () => {
      cancelled = true
      created?.dispose()
    }
    // Props are fixed for the life of the component; see the key note above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => scene?.show(progress), [scene, progress])

  const done = progress >= 1
  const running = playing && !done && (scene !== null || unavailable)
  useEffect(() => {
    if (!running) return
    const id = window.setInterval(() => setProgress((p) => Math.min(1, p + STEP)), TICK_MS)
    return () => window.clearInterval(id)
  }, [running])

  const hubSet = new Set(hubs)
  const incoming = payments.filter((p) => hubSet.has(p.receiver))
  const outgoing = payments.filter((p) => hubSet.has(p.sender))
  const total = (rows: RingPayment[]) => rows.reduce((sum, p) => sum + p.amount, 0)
  const people = (rows: RingPayment[], side: 'sender' | 'receiver') =>
    new Set(rows.map((p) => p[side])).size
  const start = Math.min(...payments.map((p) => p.at))
  const span = Math.max(...payments.map((p) => p.at)) - start
  const elapsed = start + span * progress
  const paid = (rows: RingPayment[]) => total(rows.filter((p) => p.at <= elapsed))

  const summary =
    `${people(incoming, 'sender')} accounts pay in ${formatCurrency(total(incoming))}; ` +
    `${people(outgoing, 'receiver')} accounts are paid ${formatCurrency(total(outgoing))}; ` +
    `all within ${formatElapsed(span)}.`

  return (
    <div>
      {unavailable ? (
        <p className="py-6 text-sm text-on-surface-variant">
          This browser cannot draw 3D, so here it is in words: {summary}
        </p>
      ) : (
        <div
          ref={hostRef}
          role="img"
          aria-label={summary}
          className="h-[clamp(15rem,40vh,30rem)] w-full cursor-grab overflow-hidden active:cursor-grabbing"
        />
      )}

      <dl className="grid grid-cols-3 gap-4 text-base font-medium">
        <div>
          <dt className="text-xs font-normal text-primary">Paid in by {people(incoming, 'sender')}</dt>
          <dd className="mt-0.5 tabular-nums text-on-surface">{formatCurrency(paid(incoming))}</dd>
        </div>
        <div className="text-center">
          <dt className="text-xs font-normal text-on-surface-variant">Time elapsed</dt>
          <dd className="mt-0.5 tabular-nums text-on-surface">{formatElapsed(span * progress)}</dd>
        </div>
        <div className="text-right">
          <dt className="text-xs font-normal text-tertiary">Paid out to {people(outgoing, 'receiver')}</dt>
          <dd className="mt-0.5 tabular-nums text-on-surface">{formatCurrency(paid(outgoing))}</dd>
        </div>
      </dl>

      <div className="mt-4 flex items-center gap-3">
        <button
          type="button"
          onClick={() => {
            if (done) setProgress(0)
            setPlaying(done || !playing)
          }}
          className="flex w-24 items-center justify-center gap-1.5 rounded-lg border border-primary/30 bg-primary/10 py-1.5 text-xs font-medium text-primary hover:bg-primary/20"
        >
          <MaterialIcon name={done ? 'replay' : playing ? 'pause' : 'play_arrow'} size={16} />
          {done ? 'Replay' : playing ? 'Pause' : 'Play'}
        </button>
        <input
          type="range"
          aria-label="Position in replay"
          aria-valuetext={`${formatElapsed(span * progress)} of ${formatElapsed(span)}`}
          min={0}
          max={100}
          value={Math.round(progress * 100)}
          onChange={(event) => {
            setPlaying(false)
            setProgress(Number(event.target.value) / 100)
          }}
          className="timeline-slider w-full"
        />
      </div>

      <details className="mt-4 text-xs text-on-surface-variant">
        <summary className="cursor-pointer hover:text-on-surface">
          List all {payments.length} payments
        </summary>
        <div className="mt-2 max-h-56 overflow-y-auto" tabIndex={0} role="region" aria-label="Payments">
          <table className="w-full text-left">
            <thead>
              <tr>
                <th className="py-1 pr-3 font-medium">After</th>
                <th className="py-1 pr-3 font-medium">From</th>
                <th className="py-1 pr-3 font-medium">To</th>
                <th className="py-1 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((p, i) => (
                <tr key={i} className="border-t border-primary/5">
                  <td className="py-1 pr-3 tabular-nums">{formatElapsed(p.at - start)}</td>
                  <td className="py-1 pr-3">{p.sender}</td>
                  <td className="py-1 pr-3">{p.receiver}</td>
                  <td className="py-1 text-right tabular-nums">{formatCurrency(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}
