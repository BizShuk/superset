import * as vscode from "vscode";
import {
    type ExtensionPlugin,
    PluginManager,
    type MarkdownIt,
} from "./plugin";
import { treePreviewPlugin } from "./treePreview/plugin";
import { mermaidPreviewPlugin } from "./mermaid/plugin";
import { codeLangLabelPlugin } from "./codeLangLabel/plugin";
import { tableWrapPlugin } from "./tableWrap/plugin";
import { githubAlertsPlugin } from "./githubAlerts/plugin";
import { halfWidthPunctuationPlugin } from "./halfWidthPunctuation/plugin";
import { nestedListFoldPlugin } from "./nestedListFold/plugin";
import { todoPreviewPlugin } from "./todoPreview/plugin";
import { mdNavPlugin } from "./mdNav/plugin";
import { terminalsPlugin } from "./terminals/plugin";
import { mdnsPlugin } from "./mdns/plugin";
import { topologyPlugin } from "./topology/plugin";
import { sessionsPlugin } from "./sessions/plugin";
import { gitPlugin } from "./git/plugin";
import { diskUsagePlugin } from "./diskUsage/plugin";
import { cliLauncherPlugin } from "./cliLauncher/plugin";
import { htmlPreviewPlugin } from "./htmlPreview/plugin";
import { jsonlPreviewPlugin } from "./jsonlPreview/plugin";
import { mediaPreviewPlugin } from "./mediaPreview/plugin";
import { npmScriptsPlugin } from "./npmScripts/plugin";
import { problemsPlugin } from "./problems/plugin";
import { globalCommandsPlugin } from "./globalCommandsPlugin";
import { TreeViewRegistry } from "./plugin/treeViewRegistry";
import { createNativeTerminal } from "./terminals/nativeTerminal";

interface ActiveRuntime {
    readonly manager: PluginManager;
    readonly diag: vscode.OutputChannel;
    readonly log: (message: string) => void;
    readonly activation: Promise<void>;
}

let activeRuntime: ActiveRuntime | undefined;
let teardownPromise: Promise<void> | undefined;

/**
 * Composition root — pre-plugin-orchestration this file directly
 * imported every feature and stitched the markdown preview together.
 * After Stage 6 it is a *declarative* list: each feature is an
 * `ExtensionPlugin`, the `PluginManager` owns lifecycle, error
 * isolation, disposable collection, and reset-handler fan-out.
 *
 * Adding a new feature only requires adding its plugin to this declarative
 * list (or loading it dynamically); lifecycle code stays in PluginManager.
 */
export async function activate(
    context: vscode.ExtensionContext
): Promise<{ extendMarkdownIt(md: MarkdownIt): MarkdownIt } | undefined> {
    // VS Code activates an extension once per host, but keeping this boundary
    // re-entrant prevents a reload/test activation from inheriting sockets,
    // watchers, commands, or timers from a previous runtime.
    if (teardownPromise) {
        await teardownPromise;
    }
    if (activeRuntime) {
        await deactivate();
    }

    // Diagnostic channel — owned by the root so it survives across plugins.
    const diag = vscode.window.createOutputChannel("Superset");
    const log = (msg: string) => {
        const stamped = `[${new Date().toISOString().slice(11, 23)}] ${msg}`;
        diag.appendLine(stamped);
    };
    log(`activate session=${vscode.env.sessionId.slice(0, 8)}`);

    const workspaceFolder =
        vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();

    const manager = new PluginManager({
        extensionContext: context,
        workspaceFolder,
        log,
        showLogs: () => diag.show(true),
        createTerminal: createNativeTerminal,
        treeViewRegistry: new TreeViewRegistry(),
    });

    // Plugin activation order is significant. `treePreview` and
    // `todoPreview` contribute markdown-it hooks; the manager
    // composes them in this order. Feature plugins follow so their
    // disposable registrations land in a predictable slot. The
    // `globalCommands` plugin comes next so its commands can reach
    // already-registered feature state.
    const plugins: ExtensionPlugin[] = [
        treePreviewPlugin,
        mermaidPreviewPlugin,
        codeLangLabelPlugin,
        tableWrapPlugin,
        githubAlertsPlugin,
        halfWidthPunctuationPlugin,
        nestedListFoldPlugin,
        todoPreviewPlugin,
        mdNavPlugin,
        terminalsPlugin,
        mdnsPlugin,
        topologyPlugin,
        sessionsPlugin,
        gitPlugin,
        diskUsagePlugin,
        cliLauncherPlugin,
        htmlPreviewPlugin,
        jsonlPreviewPlugin,
        mediaPreviewPlugin,
        npmScriptsPlugin,
        problemsPlugin,
        globalCommandsPlugin,
    ];

    // Store the in-flight activation as part of the runtime. If shutdown
    // races activation, deactivate() waits for the batch before walking the
    // completed plugin set in reverse order.
    const activation = manager.activateAll(plugins);
    const runtime: ActiveRuntime = { manager, diag, log, activation };
    activeRuntime = runtime;

    try {
        await activation;
    } catch (err) {
        if (activeRuntime === runtime) {
            await deactivate();
        }
        throw err;
    }

    // A concurrent deactivate/re-activate may have retired this runtime while
    // activation was settling. Never return hooks backed by a dead manager.
    if (activeRuntime !== runtime) {
        return undefined;
    }
    return manager.getMarkdownExtension();
}

export function deactivate(): Promise<void> {
    if (teardownPromise) {
        return teardownPromise;
    }

    const runtime = activeRuntime;
    if (!runtime) {
        return Promise.resolve();
    }
    activeRuntime = undefined;

    teardownPromise = (async () => {
        try {
            // `PluginContext.registerDisposable()` writes to manager-owned
            // pools, not `ExtensionContext.subscriptions`. This call is the
            // authoritative shutdown path for mDNS, TreeView refresh timers,
            // file watchers, commands, and status items.
            await runtime.activation.catch(() => undefined);
            runtime.log("deactivate start");
            await runtime.manager.deactivateAll();
            runtime.log("deactivate complete");
        } finally {
            runtime.diag.dispose();
        }
    })().finally(() => {
        teardownPromise = undefined;
    });

    return teardownPromise;
}
