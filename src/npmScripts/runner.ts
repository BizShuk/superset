// NPM script 的執行與停止。每個 `(packageDir, script)` 最多擁有一個 native terminal,
// 開在 editor area 當作該 script 的 log 分頁。
//
// terminal 一律由 VS Code 擁有:建立只經 `PluginContext.createTerminal`,這裡只從外部
// 觀察 Shell Integration 的 execution start / end 與 terminal 關閉來推進狀態。不讀
// terminal output;只追蹤本次 Extension Host runtime 自己建立的 terminal。

import * as vscode from "vscode";
import type { PluginContext } from "../plugin";
import type { NpmScript } from "./catalog";
import { buildTerminalLine, type PackageManager } from "./packageManager";
import {
    IDLE_STATE,
    isActive,
    reduceRunState,
    type RunEvent,
    type RunState,
} from "./runState";

/** 新 terminal 等待 Shell Integration 啟用的上限;逾時仍以 sendText 送出。 */
export const SHELL_INTEGRATION_WAIT_MS = 3_000;
/** 送出命令後等待 execution start 的上限;逾時轉 `unknown`。 */
export const START_WAIT_MS = 3_000;
/** Stop 送出 `^C` 後等待結束的上限;逾時直接關閉 terminal。 */
export const STOP_WAIT_MS = 5_000;

export interface ScriptTarget {
    readonly key: string;
    readonly packageDir: string;
    readonly packageLabel: string;
    readonly script: NpmScript;
    readonly pm: PackageManager;
}

export function scriptKey(packageDir: string, scriptName: string): string {
    return `${packageDir}#${scriptName}`;
}

interface ScriptRecord {
    state: RunState;
    terminal?: vscode.Terminal;
    startTimer?: ReturnType<typeof setTimeout>;
    stopTimer?: ReturnType<typeof setTimeout>;
}

export class NpmScriptRunner implements vscode.Disposable {
    private readonly records = new Map<string, ScriptRecord>();
    private readonly keysByTerminal = new Map<vscode.Terminal, string>();
    private readonly changed = new vscode.EventEmitter<string>();
    private readonly subscriptions: vscode.Disposable[];

    /** 送出受影響 script 的 key,讓 Tree 只刷新那一列。 */
    readonly onDidChange = this.changed.event;

    constructor(
        private readonly createTerminal: PluginContext["createTerminal"],
        private readonly log: (message: string) => void,
        private readonly now: () => number = Date.now
    ) {
        this.subscriptions = [
            vscode.window.onDidCloseTerminal((terminal) => {
                const key = this.keysByTerminal.get(terminal);
                if (key === undefined) return;
                this.keysByTerminal.delete(terminal);
                const record = this.records.get(key);
                if (!record) return;
                record.terminal = undefined;
                this.clearTimers(record);
                this.apply(key, { type: "terminalClosed", at: this.now() });
            }),
            vscode.window.onDidStartTerminalShellExecution((event) => {
                const key = this.keysByTerminal.get(event.terminal);
                if (key === undefined) return;
                const record = this.records.get(key);
                if (!record) return;
                if (record.startTimer) clearTimeout(record.startTimer);
                record.startTimer = undefined;
                this.apply(key, { type: "executionStart", at: this.now() });
            }),
            vscode.window.onDidEndTerminalShellExecution((event) => {
                const key = this.keysByTerminal.get(event.terminal);
                if (key === undefined) return;
                const record = this.records.get(key);
                if (!record) return;
                this.clearTimers(record);
                this.apply(key, {
                    type: "executionEnd",
                    at: this.now(),
                    exitCode: event.exitCode,
                });
                this.log(`npmScripts: ended ${key} exit=${event.exitCode ?? "?"}`);
            }),
        ];
    }

    getState(key: string): RunState {
        return this.records.get(key)?.state ?? IDLE_STATE;
    }

    hasLog(key: string): boolean {
        return this.records.get(key)?.terminal !== undefined;
    }

    activeKeys(): string[] {
        return [...this.records]
            .filter(([, record]) => isActive(record.state.phase))
            .map(([key]) => key);
    }

    /**
     * 執行中只 reveal 既有分頁;有閒置 terminal 就重用 (log 接續在同一分頁);
     * 否則開新 terminal。狀態在 await 之前就轉 `starting`,連點兩下不會送兩次。
     */
    async run(target: ScriptTarget): Promise<void> {
        const record = this.ensure(target.key);
        if (record.terminal && isActive(record.state.phase)) {
            record.terminal.show(true);
            return;
        }

        let terminal = record.terminal;
        const created = terminal === undefined;
        if (!terminal) {
            terminal = this.createTerminal(
                `npm: ${target.packageLabel}/${target.script.name}`,
                target.packageDir,
                {
                    location: {
                        viewColumn: vscode.ViewColumn.Active,
                        preserveFocus: true,
                    },
                }
            );
            record.terminal = terminal;
            this.keysByTerminal.set(terminal, target.key);
        } else {
            terminal.show(true);
        }

        this.clearTimers(record);
        this.apply(target.key, { type: "launch", at: this.now() });

        if (created) {
            await waitForShellIntegration(terminal);
        }
        if (terminal.exitStatus !== undefined || record.terminal !== terminal) {
            return;
        }
        const line = buildTerminalLine(
            target.packageDir,
            target.pm,
            target.script.name
        );
        terminal.sendText(line, true);
        this.log(`npmScripts: run ${target.key}`);

        record.startTimer = setTimeout(() => {
            record.startTimer = undefined;
            this.apply(target.key, { type: "startTimeout" });
        }, START_WAIT_MS);
        record.startTimer.unref?.();
    }

    /** 送 `^C`;逾時仍未結束就關閉 terminal (VS Code 會結束其 process tree)。 */
    stop(key: string): void {
        const record = this.records.get(key);
        if (!record || !isActive(record.state.phase)) return;
        const terminal = record.terminal;
        if (!terminal) {
            this.apply(key, { type: "terminalClosed", at: this.now() });
            return;
        }
        this.apply(key, { type: "stopRequested" });
        terminal.sendText("\u0003", false);
        this.log(`npmScripts: stop ${key}`);
        if (record.stopTimer) clearTimeout(record.stopTimer);
        record.stopTimer = setTimeout(() => {
            record.stopTimer = undefined;
            if (record.terminal === terminal && isActive(record.state.phase)) {
                this.log(`npmScripts: stop timeout, closing terminal for ${key}`);
                terminal.dispose();
            }
        }, STOP_WAIT_MS);
        record.stopTimer.unref?.();
    }

    stopAll(): void {
        for (const key of this.activeKeys()) {
            this.stop(key);
        }
    }

    showLog(key: string): boolean {
        const terminal = this.records.get(key)?.terminal;
        if (!terminal) return false;
        terminal.show(false);
        return true;
    }

    /** `Superset: Reset Caches`:清掉已結束 script 的狀態,執行中的不動。 */
    clearFinished(): void {
        for (const [key, record] of this.records) {
            if (isActive(record.state.phase)) continue;
            if (record.state.phase === "idle") continue;
            record.state = IDLE_STATE;
            this.changed.fire(key);
        }
    }

    dispose(): void {
        for (const record of this.records.values()) {
            this.clearTimers(record);
        }
        for (const subscription of this.subscriptions) {
            subscription.dispose();
        }
        this.records.clear();
        this.keysByTerminal.clear();
        this.changed.dispose();
    }

    private ensure(key: string): ScriptRecord {
        let record = this.records.get(key);
        if (!record) {
            record = { state: IDLE_STATE };
            this.records.set(key, record);
        }
        return record;
    }

    private apply(key: string, event: RunEvent): void {
        const record = this.ensure(key);
        const next = reduceRunState(record.state, event);
        if (next === record.state) return;
        record.state = next;
        this.changed.fire(key);
    }

    private clearTimers(record: ScriptRecord): void {
        if (record.startTimer) clearTimeout(record.startTimer);
        if (record.stopTimer) clearTimeout(record.stopTimer);
        record.startTimer = undefined;
        record.stopTimer = undefined;
    }
}

/**
 * 新 terminal 的 shell integration 一開始是 undefined;等它啟用再送命令,
 * execution start / end 才會可靠觸發。shell 不支援時逾時繼續,狀態會轉 `unknown`。
 */
function waitForShellIntegration(terminal: vscode.Terminal): Promise<void> {
    if (terminal.shellIntegration || terminal.exitStatus !== undefined) {
        return Promise.resolve();
    }
    return new Promise((resolve) => {
        const subscriptions: vscode.Disposable[] = [];
        const finish = () => {
            clearTimeout(timer);
            for (const subscription of subscriptions) subscription.dispose();
            resolve();
        };
        const timer = setTimeout(finish, SHELL_INTEGRATION_WAIT_MS);
        subscriptions.push(
            vscode.window.onDidChangeTerminalShellIntegration((event) => {
                if (event.terminal === terminal) finish();
            }),
            vscode.window.onDidCloseTerminal((closed) => {
                if (closed === terminal) finish();
            })
        );
    });
}
