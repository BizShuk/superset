// Tests for the global-commands install commands. Each one opens its terminal
// through the injected `PluginContext.createTerminal` capability rather than
// calling `vscode.window.createTerminal` directly, so every Superset-opened
// terminal carries the same creation options and the command can still
// be dispatched when the terminals feature has not activated (the
// spawner is absent and the command reports it). The install commands
// pass `{ closeOnSuccess: true }` — the cmdline is suffixed with
// `&& exit` so the shell self-terminates on success and VSCode removes
// the terminal tab. On non-zero exit the `&&` short-circuits and the
// terminal stays open for the user to read the error.

import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock node:fs so installLicense can assert writeFile paths
// without touching the real filesystem. We delegate everything
// else through `vi.importActual` so the helpers below (e.g.
// `path.join`) still resolve normally. Other install commands in
// this file don't touch fs so this mock is transparent to them.
vi.mock("node:fs", async () => {
    const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
    return {
        ...actual,
        existsSync: vi.fn(() => false),
        promises: {
            ...actual.promises,
            writeFile: vi.fn(async () => {}),
        },
    };
});

// Mock vscode with just enough surface for the install commands to
// run. The terminals module's full activation path is exercised in
// `extensionActivate.test.ts`; here we only care that the install
// commands consult the spawner, do NOT call `createTerminal`, and
// append `&& exit` when `closeOnSuccess` is requested.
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
    const noop = () => {};
    const noopDisposable = { dispose: noop };
    const commands = new Map<string, (...args: unknown[]) => unknown>();
    return {
        EventEmitter,
        Uri: {
            file: (p: string) => ({ fsPath: p, scheme: "file", path: p }),
            parse: (s: string) => ({ fsPath: s, scheme: "url", path: s }),
        },
        TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
        window: {
            createOutputChannel: () => ({
                appendLine: noop,
                show: noop,
                dispose: noop,
            }),
            createStatusBarItem: () => ({
                text: "",
                tooltip: "",
                name: "",
                show: noop,
                hide: noop,
                dispose: noop,
            }),
            createTreeView: () => ({
                onDidChangeCheckboxState: undefined,
                title: "",
                dispose: noop,
            }),
            showInformationMessage: vi.fn(async () => "Install"),
            showWarningMessage: vi.fn(async () => "Reset"),
            showErrorMessage: vi.fn(async () => undefined),
            showInputBox: vi.fn(async () => undefined),
            showQuickPick: vi.fn(async () => undefined),
            // Track createTerminal calls so the test can assert the
            // install commands DO NOT use it.
            createTerminal: vi.fn((opts: { name: string; cwd?: string }) => {
                return {
                    name: opts.name,
                    cwd: opts.cwd,
                    show: vi.fn(),
                    sendText: vi.fn(),
                    dispose: vi.fn(),
                    processId: Promise.resolve(123),
                };
            }),
        },
        workspace: {
            workspaceFolders: [{ uri: { fsPath: "/ws" } }],
            onDidChangeWorkspaceFolders: () => noopDisposable,
            createFileSystemWatcher: () => ({
                onDidChange: () => noopDisposable,
                onDidCreate: () => noopDisposable,
                onDidDelete: () => noopDisposable,
                dispose: noop,
            }),
            openTextDocument: async () => ({}),
            getConfiguration: () => ({ get: () => undefined }),
        },
        env: {
            sessionId: "test-session",
            clipboard: { writeText: async () => {} },
        },
        commands: {
            registerCommand: (
                id: string,
                cb: (...args: unknown[]) => unknown
            ) => {
                commands.set(id, cb);
                return { dispose: () => commands.delete(id) };
            },
            executeCommand: async (id: string, ...args: unknown[]) => {
                const cb = commands.get(id);
                if (cb) return cb(...args);
            },
        },
        StatusBarAlignment: { Left: 0, Right: 1 },
        Disposable: { from: () => noopDisposable },
        // Test helpers
        __commands: commands,
    };
});

import * as vscode from "vscode";
import * as path from "path";
import * as fs from "node:fs";
import { globalCommandsPlugin } from "../src/globalCommandsPlugin";
import { spawnRunTerminal } from "../src/spawnRunTerminal";
import type { PluginContext } from "../src/plugin";

let terminalFactory: PluginContext["createTerminal"];

// A minimal `PluginContext` sufficient for the global-commands plugin
// to register its commands.
function fakePluginContext(
    overrides: Partial<PluginContext> = {}
): PluginContext {
    return {
        extensionUri: { fsPath: "/fake" } as vscode.Uri,
        workspaceFolder: "/ws",
        workspaceState: {
            get: () => undefined,
            update: async () => {},
        } as unknown as vscode.Memento,
        globalState: {
            get: () => undefined,
            update: async () => {},
        } as unknown as vscode.Memento,
        log: () => {},
        showLogs: () => {},
        createTerminal: (...args) => terminalFactory(...args),
        registerDisposable: () => {},
        registerResetHandler: () => {},
        resetAll: async () => {},
        registerDiagnosticsProvider: () => {},
        getRuntimeDiagnostics: () => ({
            activePluginIds: [],
            metrics: {},
        }),
        registerTreeView: () => {},
        revealInTree: async () => false,
        ...overrides,
    } as PluginContext;
}

describe("terminal command dispatch", () => {
    beforeEach(() => {
        terminalFactory = (name, cwd) =>
            vscode.window.createTerminal({ name, cwd });
        (vscode as unknown as { __commands: Map<string, unknown> }).__commands.clear();
        asMock(vscode.window.createTerminal).mockClear();
        asMock(vscode.window.showInformationMessage).mockClear();
        asMock(vscode.window.showErrorMessage).mockClear();
        // Reset picker mocks too: per-test `mockResolvedValueOnce(...)`
        // values must not leak into the next command test.
        asMock(vscode.window.showInputBox).mockReset();
        asMock(vscode.window.showInputBox).mockResolvedValue(undefined);
        asMock(vscode.window.showQuickPick).mockReset();
        asMock(vscode.window.showQuickPick).mockResolvedValue(undefined);
    });

    it("spawnRunTerminal passes preserveFocus correctly to terminal.show", async () => {
        const tDefault = {
            name: "test-default",
            show: vi.fn(),
            sendText: vi.fn(),
            dispose: vi.fn(),
        } as unknown as vscode.Terminal;
        const tFocused = {
            name: "test-focused",
            show: vi.fn(),
            sendText: vi.fn(),
            dispose: vi.fn(),
        } as unknown as vscode.Terminal;

        let spawnCount = 0;
        terminalFactory = vi.fn().mockImplementation(() => {
            spawnCount++;
            return spawnCount === 1 ? tDefault : tFocused;
        });

        const ctx = fakePluginContext();
        await spawnRunTerminal(ctx, "Test Default", "echo default");
        expect((tDefault as unknown as { show: ReturnType<typeof vi.fn> }).show).toHaveBeenCalledWith(true);

        await spawnRunTerminal(ctx, "Test Focused", "echo focus", { preserveFocus: false });
        expect((tFocused as unknown as { show: ReturnType<typeof vi.fn> }).show).toHaveBeenCalledWith(false);
    });
});

// ---------------------------------------------------------------------------
// installLicense — QuickPick + LICENSE write + overwrite-confirmation flow.
// ---------------------------------------------------------------------------

// Cast helper — same trick used elsewhere in this file. Avoids
// `as unknown as` casts at every call site.
function asMock<T>(fn: T): ReturnType<typeof vi.fn> {
    return fn as unknown as ReturnType<typeof vi.fn>;
}

async function activateLicensePlugin(): Promise<void> {
    const pCtx = fakePluginContext();
    globalCommandsPlugin.activate(pCtx as never);
}

function getLicenseCallback(): (args?: unknown) => Promise<void> {
    return (
        vscode as unknown as {
            __commands: Map<string, (...a: unknown[]) => unknown>;
        }
    ).__commands.get("superset.installLicense") as (
        args?: unknown
    ) => Promise<void>;
}

describe("installLicense", () => {
    let existsSyncMock: ReturnType<typeof vi.fn>;
    let writeFileMock: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        (
            vscode as unknown as { __commands: Map<string, unknown> }
        ).__commands.clear();
        asMock(vscode.window.showQuickPick).mockReset();
        asMock(vscode.window.showWarningMessage).mockReset();
        asMock(vscode.window.showInformationMessage).mockReset();

        existsSyncMock = fs.existsSync as unknown as ReturnType<typeof vi.fn>;
        writeFileMock = (
            fs.promises as unknown as { writeFile: ReturnType<typeof vi.fn> }
        ).writeFile;
        existsSyncMock.mockReset();
        writeFileMock.mockReset();
        // Default: no LICENSE in the workspace, no throw.
        existsSyncMock.mockReturnValue(false);
        writeFileMock.mockResolvedValue(undefined);
    });

    it("shows the QuickPick with all three license templates and writes the picked one to <workspaceFolder>/LICENSE", async () => {
        // User selects MIT (index 1) from the QuickPick.
        const pickedItem = {
            label: "MIT License",
            description: "Short permissive; widely used, minimal restriction",
            // The handler reads `picked.license.id`, so we mirror the
            // shape of `LicensePickItem` produced by the command.
            license: { id: "MIT", label: "MIT License" },
        };
        asMock(vscode.window.showQuickPick).mockResolvedValueOnce(pickedItem);

        await activateLicensePlugin();
        await getLicenseCallback()();

        // QuickPick was offered the three templates; the order in the
        // production code matches LICENSE_TEMPLATES.
        const showQuickPick = asMock(vscode.window.showQuickPick);
        expect(showQuickPick).toHaveBeenCalledTimes(1);
        const pickItems = showQuickPick.mock.calls[0][0] as Array<{
            label: string;
            description: string;
            license: { id: string; label: string };
        }>;
        expect(pickItems.map((p) => p.license.id)).toEqual([
            "Apache-2.0",
            "MIT",
            "BSD-3-Clause",
        ]);
        expect(pickItems.map((p) => p.label)).toEqual([
            "Apache License 2.0",
            "MIT License",
            "BSD 3-Clause License",
        ]);

        // fs.writeFile was called with the MIT body (no pre-existing
        // file → no overwrite confirmation modal). The path is
        // <workspaceFolder>/LICENSE and the text starts with the MIT
        // banner + copyright line for the current year.
        expect(writeFileMock).toHaveBeenCalledTimes(1);
        const [calledPath, calledText, calledEncoding] = writeFileMock.mock
            .calls[0] as [string, string, string];
        expect(calledPath).toBe(path.join("/ws", "LICENSE"));
        expect(calledEncoding).toBe("utf8");
        expect(calledText).toMatch(/^MIT License\n\nCopyright \(c\) \d{4} /);
        expect(calledText).toMatch(
            /Permission is hereby granted, free of charge/
        );

        // Success toast was shown.
        expect(asMock(vscode.window.showInformationMessage)).toHaveBeenCalledTimes(
            1
        );
        expect(
            asMock(vscode.window.showInformationMessage).mock.calls[0][0]
        ).toMatch(/已安裝 MIT License 至 .*\/LICENSE/);
    });

    it("prompts for confirmation when LICENSE already exists and cancels if the user picks Cancel", async () => {
        existsSyncMock.mockReturnValue(true);
        // QuickPick still runs first (user picks MIT), then the
        // overwrite modal pops up.
        asMock(vscode.window.showQuickPick).mockResolvedValueOnce({
            label: "MIT License",
            description: "Short permissive; widely used, minimal restriction",
            license: { id: "MIT", label: "MIT License" },
        });
        // User picks Cancel on the overwrite modal.
        asMock(vscode.window.showWarningMessage).mockResolvedValueOnce("Cancel");

        await activateLicensePlugin();
        await getLicenseCallback()();

        // Warning was shown with a modal-flag dialog mentioning LICENSE.
        const warn = asMock(vscode.window.showWarningMessage);
        expect(warn).toHaveBeenCalledTimes(1);
        const [warnMsg, warnOpts] = warn.mock.calls[0] as [string, unknown];
        expect(warnMsg).toMatch(/LICENSE 已存在/);
        expect(warnOpts).toEqual({ modal: true });

        // Because the user picked Cancel, no file was written and no
        // success toast appeared.
        expect(writeFileMock).not.toHaveBeenCalled();
        expect(
            asMock(vscode.window.showInformationMessage)
        ).not.toHaveBeenCalled();
    });

    it("overwrites the existing LICENSE when the user picks Overwrite on the confirmation modal", async () => {
        existsSyncMock.mockReturnValue(true);
        asMock(vscode.window.showQuickPick).mockResolvedValueOnce({
            label: "BSD 3-Clause License",
            description: "Permissive + non-endorsement clause",
            license: { id: "BSD-3-Clause", label: "BSD 3-Clause License" },
        });
        asMock(vscode.window.showWarningMessage).mockResolvedValueOnce(
            "Overwrite"
        );

        await activateLicensePlugin();
        await getLicenseCallback()();

        // The confirmation ran, the user accepted, and the BSD-3 file
        // was written.
        expect(writeFileMock).toHaveBeenCalledTimes(1);
        const [, calledText] = writeFileMock.mock.calls[0] as [string, string];
        expect(calledText).toMatch(/^BSD 3-Clause License\n\nCopyright \(c\) \d{4}/);
        expect(calledText).toMatch(/Neither the name of the copyright holder/);
    });

    it("skips the QuickPick when licenseId is passed as an arg and writes the requested license", async () => {
        // Programmatic caller (e.g. a future TreeView menu) bypasses
        // the dialog. `force: true` skips the overwrite modal too so
        // we can assert the write in isolation.
        existsSyncMock.mockReturnValue(true);
        await activateLicensePlugin();
        await getLicenseCallback()({
            licenseId: "Apache-2.0",
            force: true,
        });

        // No QuickPick and no overwrite warning.
        expect(asMock(vscode.window.showQuickPick)).not.toHaveBeenCalled();
        expect(asMock(vscode.window.showWarningMessage)).not.toHaveBeenCalled();

        expect(writeFileMock).toHaveBeenCalledTimes(1);
        const [, calledText] = writeFileMock.mock.calls[0] as [string, string];
        // Apache body has its own banner; the year placeholder is
        // resolved at write-time from `new Date().getFullYear()`.
        expect(calledText).toMatch(/Apache License\n\s+Version 2\.0/);
        expect(calledText).toMatch(
            new RegExp(`Copyright ${new Date().getFullYear()} \\[name of copyright owner\\]`)
        );
    });

    it("populates each QuickPick item's detail field with the license summary so the user can compare options before picking", async () => {
        // No user pick needed for this assertion — we only care about
        // the items offered to showQuickPick, not the result.
        asMock(vscode.window.showQuickPick).mockResolvedValueOnce(undefined);

        await activateLicensePlugin();
        await getLicenseCallback()();

        const showQuickPick = asMock(vscode.window.showQuickPick);
        expect(showQuickPick).toHaveBeenCalledTimes(1);
        const pickItems = showQuickPick.mock.calls[0][0] as Array<{
            license: { id: string };
            detail?: string;
        }>;

        // Every item must carry a non-empty detail that mentions
        // Permissions / Conditions / Limitations — that's the
        // tradeoff lens the user reads while arrowing through.
        expect(pickItems).toHaveLength(3);
        for (const item of pickItems) {
            expect(item.detail, `${item.license.id} missing detail`).toBeTruthy();
            expect(item.detail).toMatch(/Permissions/);
            expect(item.detail).toMatch(/Conditions/);
            expect(item.detail).toMatch(/Limitations/);
        }

        // BSD-3-Clause's non-endorsement clause is its distinguishing
        // condition; lock that down so a future template edit can't
        // silently drop it.
        const bsd = pickItems.find((p) => p.license.id === "BSD-3-Clause");
        expect(bsd?.detail).toMatch(/non-endorsement/);
    });
});
