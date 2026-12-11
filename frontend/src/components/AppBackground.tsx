export default function AppBackground() {
  return (
    <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div className="absolute left-[-10%] top-[-20%] h-[50%] w-[50%] rounded-full bg-primary/5 blur-[120px]" />
      <div className="absolute bottom-[-20%] right-[-10%] h-[60%] w-[60%] rounded-full bg-tertiary/5 blur-[150px]" />
    </div>
  )
}
