// NPM Scripts plugin:在 `SuperSet` 側欄註冊 `NPM Scripts` View,管理 package.json
// 探索 watcher、執行/停止命令、diagnostics 與 cache reset。

import * as vscode from "vscode";
import type { ExtensionPlugin, PluginContext } from "../plugin";
import { registerViewVisibility } from "../plugin/viewVisibility";
import { NpmScriptRunner } from "./runner";
import { NpmScriptsTreeProvider, type ScriptNode } from "./tree";

export const NPM_SCRIPTS_PLUGIN_ID = "npmScripts";
export const NPM_SCRIPTS_VIEW_ID = "superset.npmScripts";

const IGNORED_PATH_SEGMENT = /(?:^|[\\/])(node_modules|\.git|out|dist|build)(?:[\\/]|$)/;

function toScriptNode(raw: unknown): ScriptNode | undefined {
    if (!raw || typeof raw !== "object") return undefined;
    const candidate = raw as Partial<ScriptNode>;
    if (
        candidate.kind === "script" &&
        typeof candidate.key === "string" &&
        typeof candidate.packageDir === "string" &&
        typeof candidate.packageLabel === "string" &&
        typeof candidate.pm === "string" &&
        candidate.script &&
        typeof candidate.script.name === "string" &&
        typeof candidate.script.body === "string"
    ) {
        return candidate as ScriptNode;
    }
    return undefined;
}

async function pickScript(
    provider: NpmScriptsTreeProvider,
    placeHolder: string,
    filter?: (node: ScriptNode) => boolean
): Promise<ScriptNode | undefined> {
    if (provider.getScripts().length === 0) {
        await provider.getChildren();
    }
    const candidates = provider
        .getScripts()
        .filter((s) => (filter ? filter(s) : true));
    if (candidates.length === 0) return undefined;
    const picked = await vscode.window.showQuickPick(
        candidates.map((node) => ({
            label: node.script.name,
            description: `${node.packageLabel} (${node.pm})`,
            detail: node.script.body,
            node,
        })),
        { placeHolder }
    );
    return picked?.node;
}

export const npmScriptsPlugin: ExtensionPlugin = {
    id: NPM_SCRIPTS_PLUGIN_ID,
    name: "NPM Scripts",

    activate(ctx: PluginContext): void {
        const runner = new NpmScriptRunner(ctx.createTerminal, ctx.log);
        const provider = new NpmScriptsTreeProvider(ctx.workspaceFolder, runner);
        const view = vscode.window.createTreeView(NPM_SCRIPTS_VIEW_ID, {
            treeDataProvider: provider,
            showCollapseAll: true,
        });
        ctx.registerTreeView(NPM_SCRIPTS_VIEW_ID, view, provider);

        let watcher: vscode.FileSystemWatcher | undefined;
        const stopWatcher = () => {
            watcher?.dispose();
            watcher = undefined;
        };
        const startWatcher = () => {
            if (watcher) return;
            const pattern =
                typeof vscode.RelativePattern === "function"
                    ? new vscode.RelativePattern(ctx.workspaceFolder, "**/package.json")
                    : "**/package.json";
            watcher = vscode.workspace.createFileSystemWatcher(pattern);
            const onFileEvent = (uri: vscode.Uri) => {
                if (IGNORED_PATH_SEGMENT.test(uri.fsPath)) return;
                provider.refresh();
            };
            watcher.onDidChange(onFileEvent);
            watcher.onDidCreate(onFileEvent);
            watcher.onDidDelete(onFileEvent);
        };

        const visibilitySub = registerViewVisibility(view, (visible) => {
            if (visible) {
                startWatcher();
                provider.redraw();
            } else {
                stopWatcher();
            }
        });

        ctx.registerResetHandler(() => {
            runner.clearFinished();
            provider.refresh();
        });

        ctx.registerDiagnosticsProvider(() => ({
            npmScriptsRunningCount: runner.activeKeys().length,
        }));

        const commands = [
            vscode.commands.registerCommand("superset.npmScriptsRefresh", () => {
                provider.refresh();
            }),
            vscode.commands.registerCommand(
                "superset.npmScriptsRun",
                async (arg?: unknown) => {
                    const node =
                        toScriptNode(arg) ??
                        (await pickScript(provider, "選擇要執行的 NPM Script"));
                    if (!node) return;
                    await runner.run(node);
                }
            ),
            vscode.commands.registerCommand(
                "superset.npmScriptsStop",
                async (arg?: unknown) => {
                    const active = new Set(runner.activeKeys());
                    const node =
                        toScriptNode(arg) ??
                        (await pickScript(
                            provider,
                            "選擇要停止的 NPM Script",
                            (s) => active.has(s.key)
                        ));
                    if (!node) return;
                    runner.stop(node.key);
                }
            ),
            vscode.commands.registerCommand("superset.npmScriptsStopAll", () => {
                runner.stopAll();
            }),
            vscode.commands.registerCommand(
                "superset.npmScriptsShowLog",
                (arg?: unknown) => {
                    const node = toScriptNode(arg);
                    if (!node) return;
                    runner.showLog(node.key);
                }
            ),
        ];

        ctx.registerDisposable({ dispose: stopWatcher });
        ctx.registerDisposable(visibilitySub);
        for (const cmd of commands) {
            ctx.registerDisposable(cmd);
        }
        ctx.registerDisposable(view);
        ctx.registerDisposable(provider);
        ctx.registerDisposable(runner);
    },
};
