import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginContext } from "../src/plugin";

const mocks = vi.hoisted(() => ({
    commands: new Map<string, () => Promise<void>>(),
    writeText: vi.fn(async (_text: string) => undefined),
    showInformationMessage: vi.fn(async (_message: string) => undefined),
    getDiagnostics: vi.fn((): unknown[] => []),
}));

vi.mock("vscode", () => ({
    commands: {
        registerCommand: (id: string, handler: () => Promise<void>) => {
            mocks.commands.set(id, handler);
            return { dispose: () => mocks.commands.delete(id) };
        },
    },
    env: { clipboard: { writeText: mocks.writeText } },
    languages: { getDiagnostics: mocks.getDiagnostics },
    window: { showInformationMessage: mocks.showInformationMessage },
    workspace: {
        asRelativePath: (uri: { fsPath: string }) =>
            uri.fsPath.replace("/repo/", ""),
    },
}));

const { problemsPlugin } = await import("../src/problems/plugin");

function uri(fsPath: string, scheme = "file") {
    return { scheme, fsPath, toString: () => `${scheme}:${fsPath}` };
}

function diagnostic(
    line: number,
    severity: number,
    message: string,
    extra: object = {}
) {
    return { range: { start: { line, character: 4 } }, severity, message, ...extra };
}

describe("superset.copyProblems", () => {
    beforeEach(async () => {
        vi.clearAllMocks();
        await problemsPlugin.activate({
            registerDisposable: vi.fn(),
        } as unknown as PluginContext);
    });

    const run = () => mocks.commands.get("superset.copyProblems")!();

    it("copies sorted problems with one-based positions and omits hints", async () => {
        mocks.getDiagnostics.mockReturnValue([
            [
                uri("/repo/src/b.ts"),
                [
                    diagnostic(9, 1, "unused", {
                        source: "eslint",
                        code: { value: "no-unused-vars", target: {} },
                    }),
                    diagnostic(1, 0, "bad type\nmore detail", {
                        source: "ts",
                        code: 2322,
                    }),
                    diagnostic(0, 3, "hint"),
                ],
            ],
            [uri("/repo/src/a.ts"), [diagnostic(0, 2, "note")]],
            [uri("Untitled-1", "untitled"), [diagnostic(0, 0, "draft")]],
        ]);

        await run();

        expect(mocks.writeText).toHaveBeenCalledExactlyOnceWith(
            [
                "src/a.ts:1:5: info: note",
                "src/b.ts:2:5: error: bad type\n    more detail [ts 2322]",
                "src/b.ts:10:5: warning: unused [eslint no-unused-vars]",
                "untitled:Untitled-1:1:5: error: draft",
            ].join("\n")
        );
        expect(mocks.showInformationMessage).toHaveBeenCalledWith(
            "Superset: 已複製 4 個 problem"
        );
    });

    it("leaves the clipboard untouched when there are no problems", async () => {
        mocks.getDiagnostics.mockReturnValue([]);
        await run();
        expect(mocks.writeText).not.toHaveBeenCalled();
    });
});
