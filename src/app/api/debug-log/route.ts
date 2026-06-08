import "server-only";
import { NextResponse } from "next/server";
import { saveRawLog } from "@/lib/debug-log";

export const runtime = "nodejs";

// Receives raw SSE debug payloads from the client when a stream
// error occurs. Writes the bytes to disk under ./logs/ so we can
// inspect what the AI actually sent (or didn't send) on failure.
export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ ok: false, error: "Not available" }, { status: 404 });
  }

  try {
    const body = (await request.json().catch(() => null)) as {
      userPrompt?: string;
      provider?: string;
      dualPass?: boolean;
      rawStream?: string;
      errorMessage?: string;
      statusCode?: number;
    } | null;

    if (!body) {
      return NextResponse.json({ ok: false, error: "Invalid payload" }, { status: 400 });
    }

    const filename = await saveRawLog({
      userPrompt: body.userPrompt ?? "",
      provider: body.provider ?? "unknown",
      dualPass: body.dualPass ?? false,
      rawStream: body.rawStream ?? "",
      errorMessage: body.errorMessage,
      statusCode: body.statusCode,
    });

    return NextResponse.json({ ok: true, file: filename });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
