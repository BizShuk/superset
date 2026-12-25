// vscode-bound TreeDataProvider for the Sessions panel.
//
// Two-level tree: local date groups (`YYYY-MM-DD`, collapsed by default),
// then each date's agent sessions for the active workspace `cwd`.

import * as vscode from "vscode";
import { DEFAULT_MAX_AGE_DAYS } from "./agentSources";
import { SessionStore } from "./store";
import { buildSessionRow } from "./treeSpec";
import type { SessionDateGroup, SessionSummary } from "./types";

export const SESSION_CONTEXT_VALUE = "supersetSession";

export {
    SESSION_DOC_SCHEME,
    sessionDocUri,
    sessionPathFromDocUri,
} from "./docUri";

export type SessionsElement =
    | { readonly kind: "date"; readonly group: SessionDateGroup }
    | { readonly kind: "session"; readonly record: SessionSummary }
    | { readonly kind: "empty" };

export class SessionsTreeProvider
    implements vscode.TreeDataProvider<SessionsElement>
{
    private readonly emitter = new vscode.EventEmitter<
        SessionsElement | undefined
    >();
    readonly onDidChangeTreeData = this.emitter.event;

    private watcher?: { dispose(): void };
    private groups: SessionDateGroup[] = [];

    constructor(
        private readonly workspaceFolder: string,
        private readonly store: SessionStore,
        private readonly getMaxAgeDays: () => number = () => DEFAULT_MAX_AGE_DAYS
    ) {}

    start(): void {
        if (this.watcher) return;
        this.reload();
        this.watcher = this.store.watch(this.workspaceFolder, () =>
            this.refresh()
        );
    }

    stop(): void {
        this.watcher?.dispose();
        this.watcher = undefined;
    }

    setVisible(visible: boolean): void {
        if (visible) {
            this.start();
        } else {
            this.stop();
        }
    }

    dispose(): void {
        this.stop();
        this.emitter.dispose();
    }

    refresh(): void {
        this.reload();
        this.emitter.fire(undefined);
    }

    private reload(): void {
        this.groups = this.store.listSessionsByDate(
            this.workspaceFolder,
            this.getMaxAgeDays()
        );
    }

    getTreeItem(element: SessionsElement): vscode.TreeItem {
        if (element.kind === "empty") {
            const days = this.getMaxAgeDays();
            const item = new vscode.TreeItem(
                `尚無最近 ${days} 天的 session 記錄`,
                vscode.TreeItemCollapsibleState.None
            );
            item.description = this.workspaceFolder;
            item.iconPath = new vscode.ThemeIcon("calendar");
            return item;
        }

        if (element.kind === "date") {
            const { dateKey, sessions } = element.group;
            const item = new vscode.TreeItem(
                dateKey,
                vscode.TreeItemCollapsibleState.Collapsed
            );
            item.description = `${sessions.length} session${
                sessions.length === 1 ? "" : "s"
            }`;
            item.iconPath = new vscode.ThemeIcon("calendar");
            return item;
        }

        const spec = buildSessionRow(element.record, Date.now());
        const item = new vscode.TreeItem(
            spec.label,
            vscode.TreeItemCollapsibleState.None
        );
        item.description = spec.description;
        item.tooltip = spec.tooltip;
        item.iconPath = new vscode.ThemeIcon(spec.iconId);
        item.contextValue = SESSION_CONTEXT_VALUE;
        item.command = {
            command: "superset.sessionsOpenSummary",
            title: "Open session summary",
            arguments: [element],
        };
        return item;
    }

    getChildren(element?: SessionsElement): SessionsElement[] {
        if (element?.kind === "date") {
            return element.group.sessions.map((record) => ({
                kind: "session" as const,
                record,
            }));
        }
        if (element) return [];
        if (this.groups.length === 0) return [{ kind: "empty" }];
        return this.groups.map((group) => ({
            kind: "date" as const,
            group,
        }));
    }
}
