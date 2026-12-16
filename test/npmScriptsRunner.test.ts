import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Listener<T> = (e: T) => void;

const closeListeners = new Set<Listener<unknown>>();
const startListeners = new Set<Listener<{ terminal: unknown }>>();
const endListeners = new Set<Listener<{ terminal: unknown; exitCode: number | undefined }>>();
const integrationListeners = new Set<Listener<{ terminal: unknown }>>();

vi.mock("vscode", () => {
    class EventEmitter<T> {
        private listeners = new Set<(e: T) => void>();
        event = (listener: (e: T) => void) => {
            this.listeners.add(listener);
            return { dispose: () => this.listeners.delete(listener) };
        };
        fire(e: T) {
            for (const l of this.listeners) l(e);
        }
        dispose() {
            this.listeners.clear();
        }
    }
    return {
        EventEmitter,
        ViewColumn: { Active: -1 },
        window: {
            onDidCloseTerminal: (cb: Listener<unknown>) => {
                closeListeners.add(cb);
                return { dispose: () => closeListeners.delete(cb) };
            },
            onDidStartTerminalShellExecution: (cb: Listener<{ terminal: unknown }>) => {
                startListeners.add(cb);
                return { dispose: () => startListeners.delete(cb) };
            },
            onDidEndTerminalShellExecution: (
                cb: Listener<{ terminal: unknown; exitCode: number | undefined }>
            ) => {
                endListeners.add(cb);
                return { dispose: () => endListeners.delete(cb) };
            },
            onDidChangeTerminalShellIntegration: (cb: Listener<{ terminal: unknown }>) => {
                integrationListeners.add(cb);
                return { dispose: () => integrationListeners.delete(cb) };
            },
        },
    };
});

import type * as vscode from "vscode";
import {
    NpmScriptRunner,
    scriptKey,
    STOP_WAIT_MS,
} from "../src/npmScripts/runner";

interface FakeTerminal {
    name: string;
    shellIntegration: object | undefined;
    exitStatus: undefined | { code: number | undefined };
    show: ReturnType<typeof vi.fn>;
    sendText: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
}

function makeFakeTerminal(name: string): FakeTerminal {
    const terminal: FakeTerminal = {
        name,
        shellIntegration: {},
        exitStatus: undefined,
        show: vi.fn(),
        sendText: vi.fn(),
        dispose: vi.fn(() => {
            terminal.exitStatus = { code: undefined };
            for (const l of [...closeListeners]) l(terminal);
        }),
    };
    return terminal;
}

const TARGET = {
    key: scriptKey("/ws", "dev"),
    packageDir: "/ws",
    packageLabel: "superset",
    script: { name: "dev", body: "tsc --watch" },
    pm: "pnpm" as const,
};

describe("NpmScriptRunner", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        closeListeners.clear();
        startListeners.clear();
        endListeners.clear();
        integrationListeners.clear();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("opens terminal in ViewColumn.Active, runs command, and reveals instead of duplicating while running", async () => {
        const terminals: FakeTerminal[] = [];
        const createTerminal = vi.fn((name: string) => {
            const t = makeFakeTerminal(name);
            terminals.push(t);
            return t as unknown as vscode.Terminal;
        });

        const runner = new NpmScriptRunner(createTerminal, () => {}, () => 1000);
        await runner.run(TARGET);

        expect(createTerminal).toHaveBeenCalledWith("npm: superset/dev", "/ws", {
            location: { viewColumn: -1, preserveFocus: true },
        });
        expect(terminals[0].sendText).toHaveBeenCalledWith(
            "cd '/ws' && pnpm run 'dev'",
            true
        );

        for (const l of startListeners) l({ terminal: terminals[0] });
        expect(runner.getState(TARGET.key).phase).toBe("running");

        await runner.run(TARGET);
        expect(createTerminal).toHaveBeenCalledTimes(1);
        expect(terminals[0].show).toHaveBeenCalledWith(true);
        runner.dispose();
    });

    it("reuses idle terminal on next run and disposes on stop timeout", async () => {
        const terminals: FakeTerminal[] = [];
        const createTerminal = vi.fn((name: string) => {
            const t = makeFakeTerminal(name);
            terminals.push(t);
            return t as unknown as vscode.Terminal;
        });

        const runner = new NpmScriptRunner(createTerminal, () => {}, () => 1000);
        await runner.run(TARGET);
        for (const l of startListeners) l({ terminal: terminals[0] });
        for (const l of endListeners) l({ terminal: terminals[0], exitCode: 0 });
        expect(runner.getState(TARGET.key).phase).toBe("success");

        await runner.run(TARGET);
        expect(createTerminal).toHaveBeenCalledTimes(1);
        for (const l of startListeners) l({ terminal: terminals[0] });

        runner.stop(TARGET.key);
        expect(terminals[0].sendText).toHaveBeenLastCalledWith("\u0003", false);

        vi.advanceTimersByTime(STOP_WAIT_MS);
        expect(terminals[0].dispose).toHaveBeenCalledTimes(1);
        expect(runner.getState(TARGET.key).phase).toBe("stopped");
        expect(runner.hasLog(TARGET.key)).toBe(false);
        runner.dispose();
    });
});
