// Sessions store — aggregates read-only sessions from each agent CLI's
// native session folder for the active workspace `cwd`.

import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
    DEFAULT_MAX_AGE_DAYS,
    detectAgentFromPath,
    formatDateKey,
    getAgentSessionDirs,
    listAgySessions,
    listClaudeSessions,
    listCodexSessions,
    listGrokSessions,
    maxAgeCutoffMs,
    parseAgySessionFile,
    parseClaudeSessionFile,
    parseCodexSessionFile,
    parseGrokSessionFile,
} from "./agentSources";
import type {
    SessionDateGroup,
    SessionRecord,
    SessionSortMode,
    SessionSummary,
} from "./types";

export function sessionSortTimestamp(
    session: SessionSummary,
    sortMode: SessionSortMode
): number {
    if (sortMode === "started") {
        const parsed = Date.parse(session.meta.created_at);
        if (Number.isFinite(parsed)) return parsed;
    }
    return session.lastActiveMs;
}

interface CachedEntry {
    readonly sizeBytes: number;
    readonly mtimeMs: number;
    readonly summary: SessionSummary;
}

const WATCH_DEBOUNCE_MS = 300;

export class SessionStore {
    private readonly cache = new Map<string, CachedEntry>();

    constructor(private readonly homeDir: () => string = () => os.homedir()) {}

    /** Every matching session for `workspacePath` within `maxAgeDays`, sorted descending. */
    listSessions(
        workspacePath: string,
        maxAgeDays: number = DEFAULT_MAX_AGE_DAYS,
        nowMs: number = Date.now(),
        sortMode: SessionSortMode = "lastActive"
    ): SessionSummary[] {
        const home = this.homeDir();
        const cutoff = maxAgeCutoffMs(nowMs, maxAgeDays);
        const readCached = (filePath: string, size: number, mtime: number) => {
            const hit = this.cache.get(filePath);
            return hit?.sizeBytes === size && hit.mtimeMs === mtime
                ? hit.summary
                : undefined;
        };
        const remember = (
            filePath: string,
            sizeBytes: number,
            mtimeMs: number,
            summary: SessionSummary
        ) => {
            this.cache.set(filePath, { sizeBytes, mtimeMs, summary });
        };

        const sessions: SessionSummary[] = [
            ...listClaudeSessions(workspacePath, cutoff, home, readCached, remember),
            ...listGrokSessions(workspacePath, cutoff, home, readCached, remember),
            ...listAgySessions(workspacePath, cutoff, home),
            ...listCodexSessions(workspacePath, cutoff, home, readCached, remember),
        ];

        sessions.sort(
            (a, b) =>
                sessionSortTimestamp(b, sortMode) -
                sessionSortTimestamp(a, sortMode)
        );
        return sessions;
    }

    /** Sessions grouped by local calendar date (`YYYY-MM-DD`), newest first. */
    listSessionsByDate(
        workspacePath: string,
        maxAgeDays: number = DEFAULT_MAX_AGE_DAYS,
        nowMs: number = Date.now(),
        sortMode: SessionSortMode = "lastActive"
    ): SessionDateGroup[] {
        const sessions = this.listSessions(
            workspacePath,
            maxAgeDays,
            nowMs,
            sortMode
        );
        const byDate = new Map<string, SessionSummary[]>();

        for (const s of sessions) {
            const key = formatDateKey(sessionSortTimestamp(s, sortMode));
            const bucket = byDate.get(key) ?? [];
            bucket.push(s);
            byDate.set(key, bucket);
        }

        const keys = [...byDate.keys()].sort((a, b) => b.localeCompare(a));
        return keys.map((dateKey) => ({
            dateKey,
            sessions: byDate.get(dateKey)!,
        }));
    }

    /** Read one session in full (turns included) for Markdown preview. */
    readSession(filePath: string): SessionRecord | undefined {
        const home = this.homeDir();
        const agent = detectAgentFromPath(filePath, home);
        if (agent === "claude") return parseClaudeSessionFile(filePath);
        if (agent === "grok") return parseGrokSessionFile(filePath);
        if (agent === "antigravity") return parseAgySessionFile(filePath, home);
        if (agent === "codex") return parseCodexSessionFile(filePath);
        return undefined;
    }

    /**
     * Delete a single backing session without crossing agent roots.
     * Refuses shared Antigravity files so one delete never wipes other projects.
     */
    deleteSession(filePath: string): boolean {
        const home = this.homeDir();
        const target = path.resolve(filePath);
        const agent = detectAgentFromPath(target, home);

        if (agent === "claude" || agent === "codex") {
            if (path.extname(target) !== ".jsonl") return false;
            try {
                fs.rmSync(target);
                this.cache.delete(target);
                return true;
            } catch {
                return false;
            }
        }
        if (agent === "grok") {
            const sessionDir = path.dirname(target);
            const grokRoot = path.resolve(home, ".grok", "sessions");
            const rel = path.relative(grokRoot, sessionDir);
            // Must be `<encoded-cwd>/<session-id>`, never the project bucket itself.
            if (!rel || rel.startsWith("..") || rel.split(path.sep).length < 2) {
                return false;
            }
            try {
                fs.rmSync(sessionDir, { recursive: true, force: true });
                this.cache.delete(target);
                return true;
            } catch {
                return false;
            }
        }
        return false;
    }

    watch(workspacePath: string, onChange: () => void): { dispose(): void } {
        const dirs = getAgentSessionDirs(workspacePath, this.homeDir());
        const watchers: fs.FSWatcher[] = [];
        let timer: NodeJS.Timeout | undefined;
        const debounced = () => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(onChange, WATCH_DEBOUNCE_MS);
        };

        tryWatch(dirs.claudeDir, false, debounced, watchers);
        tryWatch(dirs.grokDir, true, debounced, watchers);
        tryWatch(dirs.agyRoot, false, debounced, watchers);
        tryWatch(dirs.codexRoot, true, debounced, watchers);

        return {
            dispose() {
                if (timer) clearTimeout(timer);
                for (const w of watchers) {
                    try {
                        w.close();
                    } catch {
                        /* already closed */
                    }
                }
            },
        };
    }

    clearCache(): void {
        this.cache.clear();
    }
}

function tryWatch(
    dir: string,
    recursive: boolean,
    onChange: () => void,
    sink: fs.FSWatcher[]
): void {
    try {
        sink.push(fs.watch(dir, { recursive }, onChange));
    } catch {
        // Folder missing or watch limit reached — manual refresh still works.
    }
}
