import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import { errorMessage, getLabScenarios, runLabScenario } from '../api/client'
import type { LabRun, LabScenario, LabVerdict } from '../api/types'
import { useAuth } from '../auth/useAuth'
import ErrorBanner from '../components/ErrorBanner'
import MaterialIcon from '../components/MaterialIcon'
import RingReplay from '../components/RingReplay'

const VERDICT: Record<LabVerdict, { label: string; icon: string; good: boolean }> = {
  caught: { label: 'Caught', icon: 'gpp_bad', good: true },
  left_alone: { label: 'Left alone', icon: 'check_circle', good: true },
  missed: { label: 'Missed', icon: 'visibility_off', good: false },
  false_alarm: { label: 'False alarm', icon: 'error', good: false },
}

const verdictColor = (verdict: LabVerdict) =>
  VERDICT[verdict].good ? 'text-emerald-400' : 'text-error'

function explain(run: LabRun): string {
  const flagged = `${run.flagged.length} of ${run.members.length} accounts`
  switch (run.verdict) {
    case 'caught':
      return `This is fraud, and the detector flagged ${flagged} including the mule.`
    case 'missed':
      return 'This is fraud, and it got past the detector.'
    case 'left_alone':
      return 'This is ordinary activity, and nothing was flagged.'
    case 'false_alarm':
      return `This is ordinary activity, but the detector flagged ${flagged}.`
  }
}

export default function AttackLab() {
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'
  const [scenarios, setScenarios] = useState<LabScenario[]>([])
  const [runs, setRuns] = useState<Record<string, LabRun>>({})
  const [shown, setShown] = useState<LabRun | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    getLabScenarios()
      .then(setScenarios)
      .catch((err) => setError(errorMessage(err, 'Could not load the scenarios')))
  }, [])

  const stage = async (keys: string[]) => {
    setError(null)
    try {
      for (const key of keys) {
        setBusyKey(key)
        const run = await runLabScenario(key)
        setRuns((prev) => ({ ...prev, [key]: run }))
        setShown(run)
      }
    } catch (err) {
      setError(errorMessage(err, 'The scenario did not run'))
    } finally {
      setBusyKey(null)
    }
  }

  const right = Object.values(runs).filter((run) => VERDICT[run.verdict].good).length
  const tried = Object.keys(runs).length

  return (
    <div className="mx-auto flex h-full max-w-6xl flex-col gap-6 overflow-y-auto">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="page-title">Attack Lab</h1>
          <p className="page-subtitle mt-1 max-w-2xl">
            Stage a situation in the live payment stream and see whether the detector gets it
            right. Half are fraud. The other half only look like it.
          </p>
        </div>
        <button
          type="button"
          disabled={!isAdmin || busyKey !== null || scenarios.length === 0}
          onClick={() => void stage(scenarios.map((s) => s.key))}
          className="rounded-lg border border-primary/30 bg-primary/20 px-4 py-2 text-sm font-medium text-primary transition-colors hover:bg-primary/30 disabled:opacity-40"
        >
          Run all {scenarios.length || ''}
        </button>
      </header>

      {error && <ErrorBanner message={error} />}
      {!isAdmin && (
        <p className="rounded-xl border border-amber-soft/30 bg-amber-soft/10 px-4 py-3 text-sm text-amber-soft">
          Only an admin can stage a scenario, because it adds payments to the live stream.
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[20rem_1fr]">
        <div className="flex flex-col gap-6">
          {[true, false].map((isFraud) => (
            <section key={String(isFraud)}>
              <h2 className="mb-2 text-sm font-semibold text-on-surface">
                {isFraud ? 'Fraud: should be caught' : 'Ordinary: should be left alone'}
              </h2>
              <ul className="divide-y divide-primary/5 overflow-hidden rounded-xl border border-primary/10">
                {scenarios
                  .filter((s) => s.is_fraud === isFraud)
                  .map((s) => (
                    <li key={s.key}>
                      <button
                        type="button"
                        disabled={!isAdmin || busyKey !== null}
                        aria-current={shown?.scenario.key === s.key || undefined}
                        onClick={() => void stage([s.key])}
                        className={[
                          'flex w-full items-start justify-between gap-3 px-4 py-3 text-left transition-colors disabled:cursor-not-allowed',
                          shown?.scenario.key === s.key ? 'bg-primary/10' : 'hover:bg-primary/5',
                        ].join(' ')}
                      >
                        <span>
                          <span className="block text-sm font-medium text-on-surface">{s.label}</span>
                          <span className="mt-0.5 block text-xs text-on-surface-variant">{s.story}</span>
                        </span>
                        <span className="shrink-0 pt-0.5 text-xs font-medium">
                          {busyKey === s.key ? (
                            <span className="text-on-surface-variant">Running…</span>
                          ) : runs[s.key] ? (
                            <span className={verdictColor(runs[s.key].verdict)}>
                              {VERDICT[runs[s.key].verdict].label}
                            </span>
                          ) : null}
                        </span>
                      </button>
                    </li>
                  ))}
              </ul>
            </section>
          ))}
          {tried > 0 && (
            <p className="text-sm text-on-surface-variant">
              Right on <span className="tabular-nums text-on-surface">{right}</span> of{' '}
              <span className="tabular-nums text-on-surface">{tried}</span> tried.
            </p>
          )}
        </div>

        <section aria-label="Result" className="glass-panel min-h-96 self-start rounded-xl p-5 md:p-6">
          {shown ? (
            <>
              <div aria-live="polite">
                <h2
                  className={`flex items-center gap-2 text-xl font-semibold ${verdictColor(shown.verdict)}`}
                >
                  <MaterialIcon name={VERDICT[shown.verdict].icon} size={24} />
                  {VERDICT[shown.verdict].label}: {shown.scenario.label}
                </h2>
                <p className="mt-1 max-w-prose text-sm text-on-surface">{explain(shown)}</p>
                {shown.reason && (
                  <p className="mt-2 max-w-prose text-sm text-on-surface-variant">{shown.reason}</p>
                )}
              </div>
              <RingReplay
                key={`${shown.scenario.key}:${shown.hubs[0]}`}
                hubs={shown.hubs}
                payments={shown.payments.map((p) => ({ ...p, at: Date.parse(p.at) }))}
                flagged={shown.flagged}
              />
              <p className="mt-4 text-xs text-on-surface-variant">
                Every account checked in{' '}
                <span className="tabular-nums text-on-surface">
                  {Math.round(shown.detection_ms)} ms
                </span>
                .
                {shown.flagged.includes(shown.hubs[0]) && (
                  <>
                    {' '}
                    <Link
                      to={`/accounts/${encodeURIComponent(shown.hubs[0])}`}
                      className="text-primary underline underline-offset-2 hover:text-on-surface"
                    >
                      Open the flagged account
                    </Link>
                  </>
                )}
              </p>
            </>
          ) : (
            <div className="flex min-h-80 flex-col items-center justify-center text-center">
              <p className="text-lg font-medium text-on-surface">Pick a scenario</p>
              <p className="mt-2 max-w-sm text-sm text-on-surface-variant">
                The payments replay here in 3D. A mule ring is an hourglass: money in from many,
                through one account, straight back out to many.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
