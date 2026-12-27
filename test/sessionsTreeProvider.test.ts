import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => {
    class EventEmitter<T> {
        event = vi.fn();
        fire = vi.fn((_value?: T) => undefined);
        dispose = vi.fn();
    }
    class TreeItem {
        description?: string;
        tooltip?: string;
        iconPath?: unknown;
        contextValue?: string;
        command?: unknown;
        constructor(
            readonly label: string,
            readonly collapsibleState: number
        ) {}
    }
    return {
        EventEmitter,
        TreeItem,
        ThemeColor: class ThemeColor {
            constructor(readonly id: string) {}
        },
        ThemeIcon: class ThemeIcon {
            constructor(
                readonly id: string,
                readonly color?: { readonly id: string }
            ) {}
        },
        TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
    };
});

import { encodeClaudeProject } from "../src/sessions/agentSources";
import { SessionsTreeProvider } from "../src/sessions/sessionsTreeProvider";
import { SessionStore } from "../src/sessions/store";

const roots: string[] = [];

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, { recursive: true, force: true });
    }
});

function writeClaudeSession(
    home: string,
    cwd: string,
    id: string,
    iso: string
): void {
    const dir = path.join(home, ".claude", "projects", encodeClaudeProject(cwd));
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${id}.jsonl`);
    writeFileSync(
        file,
        JSON.stringify({
            type: "user",
            sessionId: id,
            cwd,
            timestamp: iso,
            message: { role: "user", content: `Prompt ${id}` },
        }) + "\n"
    );
    const t = new Date(iso);
    utimesSync(file, t, t);
}

describe("SessionsTreeProvider date grouping", () => {
    it("groups sessions by local date with every date collapsed by default", () => {
        const home = mkdtempSync(path.join(tmpdir(), "sessions-tree-"));
        roots.push(home);
        const workspace = "/workspace/demo";
        const now = new Date();
        const today = new Date(now.getTime() - 3_600_000).toISOString();
        const lastWeek = new Date(now.getTime() - 7 * 86_400_000).toISOString();

        writeClaudeSession(home, workspace, "s1", today);
        writeClaudeSession(home, workspace, "s2", today);
        writeClaudeSession(home, workspace, "s3", lastWeek);

        const provider = new SessionsTreeProvider(
            workspace,
            new SessionStore(() => home),
            () => 90
        );
        provider.refresh();
        const groups = provider.getChildren();

        expect(groups.map((e) => e.kind)).toEqual(["date", "date"]);
        for (const group of groups) {
            const item = provider.getTreeItem(group);
            expect(item.collapsibleState).toBe(1); // Collapsed
        }
        expect(provider.getTreeItem(groups[0]!).description).toBe("2 sessions");
        expect(provider.getTreeItem(groups[1]!).description).toBe("1 session");
        expect(provider.getChildren(groups[0]!)).toHaveLength(2);
        const firstSession = provider.getChildren(groups[0]!)[0]!;
        expect(firstSession.kind).toBe("session");
        expect(provider.getTreeItem(firstSession).iconPath).toEqual({
            id: "sparkle",
            color: { id: "charts.orange" },
        });
    });

    it("shows a clean empty state with the active day window", () => {
        const home = mkdtempSync(path.join(tmpdir(), "sessions-tree-empty-"));
        roots.push(home);
        const provider = new SessionsTreeProvider(
            "/workspace/demo",
            new SessionStore(() => home),
            () => 90
        );

        provider.refresh();
        const children = provider.getChildren();
        expect(children).toEqual([{ kind: "empty" }]);
        expect(provider.getTreeItem(children[0]!).label).toContain("90 天");
    });

    it("loads only while visible and retains the last snapshot when hidden", () => {
        const home = mkdtempSync(path.join(tmpdir(), "sessions-visible-"));
        roots.push(home);
        const workspace = "/workspace/visible";
        writeClaudeSession(home, workspace, "v1", new Date().toISOString());

        const provider = new SessionsTreeProvider(
            workspace,
            new SessionStore(() => home),
            () => 90
        );

        expect(provider.getChildren()).toEqual([{ kind: "empty" }]);

        provider.setVisible(true);
        expect(provider.getChildren()[0]!.kind).toBe("date");

        provider.setVisible(false);
        expect(provider.getChildren()[0]!.kind).toBe("date");

        provider.dispose();
    });

    it("switches between date grouping and flat list and sorts by started or last active", () => {
        const home = mkdtempSync(path.join(tmpdir(), "sessions-modes-"));
        roots.push(home);
        const workspace = "/workspace/modes";
        const now = new Date();

        // s1: started 3d ago, active 1h ago
        const dir = path.join(home, ".claude", "projects", encodeClaudeProject(workspace));
        mkdirSync(dir, { recursive: true });
        const s1Start = new Date(now.getTime() - 3 * 86_400_000).toISOString();
        const s1Active = new Date(now.getTime() - 3_600_000).toISOString();
        const f1 = path.join(dir, "s1.jsonl");
        writeFileSync(
            f1,
            [
                JSON.stringify({
                    type: "user",
                    sessionId: "s1",
                    cwd: workspace,
                    timestamp: s1Start,
                    message: { role: "user", content: "s1" },
                }),
                JSON.stringify({
                    type: "assistant",
                    sessionId: "s1",
                    timestamp: s1Active,
                    message: { role: "assistant", content: [{ type: "text", text: "ok" }] },
                }),
            ].join("\n") + "\n"
        );
        utimesSync(f1, new Date(s1Active), new Date(s1Active));

        // s2: started 1d ago, active 1d ago
        const s2Iso = new Date(now.getTime() - 86_400_000).toISOString();
        writeClaudeSession(home, workspace, "s2", s2Iso);

        const provider = new SessionsTreeProvider(
            workspace,
            new SessionStore(() => home),
            () => 90
        );
        provider.refresh();

        // Default: date grouping, lastActive desc -> s1 date group first
        expect(provider.getGroupMode()).toBe("date");
        expect(provider.getSortMode()).toBe("lastActive");
        const defaultGroups = provider.getChildren();
        expect(defaultGroups.map((e) => e.kind)).toEqual(["date", "date"]);
        expect(
            defaultGroups.map((g) => (g.kind === "date" ? g.group.sessions[0]!.meta.session_id : ""))
        ).toEqual(["s1", "s2"]);

        // Switch to flat list (no grouping)
        provider.setGroupMode("none");
        const flatLastActive = provider.getChildren();
        expect(flatLastActive.map((e) => e.kind)).toEqual(["session", "session"]);
        expect(
            flatLastActive.map((e) => (e.kind === "session" ? e.record.meta.session_id : ""))
        ).toEqual(["s1", "s2"]);

        // Switch sort to started desc -> s2 before s1
        provider.setSortMode("started");
        const flatStarted = provider.getChildren();
        expect(
            flatStarted.map((e) => (e.kind === "session" ? e.record.meta.session_id : ""))
        ).toEqual(["s2", "s1"]);

        // Back to date grouping with started sort -> s2 date group first
        provider.setGroupMode("date");
        const startedGroups = provider.getChildren();
        expect(
            startedGroups.map((g) => (g.kind === "date" ? g.group.sessions[0]!.meta.session_id : ""))
        ).toEqual(["s2", "s1"]);
    });
});
