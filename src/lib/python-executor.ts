import { exec } from "child_process";
import { promisify } from "util";
import { writeFile, unlink } from "fs/promises";

const execAsync = promisify(exec);
const TIMEOUT_MS = 10000;

export interface PythonResult {
  success: boolean;
  output: string;
  error?: string;
}

export async function executePython(code: string): Promise<PythonResult> {
  const scriptPath = `/tmp/mathgraph-python-${Date.now()}-${Math.random().toString(36).slice(2)}.py`;

  const script = `import sys
import traceback
try:
    exec(${JSON.stringify(code)})
except Exception:
    traceback.print_exc()
`;

  try {
    await writeFile(scriptPath, script, "utf8");
    const { stdout, stderr } = await execAsync(`python3 "${scriptPath}"`, {
      timeout: TIMEOUT_MS,
    });

    if (stderr && stderr.includes("Traceback")) {
      return { success: false, output: stdout, error: stderr };
    }

    return { success: true, output: stdout };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    return { success: false, output: "", error };
  } finally {
    try {
      await unlink(scriptPath);
    } catch { /* ignore cleanup errors */ }
  }
}