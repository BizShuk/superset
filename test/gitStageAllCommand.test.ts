import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginContext } from "../src/plugin";

const mocks = vi.hoisted(() => ({
    repositories: [] as unknown[],
    showErrorMessage: vi.fn(async (_message: string) => undefined),
    showWarningMessage: vi.fn(
        async (): Promise<string | undefined> => undefined
    ),
}));

vi.mock("vscode", () => ({
    extensions: {
        getExtension: () => ({
            isActive: true,
            exports: { getAPI: () => ({ repositories: mocks.repositories }) },
        }),
    },
    window: {
        showErrorMessage: mocks.showErrorMessage,
        showWarningMessage: mocks.showWarningMessage,
    },
}));

const { stageAll } = await import("../src/git/stageAll");

const ctx = { log: vi.fn() } as unknown as PluginContext;

function repository(fsPath: string, mergeChanges: unknown[] = []) {
    return {
        rootUri: { fsPath },
        state: { remotes: [], mergeChanges },
        add: vi.fn(async (_paths: string[]) => undefined),
    };
}

function run(fsPath: string): Promise<void> {
    return stageAll({ rootUri: { fsPath } as never }, ctx);
}

describe("Source Control Stage All", () => {
    beforeEach(() => {
        mocks.repositories.splice(0);
        vi.clearAllMocks();
        mocks.showWarningMessage.mockResolvedValue(undefined);
    });

    it("stages only the repository whose title button was clicked", async () => {
        const parent = repository("/repo");
        const submodule = repository("/repo/sub");
        mocks.repositories.push(parent, submodule);

        await run("/repo/sub");

        expect(submodule.add).toHaveBeenCalledWith([]);
        expect(parent.add).not.toHaveBeenCalled();
        expect(mocks.showWarningMessage).not.toHaveBeenCalled();
    });

    it("does not stage conflicts when the confirmation is cancelled", async () => {
        const repo = repository("/repo", [{}]);
        mocks.repositories.push(repo);

        await run("/repo");

        expect(mocks.showWarningMessage).toHaveBeenCalledOnce();
        expect(repo.add).not.toHaveBeenCalled();
    });

    it("stages conflicts after confirmation", async () => {
        const repo = repository("/repo", [{}]);
        mocks.repositories.push(repo);
        mocks.showWarningMessage.mockResolvedValue("Stage All");

        await run("/repo");

        expect(repo.add).toHaveBeenCalledWith([]);
    });

    it("reports an unknown repository and a failed add", async () => {
        const repo = repository("/repo");
        repo.add.mockRejectedValue(new Error("index.lock exists"));
        mocks.repositories.push(repo);

        await run("/repo/unopened");
        expect(repo.add).not.toHaveBeenCalled();
        expect(mocks.showErrorMessage).toHaveBeenCalledOnce();

        await run("/repo");
        expect(mocks.showErrorMessage).toHaveBeenLastCalledWith(
            expect.stringContaining("index.lock exists")
        );
    });
});
