// Sessions feature — reads each local agent CLI's native session folder
// directly (filtered by the active workspace `cwd`), grouped and collapsed
// by date within a configurable day window (default 90 days).

import * as vscode from "vscode";
import type { PluginContext } from "../plugin";
import { registerViewVisibility } from "../plugin/viewVisibility";
import { DEFAULT_MAX_AGE_DAYS } from "./agentSources";
import { ensureMarkdownDocument } from "./openSummary";
import { SessionStore } from "./store";
import { summarizeSessionWithCli } from "./summarize";
import {
    SESSION_DOC_SCHEME,
    sessionDocUri,
    SessionsTreeProvider,
    sessionPathFromDocUri,
    type SessionsElement,
} from "./sessionsTreeProvider";

const VIEW_ID = "superset.sessions";
const GROUP_MODE_CONTEXT_KEY = "superset.sessions.groupMode";
const SORT_MODE_CONTEXT_KEY = "superset.sessions.sortMode";

function readMaxAgeDays(): number {
    const raw = vscode.workspace
        .getConfiguration("superset.sessions")
        .get<number>("maxAgeDays", DEFAULT_MAX_AGE_DAYS);
    return Number.isFinite(raw) && raw >= 1
        ? Math.min(3650, Math.floor(raw))
        : DEFAULT_MAX_AGE_DAYS;
}

export function register(ctx: PluginContext): void {
    const sessionStore = new SessionStore();
    const provider = new SessionsTreeProvider(
        ctx.workspaceFolder,
        sessionStore,
        readMaxAgeDays
    );

    const view = vscode.window.createTreeView(VIEW_ID, {
        treeDataProvider: provider,
    });

    const visibilitySub = registerViewVisibility(view, (visible) =>
        provider.setVisible(visible)
    );

    ctx.registerTreeView(VIEW_ID, view, provider);

    const docChange = new vscode.EventEmitter<vscode.Uri>();
    const docProvider: vscode.TextDocumentContentProvider = {
        onDidChange: docChange.event,
        async provideTextDocumentContent(uri) {
            const filePath = sessionPathFromDocUri(uri);
            if (!filePath) {
                return "# Session 已不存在\n\n檔案已被刪除或移動。";
            }
            try {
                return await summarizeSessionWithCli(filePath);
            } catch (err) {
                ctx.log(`sessions: summarize failed: ${err}`);
                const msg = err instanceof Error ? err.message : String(err);
                return `# 無法產生 Session Summary\n\n\`\`\`text\n${msg}\n\`\`\`\n`;
            }
        },
    };
    const docRegistration = vscode.workspace.registerTextDocumentContentProvider(
        SESSION_DOC_SCHEME,
        docProvider
    );

    const refreshAll = () => {
        provider.refresh();
        for (const doc of vscode.workspace.textDocuments) {
            if (doc.uri.scheme === SESSION_DOC_SCHEME) docChange.fire(doc.uri);
        }
    };

    const configSub = vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("superset.sessions.maxAgeDays")) {
            refreshAll();
        }
    });

    const syncViewContext = () => {
        void vscode.commands.executeCommand(
            "setContext",
            GROUP_MODE_CONTEXT_KEY,
            provider.getGroupMode()
        );
        void vscode.commands.executeCommand(
            "setContext",
            SORT_MODE_CONTEXT_KEY,
            provider.getSortMode()
        );
    };
    syncViewContext();

    const commands: vscode.Disposable[] = [
        vscode.commands.registerCommand("superset.sessionsRefresh", refreshAll),

        vscode.commands.registerCommand("superset.sessionsGroupByNone", () => {
            provider.setGroupMode("none");
            syncViewContext();
        }),

        vscode.commands.registerCommand("superset.sessionsGroupByDate", () => {
            provider.setGroupMode("date");
            syncViewContext();
        }),

        vscode.commands.registerCommand(
            "superset.sessionsSortByStarted",
            () => {
                provider.setSortMode("started");
                syncViewContext();
            }
        ),

        vscode.commands.registerCommand(
            "superset.sessionsSortByLastActive",
            () => {
                provider.setSortMode("lastActive");
                syncViewContext();
            }
        ),

        vscode.commands.registerCommand(
            "superset.sessionsOpenSummary",
            async (element?: SessionsElement) => {
                const record = asSession(element);
                if (!record) return;
                const uri = vscode.Uri.from(sessionDocUri(record.filePath));
                try {
                    const opened = await vscode.workspace.openTextDocument(uri);
                    const markdownDocument = await ensureMarkdownDocument(
                        opened,
                        () =>
                            vscode.languages.setTextDocumentLanguage(
                                opened,
                                "markdown"
                            )
                    );
                    await vscode.commands.executeCommand(
                        "markdown.showPreview",
                        markdownDocument.uri
                    );
                } catch (err) {
                    ctx.log(`sessions: preview open failed: ${err}`);
                    void vscode.window.showErrorMessage(
                        `無法開啟 session summary: ${err}`
                    );
                    refreshAll();
                }
            }
        ),

        vscode.commands.registerCommand(
            "superset.sessionsOpenSource",
            async (element?: SessionsElement) => {
                const record = asSession(element);
                if (!record) return;
                try {
                    const doc = await vscode.workspace.openTextDocument(
                        vscode.Uri.file(record.filePath)
                    );
                    await vscode.window.showTextDocument(doc, {
                        preview: false,
                    });
                } catch {
                    void vscode.window.showErrorMessage(
                        `無法開啟 session 原始檔: ${record.filePath}`
                    );
                    refreshAll();
                }
            }
        ),

        vscode.commands.registerCommand(
            "superset.sessionsCopyId",
            async (element?: SessionsElement) => {
                const record = asSession(element);
                if (!record) return;
                await vscode.env.clipboard.writeText(record.meta.session_id);
                void vscode.window.showInformationMessage(
                    `已複製 session id: ${record.meta.session_id}`
                );
            }
        ),

        vscode.commands.registerCommand(
            "superset.sessionsDelete",
            async (element?: SessionsElement) => {
                const record = asSession(element);
                if (!record) return;
                if (!sessionStore.deleteSession(record.filePath)) {
                    void vscode.window.showErrorMessage(
                        record.meta.agent === "antigravity"
                            ? "Antigravity 共用索引不支援從此面板單筆刪除"
                            : `刪除失敗: ${record.filePath}`
                    );
                    return;
                }
                ctx.log(`sessions: deleted ${record.filePath}`);
                refreshAll();
            }
        ),
    ];

    ctx.registerResetHandler(() => {
        sessionStore.clearCache();
        refreshAll();
    });

    const handle: vscode.Disposable = {
        dispose() {
            for (const c of commands) c.dispose();
            configSub.dispose();
            docRegistration.dispose();
            docChange.dispose();
            visibilitySub.dispose();
            view.dispose();
            provider.dispose();
        },
    };
    ctx.registerDisposable(handle);
}

function asSession(element?: SessionsElement) {
    return element && element.kind === "session" ? element.record : undefined;
}
