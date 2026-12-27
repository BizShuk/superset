// Calls the local `sessiond summarize <path>` CLI to render one session's
// Markdown summary. No `vscode` import so it can be unit-tested with vitest.

import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const SUMMARIZE_TIMEOUT_MS = 15_000;
const SUMMARIZE_MAX_BUFFER = 16 * 1024 * 1024;

export type SummarizeExecFileFn = (
    file: string,
    args: readonly string[],
    options: { timeout: number; maxBuffer: number; encoding: "utf8" }
) => Promise<string>;

const defaultExecFile: SummarizeExecFileFn = (file, args, options) =>
    new Promise((resolve, reject) => {
        execFile(file, [...args], options, (err, stdout, stderr) => {
            if (err) {
                const detail = stderr?.trim();
                reject(
                    new Error(
                        detail
                            ? `sessiond summarize failed: ${detail}`
                            : `sessiond summarize failed: ${err.message}`
                    )
                );
                return;
            }
            resolve(stdout);
        });
    });

export function resolveSessiondBinary(
    envPath: string = process.env.PATH ?? "",
    homeDir: string = os.homedir(),
    existsSync: (p: string) => boolean = fs.existsSync
): string {
    for (const dir of envPath.split(path.delimiter)) {
        if (!dir) continue;
        const candidate = path.join(dir, "sessiond");
        if (existsSync(candidate)) return candidate;
    }
    const localBin = path.join(homeDir, ".local", "bin", "sessiond");
    if (existsSync(localBin)) return localBin;
    return "sessiond";
}

export async function summarizeSessionWithCli(
    sessionPath: string,
    options?: {
        readonly execFileFn?: SummarizeExecFileFn;
        readonly binary?: string;
    }
): Promise<string> {
    const run = options?.execFileFn ?? defaultExecFile;
    const bin = options?.binary ?? resolveSessiondBinary();
    return run(bin, ["summarize", sessionPath], {
        timeout: SUMMARIZE_TIMEOUT_MS,
        maxBuffer: SUMMARIZE_MAX_BUFFER,
        encoding: "utf8",
    });
}
