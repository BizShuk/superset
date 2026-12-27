// Domain types for the Sessions panel — unified read-only model parsed
// directly from each local agent CLI's native session folder (filtered by
// the active project's cwd).

export type SessionAgent = "claude" | "codex" | "grok" | "antigravity";

export type SessionGroupMode = "date" | "none";
export type SessionSortMode = "lastActive" | "started";

/** How to resume a session in a terminal. */
export interface SessionResume {
    readonly kind: string; // "terminal"
    readonly command: string;
    readonly cwd: string;
}

/** Unified metadata shared by every supported agent session. */
export interface SessionMeta {
    readonly type: "meta";
    readonly agent: SessionAgent;
    readonly session_id: string;
    readonly workspace_path: string;
    readonly title: string;
    readonly resume?: SessionResume;
    readonly created_at: string;
}

/** Optional per-turn tool invocation shown under a round in Markdown preview. */
export interface SessionToolCall {
    readonly name: string;
    readonly input?: string;
    readonly result?: string;
    readonly status?: string; // ok | error
    readonly duration_ms?: number;
}

/** One user prompt / assistant response round. */
export interface SessionTurn {
    readonly type: "turn";
    readonly index: number;
    readonly event: string;
    readonly user: string;
    readonly summary: string;
    readonly source: string; // native
    readonly status: string; // ok | error
    readonly at: string;
    readonly tools?: readonly SessionToolCall[];
}

/** Sessions grouped under one local calendar date (`YYYY-MM-DD`). */
export interface SessionDateGroup {
    /** Local calendar date key, e.g. `2026-12-25`. */
    readonly dateKey: string;
    /** Sessions active on that date, newest first. */
    readonly sessions: readonly SessionSummary[];
}

/**
 * Lightweight summary retained in cache for Tree View rows. Full turns are
 * parsed on demand by the Markdown preview renderer and never cached.
 */
export interface SessionSummary {
    readonly meta: SessionMeta;
    readonly turnCount: number;
    /** Backing file path on disk (opened by Open Source and preview URI). */
    readonly filePath: string;
    readonly sizeBytes: number;
    /** Last known session activity timestamp in epoch milliseconds. */
    readonly lastActiveMs: number;
    /** Lines skipped due to parse failure. */
    readonly malformedLines: number;
}

export interface SessionRecord {
    readonly meta: SessionMeta;
    readonly turns: readonly SessionTurn[];
    readonly filePath: string;
    readonly sizeBytes: number;
    readonly lastActiveMs: number;
    readonly malformedLines: number;
}
