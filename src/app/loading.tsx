// Loading state shown by Next.js while a route segment is streaming.
// We show a simple centered spinner so the user knows something is
// happening during navigation.

export default function Loading() {
  return (
    <div className="flex h-screen w-screen items-center justify-center bg-slate-950">
      <div className="flex flex-col items-center gap-3">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-slate-700 border-t-indigo-500" />
        <span className="text-sm text-slate-400">Loading…</span>
      </div>
    </div>
  );
}