import "server-only";
import { writeFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import { join } from "path";

// Saves raw SSE debug logs to disk. Each call appends a timestamped
// file under ./logs/ so you can inspect the exact bytes the AI sent
// when something goes wrong (truncated responses, 400 errors, etc).

const LOG_DIR = join(process.cwd(), "logs");

export async function saveRawLog(payload: {
  userPrompt: string;
  provider: string;
  dualPass: boolean;
  rawStream: string;
  errorMessage?: string;
  statusCode?: number;
}): Promise<string> {
  if (!existsSync(LOG_DIR)) {
    await mkdir(LOG_DIR, { recursive: true });
  }
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const filename = join(LOG_DIR, `sse-${ts}.txt`);

  const content = [
    `=== MathGraph SSE Debug Log ===`,
    `Timestamp: ${new Date().toISOString()}`,
    `Provider: ${payload.provider}`,
    `Dual-pass: ${payload.dualPass}`,
    `Status code: ${payload.statusCode ?? "n/a"}`,
    `Error: ${payload.errorMessage ?? "(none)"}`,
    ``,
    `=== User Prompt ===`,
    payload.userPrompt,
    ``,
    `=== Raw SSE Stream (full) ===`,
    payload.rawStream,
    ``,
  ].join("\n");

  await writeFile(filename, content, "utf8");
  return filename;
}
