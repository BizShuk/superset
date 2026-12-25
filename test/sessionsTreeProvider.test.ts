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
        ThemeIcon: class ThemeIcon {
            constructor(readonly id: string) {}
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
        expect(provider.getChildren(groups[0]!)[0]!.kind).toBe("session");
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
});
