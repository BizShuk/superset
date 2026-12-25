// Pure filesystem readers for each agent CLI's native session folder.
// No `vscode` import so every parser can be unit-tested against temp dirs.

import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import type {
    SessionAgent,
    SessionRecord,
    SessionSummary,
    SessionToolCall,
    SessionTurn,
} from "./types";

export const DEFAULT_MAX_AGE_DAYS = 90;
const MS_PER_DAY = 86_400_000;
const MAX_TITLE_CHARS = 80;
const MAX_TEXT_CHARS = 1_600;

export function maxAgeCutoffMs(
    nowMs: number,
    maxAgeDays: number = DEFAULT_MAX_AGE_DAYS
): number {
    const days = Number.isFinite(maxAgeDays) && maxAgeDays > 0
        ? maxAgeDays
        : DEFAULT_MAX_AGE_DAYS;
    return nowMs - days * MS_PER_DAY;
}

export function encodeClaudeProject(cwd: string): string {
    return path.resolve(cwd).replace(/[^a-zA-Z0-9-]/g, "-");
}

export function encodeGrokProject(cwd: string): string {
    return encodeURIComponent(path.resolve(cwd));
}

export interface AgentSessionDirs {
    readonly claudeDir: string;
    readonly grokDir: string;
    readonly agyRoot: string;
    readonly codexRoot: string;
}

export function getAgentSessionDirs(
    cwd: string,
    homeDir: string = os.homedir()
): AgentSessionDirs {
    return {
        claudeDir: path.join(homeDir, ".claude", "projects", encodeClaudeProject(cwd)),
        grokDir: path.join(homeDir, ".grok", "sessions", encodeGrokProject(cwd)),
        agyRoot: path.join(homeDir, ".gemini", "antigravity-cli"),
        codexRoot: path.join(homeDir, ".codex", "sessions"),
    };
}

/** Local `YYYY-MM-DD` date key used to bucket sessions by calendar day. */
export function formatDateKey(epochMs: number): string {
    const d = new Date(epochMs);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
}

export function detectAgentFromPath(
    filePath: string,
    homeDir: string = os.homedir()
): SessionAgent | undefined {
    const norm = path.resolve(filePath);
    const claudeRoot = path.resolve(homeDir, ".claude", "projects") + path.sep;
    if (norm.startsWith(claudeRoot)) return "claude";
    const grokRoot = path.resolve(homeDir, ".grok", "sessions") + path.sep;
    if (norm.startsWith(grokRoot)) return "grok";
    const agyRoot = path.resolve(homeDir, ".gemini", "antigravity-cli") + path.sep;
    if (norm.startsWith(agyRoot)) return "antigravity";
    const codexRoot = path.resolve(homeDir, ".codex", "sessions") + path.sep;
    if (norm.startsWith(codexRoot)) return "codex";
    return undefined;
}

function sameWorkspace(a: string | undefined, b: string): boolean {
    if (!a) return false;
    return path.resolve(a) === path.resolve(b);
}

function parseIsoMs(iso: unknown): number | undefined {
    if (typeof iso !== "string") return undefined;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : undefined;
}

function clipText(raw: string, maxChars: number): string {
    const s = raw.trim();
    return s.length <= maxChars ? s : `${s.slice(0, maxChars)}…`;
}

function cleanTitle(raw: string, fallback: string): string {
    if (!raw) return fallback;
    let text = raw;
    const userQuery = text.match(/<user_query>([\s\S]*?)<\/user_query>/i);
    if (userQuery?.[1]) {
        text = userQuery[1];
    }
    const userRequest = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
    if (userRequest?.[1]) {
        text = userRequest[1];
    }
    text = text
        .replace(/<pasted_content[^>]*>([\s\S]*?)<\/pasted_content>/gi, "$1")
        .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "")
        .replace(/<[^>]+>/g, " ")
        .replace(/[─━═]+/g, " ")
        .replace(/^\s*>\s*/gm, "")
        .replace(/\s+/g, " ")
        .trim();
    if (!text) return fallback;
    return text.length <= MAX_TITLE_CHARS
        ? text
        : `${text.slice(0, MAX_TITLE_CHARS)}…`;
}

function extractTextFromBlocks(content: unknown): string {
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return "";
    const parts: string[] = [];
    for (const block of content) {
        if (typeof block === "string") {
            parts.push(block);
        } else if (
            block &&
            typeof block === "object" &&
            ["text", "input_text", "output_text"].includes(
                (block as { type?: string }).type ?? ""
            ) &&
            typeof (block as { text?: unknown }).text === "string"
        ) {
            parts.push((block as { text: string }).text);
        }
    }
    return parts.join("\n").trim();
}

function isToolResultOnly(content: unknown): boolean {
    if (!Array.isArray(content) || content.length === 0) return false;
    return content.every(
        (b) =>
            b &&
            typeof b === "object" &&
            (b as { type?: string }).type === "tool_result"
    );
}

function safeStat(filePath: string): fs.Stats | undefined {
    try {
        return fs.statSync(filePath);
    } catch {
        return undefined;
    }
}

function safeReadUtf8(filePath: string): string | undefined {
    try {
        return fs.readFileSync(filePath, "utf8");
    } catch {
        return undefined;
    }
}

function toSummary(record: SessionRecord): SessionSummary {
    return {
        meta: record.meta,
        turnCount: record.turns.length,
        filePath: record.filePath,
        sizeBytes: record.sizeBytes,
        lastActiveMs: record.lastActiveMs,
        malformedLines: record.malformedLines,
    };
}

// ── Claude Code (`~/.claude/projects/<encoded-cwd>/*.jsonl`) ──────────

export function listClaudeSessions(
    cwd: string,
    cutoffMs: number,
    homeDir: string = os.homedir(),
    readCached?: (filePath: string, size: number, mtime: number) => SessionSummary | undefined,
    remember?: (filePath: string, size: number, mtime: number, summary: SessionSummary) => void
): SessionSummary[] {
    const dir = getAgentSessionDirs(cwd, homeDir).claudeDir;
    let names: string[];
    try {
        names = fs.readdirSync(dir);
    } catch {
        return [];
    }

    const out: SessionSummary[] = [];
    for (const name of names) {
        if (!name.endsWith(".jsonl") || name.startsWith(".")) continue;
        const filePath = path.join(dir, name);
        const stat = safeStat(filePath);
        if (!stat?.isFile()) continue;
        if (stat.mtimeMs < cutoffMs) continue;

        let summary = readCached?.(filePath, stat.size, stat.mtimeMs);
        if (!summary) {
            const record = parseClaudeSessionFile(filePath, cwd, stat);
            if (!record) continue;
            summary = toSummary(record);
            remember?.(filePath, stat.size, stat.mtimeMs, summary);
        }
        if (summary.lastActiveMs >= cutoffMs) {
            out.push(summary);
        }
    }
    return out;
}

export function parseClaudeSessionFile(
    filePath: string,
    workspaceHint?: string,
    stat?: fs.Stats
): SessionRecord | undefined {
    const st = stat ?? safeStat(filePath);
    const text = safeReadUtf8(filePath);
    if (!st || text === undefined) return undefined;

    const lines = text.split("\n").filter((l) => l.trim().length > 0);
    const fallbackId = path.basename(filePath, ".jsonl");
    let sessionId = fallbackId;
    let workspacePath = workspaceHint ?? "";
    let customTitle = "";
    let firstUserText = "";
    let firstMs: number | undefined;
    let lastMs: number | undefined;
    let malformedLines = 0;

    const turns: SessionTurn[] = [];
    let currentTurn: {
        user: string;
        at: string;
        assistantTexts: string[];
        tools: SessionToolCall[];
    } | undefined;

    const flushTurn = () => {
        if (!currentTurn) return;
        turns.push({
            type: "turn",
            index: turns.length + 1,
            event: "Claude",
            user: clipText(currentTurn.user, MAX_TEXT_CHARS),
            summary: clipText(currentTurn.assistantTexts.join("\n\n"), MAX_TEXT_CHARS),
            source: "native",
            status: "ok",
            at: currentTurn.at,
            tools: currentTurn.tools.length > 0 ? currentTurn.tools : undefined,
        });
        currentTurn = undefined;
    };

    for (const line of lines) {
        let obj: Record<string, unknown>;
        try {
            obj = JSON.parse(line) as Record<string, unknown>;
        } catch {
            malformedLines++;
            continue;
        }
        if (typeof obj.sessionId === "string" && obj.sessionId) {
            sessionId = obj.sessionId;
        }
        if (!workspacePath && typeof obj.cwd === "string" && obj.cwd) {
            workspacePath = obj.cwd;
        }
        const tsMs = parseIsoMs(obj.timestamp);
        if (tsMs !== undefined) {
            if (firstMs === undefined || tsMs < firstMs) firstMs = tsMs;
            if (lastMs === undefined || tsMs > lastMs) lastMs = tsMs;
        }

        const type = obj.type;
        if (type === "custom-title" && typeof obj.customTitle === "string") {
            customTitle = obj.customTitle;
            continue;
        }
        if (type === "summary" && !customTitle && typeof obj.summary === "string") {
            customTitle = obj.summary;
            continue;
        }
        if (type === "user" && !obj.isMeta && !obj.isSidechain) {
            const msg = obj.message as { content?: unknown } | undefined;
            if (isToolResultOnly(msg?.content)) continue;
            const userText = extractTextFromBlocks(msg?.content);
            if (!userText) continue;
            if (!firstUserText) firstUserText = userText;
            flushTurn();
            currentTurn = {
                user: userText,
                at:
                    typeof obj.timestamp === "string"
                        ? obj.timestamp
                        : new Date(st.mtimeMs).toISOString(),
                assistantTexts: [],
                tools: [],
            };
            continue;
        }
        if (type === "assistant" && currentTurn && !obj.isSidechain) {
            const msg = obj.message as { content?: unknown } | undefined;
            if (Array.isArray(msg?.content)) {
                for (const block of msg.content) {
                    if (!block || typeof block !== "object") continue;
                    const b = block as Record<string, unknown>;
                    if (b.type === "text" && typeof b.text === "string" && b.text.trim()) {
                        currentTurn.assistantTexts.push(b.text.trim());
                    } else if (b.type === "tool_use" && typeof b.name === "string") {
                        currentTurn.tools.push({
                            name: b.name,
                            input: b.input ? JSON.stringify(b.input) : undefined,
                            status: "ok",
                        });
                    }
                }
            }
        }
    }
    flushTurn();

    const lastActiveMs = lastMs ?? st.mtimeMs;
    const createdAt = new Date(firstMs ?? lastActiveMs).toISOString();
    return {
        meta: {
            type: "meta",
            agent: "claude",
            session_id: sessionId,
            workspace_path: workspacePath,
            title: cleanTitle(customTitle || firstUserText, fallbackId),
            resume: {
                kind: "terminal",
                command: `claude --resume ${sessionId}`,
                cwd: workspacePath,
            },
            created_at: createdAt,
        },
        turns,
        filePath,
        sizeBytes: st.size,
        lastActiveMs,
        malformedLines,
    };
}

// ── Grok (`~/.grok/sessions/<encodeURIComponent(cwd)>/<id>/`) ────────

interface GrokSummaryJson {
    readonly info?: { readonly id?: string; readonly cwd?: string };
    readonly generated_title?: string;
    readonly session_summary?: string;
    readonly created_at?: string;
    readonly updated_at?: string;
    readonly last_active_at?: string;
    readonly num_chat_messages?: number;
    readonly num_messages?: number;
}

export function listGrokSessions(
    cwd: string,
    cutoffMs: number,
    homeDir: string = os.homedir(),
    readCached?: (filePath: string, size: number, mtime: number) => SessionSummary | undefined,
    remember?: (filePath: string, size: number, mtime: number, summary: SessionSummary) => void
): SessionSummary[] {
    const dir = getAgentSessionDirs(cwd, homeDir).grokDir;
    let entries: fs.Dirent[];
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return [];
    }

    const out: SessionSummary[] = [];
    for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
        const sessionDir = path.join(dir, entry.name);
        const summaryPath = path.join(sessionDir, "summary.json");
        const chatPath = path.join(sessionDir, "chat_history.jsonl");
        const summaryStat = safeStat(summaryPath);
        const chatStat = safeStat(chatPath);
        if (!summaryStat && !chatStat) continue;

        const backingPath = chatStat ? chatPath : summaryPath;
        const cacheStat = summaryStat ?? chatStat!;
        const sizeBytes = (chatStat?.size ?? 0) || cacheStat.size;

        let summary = readCached?.(backingPath, sizeBytes, cacheStat.mtimeMs);
        if (!summary) {
            summary = buildGrokSummary(
                entry.name,
                sessionDir,
                backingPath,
                summaryPath,
                sizeBytes,
                cacheStat.mtimeMs,
                cwd
            );
            if (!summary) continue;
            remember?.(backingPath, sizeBytes, cacheStat.mtimeMs, summary);
        }
        if (summary.lastActiveMs >= cutoffMs) {
            out.push(summary);
        }
    }
    return out;
}

function buildGrokSummary(
    dirName: string,
    _sessionDir: string,
    backingPath: string,
    summaryPath: string,
    sizeBytes: number,
    fallbackMtimeMs: number,
    workspaceHint: string
): SessionSummary | undefined {
    let raw: GrokSummaryJson | undefined;
    const text = safeReadUtf8(summaryPath);
    if (text) {
        try {
            raw = JSON.parse(text) as GrokSummaryJson;
        } catch {
            // Fall through to folder-name metadata.
        }
    }
    const id = raw?.info?.id || dirName;
    const workspacePath = raw?.info?.cwd || workspaceHint;
    const lastActiveMs =
        parseIsoMs(raw?.last_active_at) ??
        parseIsoMs(raw?.updated_at) ??
        parseIsoMs(raw?.created_at) ??
        fallbackMtimeMs;
    const createdAt = raw?.created_at || new Date(lastActiveMs).toISOString();
    const title = cleanTitle(
        raw?.generated_title || raw?.session_summary || "",
        id
    );
    const turnCount = raw?.num_chat_messages ?? raw?.num_messages ?? 0;

    return {
        meta: {
            type: "meta",
            agent: "grok",
            session_id: id,
            workspace_path: workspacePath,
            title,
            resume: {
                kind: "terminal",
                command: `grok --resume ${id}`,
                cwd: workspacePath,
            },
            created_at: createdAt,
        },
        turnCount,
        filePath: backingPath,
        sizeBytes,
        lastActiveMs,
        malformedLines: 0,
    };
}

export function parseGrokSessionFile(filePath: string): SessionRecord | undefined {
    const sessionDir = path.dirname(filePath);
    const summaryPath = path.join(sessionDir, "summary.json");
    const chatPath = path.join(sessionDir, "chat_history.jsonl");
    const chatStat = safeStat(chatPath);
    const summaryStat = safeStat(summaryPath);
    if (!chatStat && !summaryStat) return undefined;

    const summary = buildGrokSummary(
        path.basename(sessionDir),
        sessionDir,
        chatStat ? chatPath : summaryPath,
        summaryPath,
        chatStat?.size ?? summaryStat!.size,
        (summaryStat ?? chatStat!).mtimeMs,
        ""
    );
    if (!summary) return undefined;

    const turns: SessionTurn[] = [];
    let malformedLines = 0;
    const chatText = safeReadUtf8(chatPath);
    if (chatText) {
        let currentTurn: {
            user: string;
            assistantTexts: string[];
            tools: SessionToolCall[];
        } | undefined;
        const flush = () => {
            if (!currentTurn) return;
            turns.push({
                type: "turn",
                index: turns.length + 1,
                event: "Grok",
                user: clipText(currentTurn.user, MAX_TEXT_CHARS),
                summary: clipText(currentTurn.assistantTexts.join("\n\n"), MAX_TEXT_CHARS),
                source: "native",
                status: "ok",
                at: new Date(summary.lastActiveMs).toISOString(),
                tools: currentTurn.tools.length > 0 ? currentTurn.tools : undefined,
            });
            currentTurn = undefined;
        };

        for (const line of chatText.split("\n")) {
            if (!line.trim()) continue;
            let obj: Record<string, unknown>;
            try {
                obj = JSON.parse(line) as Record<string, unknown>;
            } catch {
                malformedLines++;
                continue;
            }
            if (obj.type === "user") {
                const rawUser = extractTextFromBlocks(obj.content);
                const userMatch = rawUser.match(/<user_query>([\s\S]*?)<\/user_query>/i);
                const userText = (userMatch?.[1] ?? rawUser).trim();
                if (!userText) continue;
                flush();
                currentTurn = { user: userText, assistantTexts: [], tools: [] };
            } else if (obj.type === "assistant" && currentTurn) {
                const assistantText = extractTextFromBlocks(obj.content);
                if (assistantText) currentTurn.assistantTexts.push(assistantText);
                if (Array.isArray(obj.tool_calls)) {
                    for (const tc of obj.tool_calls) {
                        if (!tc || typeof tc !== "object") continue;
                        const t = tc as { name?: string; function?: { name?: string; arguments?: string } };
                        const name = t.name || t.function?.name;
                        if (name) {
                            currentTurn.tools.push({
                                name,
                                input: t.function?.arguments,
                                status: "ok",
                            });
                        }
                    }
                }
            }
        }
        flush();
    }

    return {
        meta: summary.meta,
        turns,
        filePath: summary.filePath,
        sizeBytes: summary.sizeBytes,
        lastActiveMs: summary.lastActiveMs,
        malformedLines,
    };
}

// ── Antigravity (`~/.gemini/antigravity-cli/`) ────────────────────────

interface AgyHistoryEntry {
    readonly display?: string;
    readonly timestamp?: number;
    readonly workspace?: string;
    readonly conversationId?: string;
}

interface AgyConversationIndex {
    readonly id: string;
    readonly workspace: string;
    readonly prompts: string[];
    readonly firstMs: number;
    readonly lastMs: number;
}

function readAgyHistoryIndex(
    agyRoot: string,
    cwdFilter?: string
): Map<string, AgyConversationIndex> {
    const out = new Map<string, AgyConversationIndex>();
    const text = safeReadUtf8(path.join(agyRoot, "history.jsonl"));
    if (!text) return out;

    for (const line of text.split("\n")) {
        if (!line.trim()) continue;
        let obj: AgyHistoryEntry;
        try {
            obj = JSON.parse(line) as AgyHistoryEntry;
        } catch {
            continue;
        }
        if (!obj.conversationId || typeof obj.conversationId !== "string") continue;
        if (cwdFilter && !sameWorkspace(obj.workspace, cwdFilter)) continue;

        const ts = typeof obj.timestamp === "number" && Number.isFinite(obj.timestamp)
            ? obj.timestamp
            : 0;
        const prompt = typeof obj.display === "string" ? obj.display.trim() : "";
        const existing = out.get(obj.conversationId);
        if (!existing) {
            out.set(obj.conversationId, {
                id: obj.conversationId,
                workspace: obj.workspace ?? cwdFilter ?? "",
                prompts: prompt ? [prompt] : [],
                firstMs: ts,
                lastMs: ts,
            });
        } else {
            if (prompt) existing.prompts.push(prompt);
            if (ts > 0 && (existing.firstMs === 0 || ts < existing.firstMs)) {
                (existing as { firstMs: number }).firstMs = ts;
            }
            if (ts > existing.lastMs) {
                (existing as { lastMs: number }).lastMs = ts;
            }
        }
    }
    return out;
}

function pickAgyTitle(prompts: readonly string[], fallback: string): string {
    const meaningful = prompts.find((p) => !p.startsWith("/"));
    return cleanTitle(meaningful || prompts[0] || "", fallback);
}

export function listAgySessions(
    cwd: string,
    cutoffMs: number,
    homeDir: string = os.homedir()
): SessionSummary[] {
    const agyRoot = getAgentSessionDirs(cwd, homeDir).agyRoot;
    const index = readAgyHistoryIndex(agyRoot, cwd);
    const out: SessionSummary[] = [];

    for (const conv of index.values()) {
        const transcriptPath = path.join(
            agyRoot,
            "brain",
            conv.id,
            ".system_generated",
            "logs",
            "transcript.jsonl"
        );
        const transcriptStat = safeStat(transcriptPath);
        const filePath = transcriptStat
            ? transcriptPath
            : path.join(agyRoot, "conversations", `${conv.id}.db`);
        const lastActiveMs = Math.max(conv.lastMs, transcriptStat?.mtimeMs ?? 0);
        if (lastActiveMs < cutoffMs) continue;

        const sizeBytes = transcriptStat?.size ?? safeStat(filePath)?.size ?? 0;
        out.push({
            meta: {
                type: "meta",
                agent: "antigravity",
                session_id: conv.id,
                workspace_path: conv.workspace,
                title: pickAgyTitle(conv.prompts, conv.id),
                resume: {
                    kind: "terminal",
                    command: `agy --resume ${conv.id}`,
                    cwd: conv.workspace,
                },
                created_at: new Date(conv.firstMs || lastActiveMs).toISOString(),
            },
            turnCount: conv.prompts.filter((p) => !p.startsWith("/")).length || conv.prompts.length,
            filePath,
            sizeBytes,
            lastActiveMs,
            malformedLines: 0,
        });
    }
    return out;
}

export function parseAgySessionFile(
    filePath: string,
    homeDir: string = os.homedir()
): SessionRecord | undefined {
    const agyRoot = path.join(homeDir, ".gemini", "antigravity-cli");
    const isTranscript = filePath.endsWith("transcript.jsonl");
    const convId = isTranscript
        ? path.basename(path.dirname(path.dirname(path.dirname(filePath))))
        : path.basename(filePath, ".db");
    const index = readAgyHistoryIndex(agyRoot);
    const conv = index.get(convId);

    const turns: SessionTurn[] = [];
    let malformedLines = 0;
    let firstMs = conv?.firstMs || 0;
    let lastMs = conv?.lastMs || 0;

    if (isTranscript) {
        const text = safeReadUtf8(filePath);
        if (text) {
            let currentTurn: {
                user: string;
                at: string;
                assistantTexts: string[];
                tools: SessionToolCall[];
            } | undefined;
            const flush = () => {
                if (!currentTurn) return;
                turns.push({
                    type: "turn",
                    index: turns.length + 1,
                    event: "Antigravity",
                    user: clipText(currentTurn.user, MAX_TEXT_CHARS),
                    summary: clipText(currentTurn.assistantTexts.join("\n\n"), MAX_TEXT_CHARS),
                    source: "native",
                    status: "ok",
                    at: currentTurn.at,
                    tools: currentTurn.tools.length > 0 ? currentTurn.tools : undefined,
                });
                currentTurn = undefined;
            };

            for (const line of text.split("\n")) {
                if (!line.trim()) continue;
                let obj: Record<string, unknown>;
                try {
                    obj = JSON.parse(line) as Record<string, unknown>;
                } catch {
                    malformedLines++;
                    continue;
                }
                const tsMs = parseIsoMs(obj.created_at);
                if (tsMs !== undefined) {
                    if (firstMs === 0 || tsMs < firstMs) firstMs = tsMs;
                    if (tsMs > lastMs) lastMs = tsMs;
                }
                if (obj.type === "USER_INPUT" && typeof obj.content === "string") {
                    flush();
                    const req = obj.content.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
                    const userText = (req?.[1] ?? obj.content).trim();
                    currentTurn = {
                        user: userText,
                        at: typeof obj.created_at === "string"
                            ? obj.created_at
                            : new Date(lastMs || Date.now()).toISOString(),
                        assistantTexts: [],
                        tools: [],
                    };
                } else if (obj.type === "PLANNER_RESPONSE" && currentTurn) {
                    if (typeof obj.content === "string" && obj.content.trim()) {
                        currentTurn.assistantTexts.push(obj.content.trim());
                    }
                    if (Array.isArray(obj.tool_calls)) {
                        for (const tc of obj.tool_calls) {
                            if (!tc || typeof tc !== "object") continue;
                            const t = tc as { name?: string; args?: unknown };
                            if (t.name) {
                                currentTurn.tools.push({
                                    name: t.name,
                                    input: t.args ? JSON.stringify(t.args) : undefined,
                                    status: "ok",
                                });
                            }
                        }
                    }
                }
            }
            flush();
        }
    } else if (conv) {
        for (let i = 0; i < conv.prompts.length; i++) {
            turns.push({
                type: "turn",
                index: i + 1,
                event: "Antigravity",
                user: clipText(conv.prompts[i]!, MAX_TEXT_CHARS),
                summary: "",
                source: "native",
                status: "ok",
                at: new Date(conv.lastMs || Date.now()).toISOString(),
            });
        }
    } else {
        return undefined;
    }

    const st = safeStat(filePath);
    const lastActiveMs = lastMs || st?.mtimeMs || Date.now();
    const workspacePath = conv?.workspace ?? "";
    const title = conv
        ? pickAgyTitle(conv.prompts, convId)
        : cleanTitle(turns[0]?.user ?? "", convId);

    return {
        meta: {
            type: "meta",
            agent: "antigravity",
            session_id: convId,
            workspace_path: workspacePath,
            title,
            resume: {
                kind: "terminal",
                command: `agy --resume ${convId}`,
                cwd: workspacePath,
            },
            created_at: new Date(firstMs || lastActiveMs).toISOString(),
        },
        turns,
        filePath,
        sizeBytes: st?.size ?? 0,
        lastActiveMs,
        malformedLines,
    };
}

// ── Codex (`~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`) ────────────

function collectCodexFiles(
    root: string,
    cutoffMs: number,
    out: string[]
): void {
    let entries: fs.Dirent[];
    try {
        entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
        return;
    }
    for (const entry of entries) {
        const full = path.join(root, entry.name);
        if (entry.isDirectory()) {
            collectCodexFiles(full, cutoffMs, out);
        } else if (entry.name.endsWith(".jsonl")) {
            const st = safeStat(full);
            if (st && st.mtimeMs >= cutoffMs) {
                out.push(full);
            }
        }
    }
}

export function listCodexSessions(
    cwd: string,
    cutoffMs: number,
    homeDir: string = os.homedir(),
    readCached?: (filePath: string, size: number, mtime: number) => SessionSummary | undefined,
    remember?: (filePath: string, size: number, mtime: number, summary: SessionSummary) => void
): SessionSummary[] {
    const codexRoot = getAgentSessionDirs(cwd, homeDir).codexRoot;
    const files: string[] = [];
    collectCodexFiles(codexRoot, cutoffMs, files);

    const out: SessionSummary[] = [];
    for (const filePath of files) {
        const st = safeStat(filePath);
        if (!st) continue;
        let summary = readCached?.(filePath, st.size, st.mtimeMs);
        if (!summary) {
            const record = parseCodexSessionFile(filePath, st);
            if (!record) continue;
            summary = toSummary(record);
            remember?.(filePath, st.size, st.mtimeMs, summary);
        }
        if (
            sameWorkspace(summary.meta.workspace_path, cwd) &&
            summary.lastActiveMs >= cutoffMs
        ) {
            out.push(summary);
        }
    }
    return out;
}

export function parseCodexSessionFile(
    filePath: string,
    stat?: fs.Stats
): SessionRecord | undefined {
    const st = stat ?? safeStat(filePath);
    const text = safeReadUtf8(filePath);
    if (!st || text === undefined) return undefined;

    const fallbackId = path.basename(filePath, ".jsonl");
    let sessionId = fallbackId;
    let workspacePath = "";
    let firstMs: number | undefined;
    let lastMs: number | undefined;
    let malformedLines = 0;

    const turns: SessionTurn[] = [];
    let currentTurn: {
        user: string;
        at: string;
        assistantTexts: string[];
    } | undefined;

    const flush = () => {
        if (!currentTurn) return;
        turns.push({
            type: "turn",
            index: turns.length + 1,
            event: "Codex",
            user: clipText(currentTurn.user, MAX_TEXT_CHARS),
            summary: clipText(currentTurn.assistantTexts.join("\n\n"), MAX_TEXT_CHARS),
            source: "native",
            status: "ok",
            at: currentTurn.at,
        });
        currentTurn = undefined;
    };

    for (const line of text.split("\n")) {
        if (!line.trim()) continue;
        let obj: Record<string, unknown>;
        try {
            obj = JSON.parse(line) as Record<string, unknown>;
        } catch {
            malformedLines++;
            continue;
        }
        const tsMs = parseIsoMs(obj.timestamp);
        if (tsMs !== undefined) {
            if (firstMs === undefined || tsMs < firstMs) firstMs = tsMs;
            if (lastMs === undefined || tsMs > lastMs) lastMs = tsMs;
        }
        const payload = obj.payload as Record<string, unknown> | undefined;
        if (obj.type === "session_meta" && payload) {
            if (typeof payload.id === "string") sessionId = payload.id;
            if (typeof payload.cwd === "string") workspacePath = payload.cwd;
            continue;
        }
        if (obj.type === "response_item" && payload?.type === "message") {
            const role = payload.role;
            const msgText = extractTextFromBlocks(payload.content);
            if (!msgText) continue;
            if (role === "user") {
                flush();
                currentTurn = {
                    user: msgText,
                    at:
                        typeof obj.timestamp === "string"
                            ? obj.timestamp
                            : new Date(st.mtimeMs).toISOString(),
                    assistantTexts: [],
                };
            } else if (role === "assistant" && currentTurn) {
                currentTurn.assistantTexts.push(msgText);
            }
        }
    }
    flush();

    const lastActiveMs = lastMs ?? st.mtimeMs;
    return {
        meta: {
            type: "meta",
            agent: "codex",
            session_id: sessionId,
            workspace_path: workspacePath,
            title: cleanTitle(turns[0]?.user ?? "", fallbackId),
            resume: {
                kind: "terminal",
                command: `codex resume ${sessionId}`,
                cwd: workspacePath,
            },
            created_at: new Date(firstMs ?? lastActiveMs).toISOString(),
        },
        turns,
        filePath,
        sizeBytes: st.size,
        lastActiveMs,
        malformedLines,
    };
}
