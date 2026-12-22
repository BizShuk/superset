// diskUsagePlugin — periodically reports the current workspace volume's
// capacity and, right of it, the workspace folder's own size (symlinks
// skipped) in two Status Bar Items.

import * as vscode from "vscode";
import { statfs } from "node:fs/promises";
import { type ExtensionPlugin, type PluginContext } from "../plugin";
import {
    calculateDiskUsage,
    renderDiskUsage,
    renderDiskUsageError,
    type StatFsResult,
} from "./usage";
import {
    measureProjectSize,
    renderProjectSize,
    renderProjectSizeError,
    renderProjectSizeScanning,
} from "./projectSize";

export const DISK_USAGE_PLUGIN_ID = "diskUsage";
export const DISK_USAGE_REFRESH_MS = 30_000;
/** A full recursive walk is far costlier than statfs, so it runs rarely. */
export const PROJECT_SIZE_REFRESH_MS = 5 * 60_000;

export const diskUsagePlugin: ExtensionPlugin = {
    id: DISK_USAGE_PLUGIN_ID,
    name: "Disk Usage",

    activate(pCtx: PluginContext): void {
        const statusItem = vscode.window.createStatusBarItem(
            vscode.StatusBarAlignment.Right,
            90
        );
        // Right-aligned items sort by descending priority, so 89 sits
        // immediately right of the Disk item (90).
        const projectItem = vscode.window.createStatusBarItem(
            vscode.StatusBarAlignment.Right,
            89
        );
        let active = true;
        let measuring = false;

        const refresh = async (): Promise<void> => {
            try {
                const stats = (await statfs(pCtx.workspaceFolder)) as StatFsResult;
                if (!active) return;
                const render = renderDiskUsage(
                    pCtx.workspaceFolder,
                    calculateDiskUsage(stats)
                );
                statusItem.text = render.text;
                statusItem.tooltip = render.tooltip;
            } catch (error) {
                if (!active) return;
                const render = renderDiskUsageError(
                    pCtx.workspaceFolder,
                    error
                );
                statusItem.text = render.text;
                statusItem.tooltip = render.tooltip;
                pCtx.log(`diskUsage: statfs failed: ${error}`);
            }
            statusItem.show();
        };

        const refreshProject = async (): Promise<void> => {
            if (measuring) return;
            measuring = true;
            const path = pCtx.workspaceFolder;
            if (!projectItem.text) {
                const scanning = renderProjectSizeScanning(path);
                projectItem.text = scanning.text;
                projectItem.tooltip = scanning.tooltip;
                projectItem.show();
            }
            try {
                const size = await measureProjectSize(path, () => !active);
                if (!active) return;
                const render = renderProjectSize(path, size);
                projectItem.text = render.text;
                projectItem.tooltip = render.tooltip;
            } catch (error) {
                if (!active) return;
                const render = renderProjectSizeError(path, error);
                projectItem.text = render.text;
                projectItem.tooltip = render.tooltip;
                pCtx.log(`diskUsage: project size failed: ${error}`);
            } finally {
                measuring = false;
            }
            projectItem.show();
        };

        const timer = setInterval(() => {
            void refresh();
        }, DISK_USAGE_REFRESH_MS);
        timer.unref?.();
        const projectTimer = setInterval(() => {
            void refreshProject();
        }, PROJECT_SIZE_REFRESH_MS);
        projectTimer.unref?.();

        // Stop the timer before the Status Bar Item is disposed. The active
        // guard also prevents an in-flight statfs result from touching a
        // retired item during extension shutdown.
        pCtx.registerDisposable({
            dispose: () => {
                active = false;
                clearInterval(timer);
                clearInterval(projectTimer);
            },
        });
        pCtx.registerDisposable(statusItem);
        pCtx.registerDisposable(projectItem);

        void refresh();
        void refreshProject();
        pCtx.log(`diskUsage: registered (path=${pCtx.workspaceFolder})`);
    },

    deactivate(): void {
        // Timers and Status Bar Items are released through PluginContext.
    },
};
