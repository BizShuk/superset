import { describe, expect, it } from "vitest";
import {
    parseSubmoduleStatus,
    readCurrentRepoFolders,
    resolveSubmodulePath,
    type GitRunner,
} from "../src/cliLauncher/currentRepo";

const HOME = "/Users/tester";
const PLATFORM = `${HOME}/projects/platform`;
const SUPERSET = `${PLATFORM}/superset`;

describe("current repo scope", () => {
    it("parses submodule status lines and drops the describe suffix", () => {
        expect(
            parseSubmoduleStatus(
                [
                    ` abcdef1 ${"superset"} (heads/master)`,
                    `+1234567 vendor/lib (v1.2.3)`,
                    `-89abcde missing (remotes/origin/HEAD)`,
                    "Uffff123 conflicted (heads/main)",
                    "not a status line",
                    ` abcdef1 ${"superset"} (heads/master)`,
                ].join("\n")
            )
        ).toEqual(["superset", "vendor/lib", "missing", "conflicted"]);
    });

    it("keeps a submodule path inside the toplevel and rejects escapes", () => {
        expect(resolveSubmodulePath(PLATFORM, "superset")).toBe(SUPERSET);
        expect(resolveSubmodulePath(PLATFORM, "vendor/lib")).toBe(
            `${PLATFORM}/vendor/lib`
        );
        expect(resolveSubmodulePath(PLATFORM, "../outside")).toBeUndefined();
        expect(resolveSubmodulePath(PLATFORM, "/etc/passwd")).toBeUndefined();
        expect(resolveSubmodulePath(PLATFORM, ".")).toBeUndefined();
    });

    it("lists each workspace toplevel once with sorted submodules", async () => {
        const git: GitRunner = async (cwd, args) => {
            if (args[0] === "rev-parse") {
                if (cwd === `${SUPERSET}/src` || cwd === SUPERSET) {
                    return `${SUPERSET}\n`;
                }
                if (cwd === `${HOME}/projects/ai`) {
                    return `${HOME}/projects/ai\n`;
                }
                return undefined;
            }
            if (cwd === SUPERSET) {
                return " abcdef1 tools/voice (heads/master)\n+1234567 docs (v1)\n";
            }
            return " abcdef1 sessiond (heads/main)\n";
        };

        await expect(
            readCurrentRepoFolders(
                [
                    `${SUPERSET}/src`,
                    SUPERSET,
                    `${HOME}/projects/ai`,
                    `${HOME}/not-a-repo`,
                ],
                [],
                HOME,
                git
            )
        ).resolves.toEqual([
            {
                entry: {
                    id: SUPERSET,
                    label: "superset",
                    path: SUPERSET,
                },
                children: [
                    {
                        id: `${SUPERSET}/docs`,
                        label: "docs",
                        path: `${SUPERSET}/docs`,
                    },
                    {
                        id: `${SUPERSET}/tools/voice`,
                        label: "voice",
                        path: `${SUPERSET}/tools/voice`,
                    },
                ],
            },
            {
                entry: {
                    id: `${HOME}/projects/ai`,
                    label: "ai",
                    path: `${HOME}/projects/ai`,
                },
                children: [
                    {
                        id: `${HOME}/projects/ai/sessiond`,
                        label: "sessiond",
                        path: `${HOME}/projects/ai/sessiond`,
                    },
                ],
            },
        ]);
    });

    it("omits a hidden toplevel and a hidden submodule", async () => {
        const git: GitRunner = async (cwd, args) => {
            if (args[0] === "rev-parse") {
                return cwd === PLATFORM ? `${PLATFORM}\n` : `${SUPERSET}\n`;
            }
            return cwd === SUPERSET
                ? " abcdef1 nested (heads/master)\n abcdef2 tools (heads/master)\n"
                : "";
        };

        await expect(
            readCurrentRepoFolders(
                [PLATFORM, SUPERSET],
                [`${HOME}/projects/other`, `${SUPERSET}/tools`],
                HOME,
                git
            )
        ).resolves.toEqual([
            {
                entry: {
                    id: PLATFORM,
                    label: "platform",
                    path: PLATFORM,
                },
                children: [],
            },
            {
                entry: {
                    id: SUPERSET,
                    label: "superset",
                    path: SUPERSET,
                },
                children: [
                    {
                        id: `${SUPERSET}/nested`,
                        label: "nested",
                        path: `${SUPERSET}/nested`,
                    },
                ],
            },
        ]);
    });
});
