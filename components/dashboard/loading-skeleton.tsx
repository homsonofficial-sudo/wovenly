export function LoadingSkeleton({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6" role="status" aria-label={label}>
      <div className="h-8 w-56 animate-pulse rounded-[10px] bg-elevated" />
      <div className="mt-3 h-4 w-80 max-w-full animate-pulse rounded bg-elevated" />
      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-40 animate-pulse rounded-2xl border border-border bg-panel" />
        ))}
      </div>
      <p className="mt-6 text-sm text-muted-foreground">{label}</p>
    </div>
  );
}
