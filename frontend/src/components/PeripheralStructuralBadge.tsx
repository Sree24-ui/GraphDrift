export default function PeripheralStructuralBadge({ className = '' }: { className?: string }) {
  return (
    <span
      className={`inline-flex whitespace-nowrap rounded-full border border-tertiary/40 bg-tertiary/10 px-2 py-0.5 text-[11px] font-semibold text-tertiary ${className}`}
      title="Flagged for dealing directly with a flagged account: weaker evidence than its own payments"
    >
      Linked only
    </span>
  )
}
