// `git diff --numstat` 的解析與 description 格式化。純字串進出,
// 不 spawn 任何行程。

import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, it, expect, vi } from "vitest";
import {
    formatGitFolderStatus,
    isGitFolderUnsynced,
    matchesSyncFilter,
    nextSyncFilterMode,
    parseAheadBehind,
    parseNumstat,
    readGitFolderStatus,
    runGitFolderSync,
    type GitFolderStatus,
} from "../src/cliLauncher/gitStatus";

const execFileAsync = promisify(execFile);

async function git(cwd: string, args: readonly string[]): Promise<void> {
    await execFileAsync("git", [...args], { cwd });
}

/** 測試只在意其中一兩個欄位;其餘補成「乾淨且與遠端同步」。 */
function status(partial: Partial<GitFolderStatus>): GitFolderStatus {
    return {
        branch: "master",
        added: 0,
        removed: 0,
        ahead: 0,
        behind: 0,
        hasUpstream: true,
        ...partial,
    };
}

describe("parseNumstat", () => {
    it("returns zeros for an empty diff", () => {
        expect(parseNumstat("")).toEqual({ added: 0, removed: 0 });
    });

    it("sums added and removed lines across files", () => {
        const output = [
            "12\t3\tsrc/tree.ts",
            "0\t7\tsrc/gone.ts",
            "5\t0\tdocs/new.md",
            "",
        ].join("\n");

        expect(parseNumstat(output)).toEqual({ added: 17, removed: 10 });
    });

    it("skips binary files reported as dashes", () => {
        const output = ["-\t-\tpkg/logo.png", "4\t1\tREADME.md"].join("\n");

        expect(parseNumstat(output)).toEqual({ added: 4, removed: 1 });
    });

    it("ignores malformed lines", () => {
        expect(parseNumstat("garbage\n\n3\t2\tsrc/a.ts\n")).toEqual({
            added: 3,
            removed: 2,
        });
    });
});

describe("parseAheadBehind", () => {
    it("reads left as behind and right as ahead", () => {
        expect(parseAheadBehind("2\t5\n")).toEqual({
            ahead: 5,
            behind: 2,
            hasUpstream: true,
        });
    });

    it("reports an in-sync branch as a real zero", () => {
        expect(parseAheadBehind("0\t0\n")).toEqual({
            ahead: 0,
            behind: 0,
            hasUpstream: true,
        });
    });

    it("marks a missing upstream apart from an in-sync branch", () => {
        for (const output of [undefined, "", "garbage"]) {
            expect(parseAheadBehind(output)).toEqual({
                ahead: 0,
                behind: 0,
                hasUpstream: false,
            });
        }
    });
});

describe("formatGitFolderStatus", () => {
    it("always renders the divergence from the upstream", () => {
        expect(formatGitFolderStatus(status({ branch: "master" }))).toBe(
            "master↑0↓0"
        );
        expect(
            formatGitFolderStatus(
                status({ branch: "master", ahead: 3, behind: 1 })
            )
        ).toBe("master↑3↓1");
    });

    it("keeps the zero side so the pair always reads the same way", () => {
        expect(formatGitFolderStatus(status({ ahead: 2 }))).toBe("master↑2↓0");
        expect(formatGitFolderStatus(status({ behind: 4 }))).toBe(
            "master↑0↓4"
        );
    });

    it("omits the divergence when the branch has no upstream", () => {
        expect(
            formatGitFolderStatus(
                status({ branch: "w-cli-git", hasUpstream: false })
            )
        ).toBe("w-cli-git");
    });

    it("appends the line deltas only when there are changes", () => {
        expect(
            formatGitFolderStatus(
                status({ branch: "master", added: 12, removed: 3 })
            )
        ).toBe("master↑0↓0(+12,-3)");
        expect(
            formatGitFolderStatus(status({ branch: "master", added: 5 }))
        ).toBe("master↑0↓0(+5,-0)");
    });

    it("renders nothing when there is no git information", () => {
        expect(formatGitFolderStatus(undefined)).toBe("");
    });

    it("renders nothing when the branch could not be resolved", () => {
        expect(
            formatGitFolderStatus(status({ branch: "", added: 5, removed: 5 }))
        ).toBe("");
    });
});

describe("runGitFolderSync", () => {
    it("runs git pull in the repository folder and returns combined output", async () => {
        const execGit = vi.fn().mockResolvedValue({
            stdout: "Already up to date.\n",
            stderr: "",
        });

        const output = await runGitFolderSync("/opt/repo", "pull", {
            hasGitMarker: async () => true,
            execGit,
        });

        expect(execGit).toHaveBeenCalledWith("/opt/repo", ["pull"], 60_000);
        expect(output).toBe("Already up to date.");
    });

    it("runs git push in the repository folder", async () => {
        const execGit = vi.fn().mockResolvedValue({
            stdout: "",
            stderr: "Everything up-to-date\n",
        });

        const output = await runGitFolderSync("/opt/repo", "push", {
            hasGitMarker: async () => true,
            execGit,
        });

        expect(execGit).toHaveBeenCalledWith("/opt/repo", ["push"], 60_000);
        expect(output).toBe("Everything up-to-date");
    });

    it("runs git pull then git push for sync and combines outputs", async () => {
        const execGit = vi
            .fn()
            .mockResolvedValueOnce({
                stdout: "Already up to date.\n",
                stderr: "",
            })
            .mockResolvedValueOnce({
                stdout: "",
                stderr: "Everything up-to-date\n",
            });

        const output = await runGitFolderSync("/opt/repo", "sync", {
            hasGitMarker: async () => true,
            execGit,
        });

        expect(execGit).toHaveBeenNthCalledWith(
            1,
            "/opt/repo",
            ["pull"],
            60_000
        );
        expect(execGit).toHaveBeenNthCalledWith(
            2,
            "/opt/repo",
            ["push"],
            60_000
        );
        expect(output).toBe("Already up to date.\nEverything up-to-date");
    });

    it("stops sync before git push when git pull fails", async () => {
        const execGit = vi.fn().mockRejectedValueOnce({
            stderr: "error: cannot pull with rebase\n",
            message: "Command failed",
        });

        await expect(
            runGitFolderSync("/opt/repo", "sync", {
                hasGitMarker: async () => true,
                execGit,
            })
        ).rejects.toThrow("error: cannot pull with rebase");
        expect(execGit).toHaveBeenCalledTimes(1);
    });

    it("rejects folders without their own .git marker without invoking git", async () => {
        const execGit = vi.fn();

        await expect(
            runGitFolderSync("/opt/category", "pull", {
                hasGitMarker: async () => false,
                execGit,
            })
        ).rejects.toThrow("此資料夾不是 Git repository");
        expect(execGit).not.toHaveBeenCalled();
    });

    it("surfaces stderr details when git fails", async () => {
        const execGit = vi.fn().mockRejectedValue({
            stderr: "fatal: No configured push destination.\n",
            message: "Command failed",
        });

        await expect(
            runGitFolderSync("/opt/repo", "push", {
                hasGitMarker: async () => true,
                execGit,
            })
        ).rejects.toThrow("fatal: No configured push destination.");
    });
});

describe("sync filter helpers", () => {
    it("cycles all -> synced -> unsynced -> all", () => {
        expect(nextSyncFilterMode("all")).toBe("synced");
        expect(nextSyncFilterMode("synced")).toBe("unsynced");
        expect(nextSyncFilterMode("unsynced")).toBe("all");
    });

    it("classifies clean upstream-synced and clean no-upstream repos as synced", () => {
        for (const clean of [
            status({ hasUncommitted: false }),
            status({ hasUpstream: false, hasUncommitted: false }),
        ]) {
            expect(isGitFolderUnsynced(clean)).toBe(false);
            expect(matchesSyncFilter(clean, "synced")).toBe(true);
            expect(matchesSyncFilter(clean, "unsynced")).toBe(false);
            expect(matchesSyncFilter(clean, "all")).toBe(true);
        }
    });

    it("classifies behind, ahead, diff lines, and uncommitted repos as unsynced (including no-upstream with changes)", () => {
        const cases: Array<Partial<GitFolderStatus>> = [
            { behind: 1 },
            { ahead: 2 },
            { added: 3 },
            { removed: 1 },
            { hasUncommitted: true },
            { hasUpstream: false, hasUncommitted: true },
        ];
        for (const partial of cases) {
            const s = status(partial);
            expect(isGitFolderUnsynced(s)).toBe(true);
            expect(matchesSyncFilter(s, "unsynced")).toBe(true);
            expect(matchesSyncFilter(s, "synced")).toBe(false);
        }
    });

    it("excludes non-git entries when filtering by synced or unsynced", () => {
        expect(matchesSyncFilter(undefined, "all")).toBe(true);
        expect(matchesSyncFilter(undefined, "synced")).toBe(false);
        expect(matchesSyncFilter(undefined, "unsynced")).toBe(false);
    });
});

describe("readGitFolderStatus diff line counts", () => {
    it("counts staged files and net edits against empty tree on an unborn HEAD", async () => {
        const repo = await mkdtemp(join(tmpdir(), "superset-git-unborn-"));
        try {
            await git(repo, ["init"]);
            await writeFile(join(repo, "a.txt"), "one\ntwo\n");
            await git(repo, ["add", "a.txt"]);

            const stagedOnly = await readGitFolderStatus(repo);
            expect(stagedOnly?.added).toBe(2);
            expect(stagedOnly?.removed).toBe(0);
            expect(stagedOnly?.hasUncommitted).toBe(true);

            // Modifying the staged file counts net diff vs empty tree, without double-counting.
            await writeFile(join(repo, "a.txt"), "one\nTWO\nthree\n");
            const mixed = await readGitFolderStatus(repo);
            expect(mixed?.added).toBe(3);
            expect(mixed?.removed).toBe(0);
        } finally {
            await rm(repo, { recursive: true, force: true });
        }
    });

    it("counts staged additions, deletions, and modifications when HEAD exists", async () => {
        const repo = await mkdtemp(join(tmpdir(), "superset-git-staged-"));
        try {
            await git(repo, ["init"]);
            await git(repo, ["config", "user.email", "test@example.com"]);
            await git(repo, ["config", "user.name", "Test"]);
            await writeFile(join(repo, "base.txt"), "a\nb\n");
            await writeFile(join(repo, "drop.txt"), "x\ny\n");
            await git(repo, ["add", "."]);
            await git(repo, ["commit", "-m", "init"]);

            await writeFile(join(repo, "new.txt"), "n1\nn2\nn3\n");
            await writeFile(join(repo, "base.txt"), "a\nB\n");
            await git(repo, ["rm", "drop.txt"]);
            await git(repo, ["add", "new.txt", "base.txt"]);

            const result = await readGitFolderStatus(repo);
            expect(result?.added).toBe(4);
            expect(result?.removed).toBe(3);
            expect(result?.hasUncommitted).toBe(true);
        } finally {
            await rm(repo, { recursive: true, force: true });
        }
    });

    it("counts staged files on a SHA-256 repository with an unborn HEAD", async () => {
        const repo = await mkdtemp(join(tmpdir(), "superset-git-sha256-"));
        try {
            await git(repo, ["init", "--object-format=sha256"]);
            await writeFile(join(repo, "a.txt"), "one\ntwo\nthree\n");
            await git(repo, ["add", "a.txt"]);

            const result = await readGitFolderStatus(repo);
            expect(result?.added).toBe(3);
            expect(result?.removed).toBe(0);
            expect(result?.hasUncommitted).toBe(true);
        } finally {
            await rm(repo, { recursive: true, force: true });
        }
    });
});
