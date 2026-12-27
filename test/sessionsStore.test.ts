import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    utimesSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
    encodeClaudeProject,
    encodeGrokProject,
    formatDateKey,
} from "../src/sessions/agentSources";
import { SessionStore } from "../src/sessions/store";

const roots: string[] = [];

function makeHome(): string {
    const dir = mkdtempSync(path.join(tmpdir(), "superset-sessions-home-"));
    roots.push(dir);
    return dir;
}

function writeWithTime(filePath: string, content: string, iso: string): void {
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, content, "utf8");
    const t = new Date(iso);
    utimesSync(filePath, t, t);
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, { recursive: true, force: true });
    }
});

describe("SessionStore multi-agent reading", () => {
    const cwd = "/Users/dev/projects/demo";
    const nowMs = Date.parse("2026-12-25T12:00:00.000Z");

    it("reads Claude, Grok, Antigravity, and Codex sessions for cwd", () => {
        const home = makeHome();

        // Claude
        const claudeFile = path.join(
            home,
            ".claude",
            "projects",
            encodeClaudeProject(cwd),
            "cl-1.jsonl"
        );
        writeWithTime(
            claudeFile,
            [
                JSON.stringify({
                    type: "user",
                    sessionId: "cl-1",
                    cwd,
                    timestamp: "2026-12-24T09:00:00.000Z",
                    message: { role: "user", content: "Fix sidebar layout" },
                }),
                JSON.stringify({
                    type: "assistant",
                    sessionId: "cl-1",
                    timestamp: "2026-12-24T09:05:00.000Z",
                    message: {
                        role: "assistant",
                        content: [
                            { type: "text", text: "Updated CSS grid." },
                            { type: "tool_use", name: "Edit", input: { file: "a.css" } },
                        ],
                    },
                }),
            ].join("\n") + "\n",
            "2026-12-24T09:05:00.000Z"
        );

        // Grok
        const grokSessionDir = path.join(
            home,
            ".grok",
            "sessions",
            encodeGrokProject(cwd),
            "gr-1"
        );
        writeWithTime(
            path.join(grokSessionDir, "summary.json"),
            JSON.stringify({
                info: { id: "gr-1", cwd },
                generated_title: "Three-node mermaid chart",
                created_at: "2026-12-24T08:00:00.000Z",
                last_active_at: "2026-12-24T08:10:00.000Z",
                num_chat_messages: 3,
            }),
            "2026-12-24T08:10:00.000Z"
        );
        writeWithTime(
            path.join(grokSessionDir, "chat_history.jsonl"),
            [
                JSON.stringify({
                    type: "user",
                    content: [{ type: "text", text: "<rules>x</rules><user_query>Draw chart</user_query>" }],
                }),
                JSON.stringify({
                    type: "assistant",
                    content: [{ type: "text", text: "Here is the chart." }],
                }),
            ].join("\n") + "\n",
            "2026-12-24T08:10:00.000Z"
        );

        // Antigravity (includes one unrelated workspace + one /model command)
        const agyRoot = path.join(home, ".gemini", "antigravity-cli");
        writeWithTime(
            path.join(agyRoot, "history.jsonl"),
            [
                JSON.stringify({
                    display: "/model",
                    timestamp: Date.parse("2026-12-23T10:00:00.000Z"),
                    workspace: cwd,
                    conversationId: "ag-1",
                }),
                JSON.stringify({
                    display: "Remove left TODO view",
                    timestamp: Date.parse("2026-12-23T10:05:00.000Z"),
                    workspace: cwd,
                    conversationId: "ag-1",
                }),
                JSON.stringify({
                    display: "Other repo prompt",
                    timestamp: Date.parse("2026-12-25T10:00:00.000Z"),
                    workspace: "/Users/dev/projects/other",
                    conversationId: "ag-other",
                }),
            ].join("\n") + "\n",
            "2026-12-25T10:00:00.000Z"
        );
        const agyTranscript = path.join(
            agyRoot,
            "brain",
            "ag-1",
            ".system_generated",
            "logs",
            "transcript.jsonl"
        );
        writeWithTime(
            agyTranscript,
            [
                JSON.stringify({
                    type: "USER_INPUT",
                    created_at: "2026-12-23T10:05:00.000Z",
                    content: "<USER_REQUEST>Remove left TODO view</USER_REQUEST>",
                }),
                JSON.stringify({
                    type: "PLANNER_RESPONSE",
                    created_at: "2026-12-23T10:06:00.000Z",
                    content: "Removed cleanly.",
                }),
            ].join("\n") + "\n",
            "2026-12-23T10:06:00.000Z"
        );

        // Codex (one matching cwd, one other cwd)
        const codexMatch = path.join(
            home,
            ".codex",
            "sessions",
            "2026",
            "12",
            "22",
            "rollout-cx-1.jsonl"
        );
        writeWithTime(
            codexMatch,
            [
                JSON.stringify({
                    type: "session_meta",
                    timestamp: "2026-12-22T07:00:00.000Z",
                    payload: { id: "cx-1", cwd },
                }),
                JSON.stringify({
                    type: "response_item",
                    timestamp: "2026-12-22T07:01:00.000Z",
                    payload: {
                        type: "message",
                        role: "user",
                        content: [{ type: "input_text", text: "Add unit tests" }],
                    },
                }),
                JSON.stringify({
                    type: "response_item",
                    timestamp: "2026-12-22T07:02:00.000Z",
                    payload: {
                        type: "message",
                        role: "assistant",
                        content: [{ type: "output_text", text: "Added tests." }],
                    },
                }),
            ].join("\n") + "\n",
            "2026-12-22T07:02:00.000Z"
        );
        writeWithTime(
            path.join(home, ".codex", "sessions", "2026", "12", "22", "rollout-other.jsonl"),
            JSON.stringify({
                type: "session_meta",
                timestamp: "2026-12-22T09:00:00.000Z",
                payload: { id: "cx-other", cwd: "/other" },
            }) + "\n",
            "2026-12-22T09:00:00.000Z"
        );

        const store = new SessionStore(() => home);
        const sessions = store.listSessions(cwd, 90, nowMs);

        expect(sessions.map((s) => `${s.meta.agent}:${s.meta.session_id}`)).toEqual([
            "claude:cl-1",
            "grok:gr-1",
            "antigravity:ag-1",
            "codex:cx-1",
        ]);
        expect(sessions[0]!.meta.title).toBe("Fix sidebar layout");
        expect(sessions[1]!.meta.title).toBe("Three-node mermaid chart");
        expect(sessions[2]!.meta.title).toBe("Remove left TODO view");
        expect(sessions[3]!.meta.title).toBe("Add unit tests");

        // Full markdown-read paths parse turns accurately.
        expect(store.readSession(claudeFile)?.turns[0]?.tools?.[0]?.name).toBe("Edit");
        expect(store.readSession(path.join(grokSessionDir, "chat_history.jsonl"))?.turns[0]?.user).toBe("Draw chart");
        expect(store.readSession(agyTranscript)?.turns[0]?.user).toBe("Remove left TODO view");
        expect(store.readSession(codexMatch)?.turns[0]?.summary).toBe("Added tests.");
    });

    it("filters out sessions older than the default 90-day window and groups by local date", () => {
        const home = makeHome();
        const dir = path.join(home, ".claude", "projects", encodeClaudeProject(cwd));
        const recentIso = new Date(nowMs - 89 * 86_400_000).toISOString();
        const oldIso = new Date(nowMs - 91 * 86_400_000).toISOString();

        writeWithTime(
            path.join(dir, "recent.jsonl"),
            JSON.stringify({
                type: "user",
                sessionId: "recent",
                cwd,
                timestamp: recentIso,
                message: { role: "user", content: "Still inside 90d" },
            }) + "\n",
            recentIso
        );
        writeWithTime(
            path.join(dir, "old.jsonl"),
            JSON.stringify({
                type: "user",
                sessionId: "old",
                cwd,
                timestamp: oldIso,
                message: { role: "user", content: "Expired" },
            }) + "\n",
            oldIso
        );

        const store = new SessionStore(() => home);
        const groups = store.listSessionsByDate(cwd, undefined, nowMs);

        expect(groups).toHaveLength(1);
        expect(groups[0]!.dateKey).toBe(formatDateKey(Date.parse(recentIso)));
        expect(groups[0]!.sessions.map((s) => s.meta.session_id)).toEqual(["recent"]);

        // Increasing maxAgeDays brings the older session back.
        expect(store.listSessions(cwd, 120, nowMs)).toHaveLength(2);
    });

    it("sorts descending by lastActive or started timestamp", () => {
        const home = makeHome();
        const dir = path.join(home, ".claude", "projects", encodeClaudeProject(cwd));

        // Started earlier, active later
        const earlyStartLateActive = path.join(dir, "early-start.jsonl");
        writeWithTime(
            earlyStartLateActive,
            [
                JSON.stringify({
                    type: "user",
                    sessionId: "early-start",
                    cwd,
                    timestamp: "2026-12-20T09:00:00.000Z",
                    message: { role: "user", content: "Started earlier" },
                }),
                JSON.stringify({
                    type: "assistant",
                    sessionId: "early-start",
                    timestamp: "2026-12-24T12:00:00.000Z",
                    message: { role: "assistant", content: [{ type: "text", text: "Active later" }] },
                }),
            ].join("\n") + "\n",
            "2026-12-24T12:00:00.000Z"
        );

        // Started later, active earlier
        const lateStartEarlyActive = path.join(dir, "late-start.jsonl");
        writeWithTime(
            lateStartEarlyActive,
            [
                JSON.stringify({
                    type: "user",
                    sessionId: "late-start",
                    cwd,
                    timestamp: "2026-12-23T09:00:00.000Z",
                    message: { role: "user", content: "Started later" },
                }),
                JSON.stringify({
                    type: "assistant",
                    sessionId: "late-start",
                    timestamp: "2026-12-23T10:00:00.000Z",
                    message: { role: "assistant", content: [{ type: "text", text: "Active earlier" }] },
                }),
            ].join("\n") + "\n",
            "2026-12-23T10:00:00.000Z"
        );

        const store = new SessionStore(() => home);

        expect(
            store.listSessions(cwd, 90, nowMs, "lastActive").map((s) => s.meta.session_id)
        ).toEqual(["early-start", "late-start"]);

        expect(
            store.listSessions(cwd, 90, nowMs, "started").map((s) => s.meta.session_id)
        ).toEqual(["late-start", "early-start"]);

        const byStartedDate = store.listSessionsByDate(cwd, 90, nowMs, "started");
        expect(byStartedDate.map((g) => g.sessions[0]!.meta.session_id)).toEqual([
            "late-start",
            "early-start",
        ]);
        expect(byStartedDate[0]!.dateKey).toBe(
            formatDateKey(Date.parse("2026-12-23T09:00:00.000Z"))
        );
        expect(byStartedDate[1]!.dateKey).toBe(
            formatDateKey(Date.parse("2026-12-20T09:00:00.000Z"))
        );
    });

    it("deletes Claude/Codex files and Grok session dirs safely while refusing Antigravity", () => {
        const home = makeHome();
        const store = new SessionStore(() => home);

        const claudeFile = path.join(home, ".claude", "projects", encodeClaudeProject(cwd), "c.jsonl");
        writeWithTime(claudeFile, "{}\n", "2026-12-24T00:00:00.000Z");
        expect(store.deleteSession(claudeFile)).toBe(true);
        expect(existsSync(claudeFile)).toBe(false);

        const grokDir = path.join(home, ".grok", "sessions", encodeGrokProject(cwd), "g-1");
        const grokChat = path.join(grokDir, "chat_history.jsonl");
        writeWithTime(grokChat, "{}\n", "2026-12-24T00:00:00.000Z");
        expect(store.deleteSession(grokChat)).toBe(true);
        expect(existsSync(grokDir)).toBe(false);

        // Must never delete project-level prompt_history.jsonl
        const grokHistory = path.join(home, ".grok", "sessions", encodeGrokProject(cwd), "prompt_history.jsonl");
        writeWithTime(grokHistory, "{}\n", "2026-12-24T00:00:00.000Z");
        expect(store.deleteSession(grokHistory)).toBe(false);
        expect(existsSync(grokHistory)).toBe(true);

        // Must refuse shared Antigravity files
        const agyHistory = path.join(home, ".gemini", "antigravity-cli", "history.jsonl");
        writeWithTime(agyHistory, "{}\n", "2026-12-24T00:00:00.000Z");
        expect(store.deleteSession(agyHistory)).toBe(false);
        expect(existsSync(agyHistory)).toBe(true);
    });
});
