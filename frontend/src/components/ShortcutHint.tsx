import MaterialIcon from './MaterialIcon'

const KEYS: [string, string][] = [
  ['j / k', 'Next or previous'],
  ['Enter', 'Open or close'],
  ['c', 'Confirm fraud'],
  ['x', 'False alarm'],
]

interface ShortcutHintProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** A row above the table, so it never covers a case. Hidden on phones. */
export default function ShortcutHint({ open, onOpenChange }: ShortcutHintProps) {
  return (
    <div className="hidden min-h-9 flex-wrap items-center justify-end gap-x-5 gap-y-1 px-6 py-1.5 text-xs text-on-surface-variant md:flex">
      {open && (
        <dl className="flex flex-wrap gap-x-5 gap-y-1">
          {KEYS.map(([key, description]) => (
            <div key={key} className="flex items-center gap-1.5">
              <dt>
                <kbd className="rounded border border-primary/20 bg-surface/60 px-1.5 py-0.5 font-mono text-primary">
                  {key}
                </kbd>
              </dt>
              <dd>{description}</dd>
            </div>
          ))}
        </dl>
      )}
      <button
        type="button"
        onClick={() => onOpenChange(!open)}
        aria-expanded={open}
        aria-keyshortcuts="?"
        className="flex items-center gap-1 hover:text-on-surface"
      >
        <MaterialIcon name="keyboard" size={16} />
        {open ? 'Hide shortcuts' : 'Shortcuts (?)'}
      </button>
    </div>
  )
}
