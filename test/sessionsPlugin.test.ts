import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as vscode from "vscode";

const testState = vi.hoisted(() => ({
    fakeHome: "",
}));

vi.mock("os", async (importOriginal) => {
    const actual = await importOriginal<typeof import("os")>();
    return {
        ...actual,
        homedir: () => testState.fakeHome || actual.homedir(),
    };
});

const vscodeMocks = vi.hoisted(() => ({
    commands: new Map<string, (...args: unknown[]) => unknown>(),
    executeCommand: vi.fn(async () => undefined),
    showErrorMessage: vi.fn(async () => undefined),
    showInformationMessage: vi.fn(async () => undefined),
    showWarningMessage: vi.fn(async () => "Delete"),
}));

vi.mock("vscode", () => {
    class EventEmitter<T> {
        private readonly listeners = new Set<(event: T) => void>();
        readonly event = (listener: (event: T) => void) => {
            this.listeners.add(listener);
            return { dispose: () => this.listeners.delete(listener) };
        };
        fire(event: T): void {
            for (const listener of this.listeners) listener(event);
        }
        dispose(): void {
            this.listeners.clear();
        }
    }

    const disposable = { dispose: vi.fn() };

    return {
        EventEmitter,
        Uri: {
            file: (filePath: string) => ({
                fsPath: filePath,
                path: filePath,
                scheme: "file",
            }),
            from: (parts: { scheme: string; path: string; query?: string }) => ({
                ...parts,
                fsPath: parts.path,
                query: parts.query ?? "",
            }),
        },
        commands: {
            executeCommand: vscodeMocks.executeCommand,
            registerCommand: (
                id: string,
                callback: (...args: unknown[]) => unknown
            ) => {
                vscodeMocks.commands.set(id, callback);
                return {
                    dispose: () => vscodeMocks.commands.delete(id),
                };
            },
        },
        env: {
            clipboard: { writeText: vi.fn(async () => undefined) },
        },
        languages: {
            setTextDocumentLanguage: vi.fn(async (document) => document),
        },
        window: {
            createTreeView: vi.fn(() => ({
                visible: false,
                onDidChangeVisibility: vi.fn(() => disposable),
                dispose: vi.fn(),
            })),
            showErrorMessage: vscodeMocks.showErrorMessage,
            showInformationMessage: vscodeMocks.showInformationMessage,
            showTextDocument: vi.fn(async () => undefined),
            showWarningMessage: vscodeMocks.showWarningMessage,
        },
        workspace: {
            getConfiguration: vi.fn(() => ({
                get: (key: string, fallback: unknown) =>
                    key === "maxAgeDays" ? 90 : fallback,
            })),
            onDidChangeConfiguration: vi.fn(() => disposable),
            openTextDocument: vi.fn(async () => ({
                languageId: "markdown",
                uri: {},
            })),
            registerTextDocumentContentProvider: vi.fn(() => disposable),
            textDocuments: [],
        },
    };
});

import { register } from "../src/sessions";
import { encodeClaudeProject } from "../src/sessions/agentSources";
import type { SessionsElement } from "../src/sessions/sessionsTreeProvider";
import type { PluginContext } from "../src/plugin";

let fakeHome = "";
let registeredDisposables: vscode.Disposable[] = [];

beforeEach(() => {
    fakeHome = mkdtempSync(path.join(os.tmpdir(), "superset-sessions-cmd-"));
    testState.fakeHome = fakeHome;
    vscodeMocks.commands.clear();
    vscodeMocks.executeCommand.mockClear();
    vscodeMocks.showErrorMessage.mockClear();
    vscodeMocks.showInformationMessage.mockClear();
    vscodeMocks.showWarningMessage.mockClear();
    registeredDisposables = [];
});

afterEach(() => {
    for (const disposable of registeredDisposables.reverse()) {
        disposable.dispose();
    }
    vi.restoreAllMocks();
    testState.fakeHome = "";
    rmSync(fakeHome, { recursive: true, force: true });
});

describe("Sessions Delete command", () => {
    it("deletes a Claude session file without a confirmation popup", async () => {
        const workspace = "/workspace/superset";
        const directory = path.join(
            fakeHome,
            ".claude",
            "projects",
            encodeClaudeProject(workspace)
        );
        const filePath = path.join(directory, "cl-delete.jsonl");
        mkdirSync(directory, { recursive: true });
        writeFileSync(filePath, "{}\n");

        const log = vi.fn();
        const context = {
            extensionUri: { fsPath: "/extension" } as vscode.Uri,
            workspaceFolder: workspace,
            log,
            registerTreeView: vi.fn(),
            registerResetHandler: vi.fn(),
            registerDisposable: (disposable: vscode.Disposable) => {
                registeredDisposables.push(disposable);
            },
        } as unknown as PluginContext;
        register(context);

        const element: SessionsElement = {
            kind: "session",
            record: {
                meta: {
                    type: "meta",
                    agent: "claude",
                    session_id: "cl-delete",
                    workspace_path: workspace,
                    title: "Delete me",
                    created_at: "2026-12-24T00:00:00.000Z",
                },
                turnCount: 0,
                filePath,
                sizeBytes: 1,
                lastActiveMs: 0,
                malformedLines: 0,
            },
        };

        await vscodeMocks.commands.get("superset.sessionsDelete")?.(element);

        expect(vscodeMocks.showWarningMessage).not.toHaveBeenCalled();
        expect(vscodeMocks.showErrorMessage).not.toHaveBeenCalled();
        expect(existsSync(filePath)).toBe(false);
        expect(log).toHaveBeenCalledWith(`sessions: deleted ${filePath}`);
    });

    it("syncs grouping and sorting context keys when view-title commands run", async () => {
        const context = {
            extensionUri: { fsPath: "/extension" } as vscode.Uri,
            workspaceFolder: "/workspace/superset",
            log: vi.fn(),
            registerTreeView: vi.fn(),
            registerResetHandler: vi.fn(),
            registerDisposable: (disposable: vscode.Disposable) => {
                registeredDisposables.push(disposable);
            },
        } as unknown as PluginContext;
        register(context);

        expect(vscodeMocks.executeCommand).toHaveBeenCalledWith(
            "setContext",
            "superset.sessions.groupMode",
            "date"
        );
        expect(vscodeMocks.executeCommand).toHaveBeenCalledWith(
            "setContext",
            "superset.sessions.sortMode",
            "lastActive"
        );

        await vscodeMocks.commands.get("superset.sessionsGroupByNone")?.();
        expect(vscodeMocks.executeCommand).toHaveBeenCalledWith(
            "setContext",
            "superset.sessions.groupMode",
            "none"
        );

        await vscodeMocks.commands.get("superset.sessionsSortByStarted")?.();
        expect(vscodeMocks.executeCommand).toHaveBeenCalledWith(
            "setContext",
            "superset.sessions.sortMode",
            "started"
        );

        await vscodeMocks.commands.get("superset.sessionsGroupByDate")?.();
        expect(vscodeMocks.executeCommand).toHaveBeenCalledWith(
            "setContext",
            "superset.sessions.groupMode",
            "date"
        );

        await vscodeMocks.commands.get("superset.sessionsSortByLastActive")?.();
        expect(vscodeMocks.executeCommand).toHaveBeenCalledWith(
            "setContext",
            "superset.sessions.sortMode",
            "lastActive"
        );
    });
});
