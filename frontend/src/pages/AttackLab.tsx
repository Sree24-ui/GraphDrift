import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import { errorMessage, getLabScenarios, runLabScenario } from '../api/client'
import type { LabRun, LabScenario, LabVerdict } from '../api/types'
import { useAuth } from '../auth/useAuth'
import ErrorBanner from '../components/ErrorBanner'
import MaterialIcon from '../components/MaterialIcon'
import RingReplay from '../components/RingReplay'

const VERDICT: Record<LabVerdict, { label: string; icon: string; good: boolean }> = {
  caught: { label: 'Caught', icon: 'check_circle', good: true },
  left_alone: { label: 'Left alone', icon: 'check_circle', good: true },
  missed: { label: 'Missed', icon: 'cancel', good: false },
  false_alarm: { label: 'False alarm', icon: 'cancel', good: false },
}

const verdictColor = (verdict: LabVerdict) =>
  VERDICT[verdict].good ? 'text-emerald-400' : 'text-error'

function explain(run: LabRun): string {
  const flagged = `${run.flagged.length} of ${run.members.length} accounts`
  switch (run.verdict) {
    case 'caught':
      return `This is fraud. The detector flagged ${flagged}, shown in red.`
    case 'missed':
      return 'This is fraud, and the detector did not notice.'
    case 'left_alone':
      return 'This is ordinary, and the detector correctly flagged nobody.'
    case 'false_alarm':
      return `This is ordinary, but the detector flagged ${flagged}, shown in red.`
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
        // In a batch, the first replay plays while the other verdicts come in.
        if (key === keys[0]) setShown(run)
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
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="page-title">Attack Lab</h1>
          <p className="page-subtitle">
            Stage real fraud, or something that only looks like it, and see if the detector can
            tell.
          </p>
        </div>
        <div className="flex items-center gap-5">
          {tried > 0 && (
            <p className="text-sm text-on-surface-variant">
              <span className="text-2xl font-semibold tabular-nums text-on-surface">
                {right} of {tried}
              </span>{' '}
              right
            </p>
          )}
          <button
            type="button"
            disabled={!isAdmin || busyKey !== null || scenarios.length === 0}
            onClick={() => void stage(scenarios.map((s) => s.key))}
            className="btn-primary"
          >
            {busyKey ? 'Running…' : `Run all ${scenarios.length || ''}`}
          </button>
        </div>
      </header>

      {error && <ErrorBanner message={error} />}
      {!isAdmin && (
        <p className="rounded-xl border border-amber-soft/30 bg-amber-soft/10 px-4 py-3 text-sm text-amber-soft">
          Only an admin can stage a scenario, because it adds payments to the live stream.
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          {[true, false].map((isFraud) => (
            <section key={String(isFraud)}>
              <h2 className="mb-2 text-sm font-semibold text-on-surface">
                {isFraud ? 'Fraud, should be caught' : 'Ordinary, should be left alone'}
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
                          'flex w-full items-center justify-between gap-3 px-4 py-2 text-left text-sm transition-colors disabled:cursor-not-allowed',
                          shown?.scenario.key === s.key ? 'bg-primary/10' : 'hover:bg-primary/5',
                        ].join(' ')}
                      >
                        <span className="font-medium text-on-surface">{s.label}</span>
                        <span className="shrink-0 text-xs font-medium">
                          {busyKey === s.key ? (
                            <span className="text-on-surface-variant">Running…</span>
                          ) : runs[s.key] ? (
                            <span
                              className={`flex items-center gap-1 ${verdictColor(runs[s.key].verdict)}`}
                            >
                              <MaterialIcon name={VERDICT[runs[s.key].verdict].icon} size={16} />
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
        </div>

        <section aria-label="Result" className="glass-panel min-h-96 rounded-xl p-5">
          {shown ? (
            <>
              <div aria-live="polite">
                <h2
                  className={`flex items-center gap-2 text-2xl font-semibold ${verdictColor(shown.verdict)}`}
                >
                  <MaterialIcon name={VERDICT[shown.verdict].icon} size={28} />
                  {VERDICT[shown.verdict].label}: {shown.scenario.label}
                </h2>
                <p className="mt-2 text-sm text-on-surface-variant">{shown.scenario.story}</p>
                <p className="mt-1 text-base text-on-surface">{explain(shown)}</p>
                {shown.reason && (
                  <p className="mt-1 text-sm text-on-surface-variant">{shown.reason}</p>
                )}
              </div>
              <RingReplay
                key={`${shown.scenario.key}:${shown.hubs[0]}`}
                hubs={shown.hubs}
                payments={shown.payments.map((p) => ({ ...p, at: Date.parse(p.at) }))}
                flagged={shown.flagged}
              />
              <p className="mt-3 text-xs text-on-surface-variant">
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
            <div className="flex h-full min-h-80 flex-col items-center justify-center text-center">
              <p className="text-lg font-medium text-on-surface">Pick a scenario to watch it in 3D</p>
              <p className="mt-2 max-w-sm text-sm text-on-surface-variant">
                A mule ring looks like an hourglass: many people pay one account, and it sends the
                money straight back out.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
