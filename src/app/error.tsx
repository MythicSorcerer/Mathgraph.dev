"use client";

// Error boundary for the whole app. Any uncaught error in a server
// component or client component tree will render this.

import { useEffect } from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Log to console in development; in production you'd send this to an
    // observability service (Sentry, etc.).
    console.error("[GlobalError]", error);
  }, [error]);

  return (
    <html lang="en" className="h-full">
      <body className="flex h-full items-center justify-center bg-slate-950 text-slate-100">
        <div className="max-w-md rounded-xl border border-slate-800 bg-slate-900 p-8 text-center">
          <h1 className="text-xl font-semibold text-slate-100">
            Something went wrong
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            {error.digest ? (
              <>
                An unexpected error occurred. The error ID is{" "}
                <code className="rounded bg-slate-800 px-1 text-xs">
                  {error.digest}
                </code>
                . If this keeps happening, let us know.
              </>
            ) : (
              "An unexpected error occurred. Try refreshing the page."
            )}
          </p>
          <button
            onClick={reset}
            className="mt-6 rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500"
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}