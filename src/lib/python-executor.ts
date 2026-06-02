import { exec } from "child_process";
import { promisify } from "util";

const execAsync = promisify(exec);

const TIMEOUT_MS = 10000;

export interface PythonResult {
  success: boolean;
  output: string;
  error?: string;
}

export async function executePython(code: string): Promise<PythonResult> {
  const escaped = code.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const script = `
import sys
import traceback
try:
    exec("""${escaped}""")
except Exception:
    traceback.print_exc()
`;

  try {
    const { stdout, stderr } = await execAsync(`python3 -c "${script}"`, {
      timeout: TIMEOUT_MS,
    });

    if (stderr && stderr.includes("Traceback")) {
      return { success: false, output: stdout, error: stderr };
    }

    return { success: true, output: stdout };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    return { success: false, output: "", error };
  }
}