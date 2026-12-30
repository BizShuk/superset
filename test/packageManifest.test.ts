import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

interface ManifestMenuItem {
    readonly command: string;
    readonly when?: string;
    readonly group?: string;
}

interface ManifestCommand {
    readonly command: string;
    readonly title: string;
    readonly icon?: string;
}

interface ManifestView {
    readonly id: string;
    readonly name: string;
    readonly contextualTitle?: string;
    readonly visibility?: string;
    readonly initialSize?: number;
    readonly type?: string;
}

interface SupersetManifest {
    readonly icon?: string;
    readonly enabledApiProposals?: string[];
    readonly contributes: {
        readonly commands: ManifestCommand[];
        readonly menus: Record<string, ManifestMenuItem[]>;
        readonly views: Record<string, ManifestView[]>;
        readonly [key: string]: unknown;
    };
}

const manifestPath = fileURLToPath(
    new URL("../package.json", import.meta.url)
);
const manifest = JSON.parse(
    readFileSync(manifestPath, "utf8")
) as SupersetManifest;

describe("Manifest assets", () => {
    it("uses only pkg/resources manifest assets", () => {
        expect(manifest.icon).toBe("pkg/resources/icon.png");
        for (const command of manifest.contributes.commands) {
            if (command.icon && !command.icon.startsWith("$(")) {
                expect(command.icon).toMatch(/^pkg\/resources\//);
            }
        }
    });
});

describe("Removed SCM Graph reset", () => {
    it("declares no Proposed API", () => {
        expect(manifest.enabledApiProposals).toBeUndefined();
    });

    it("declares neither reset commands nor a history-item menu", () => {
        const commandIDs = manifest.contributes.commands.map(
            (command) => command.command
        );
        expect(commandIDs).not.toContain("superset.gitResetSoft");
        expect(commandIDs).not.toContain("superset.gitResetHard");
        expect(
            manifest.contributes.menus["scm/historyItem/context"]
        ).toBeUndefined();
    });

    it("does not leave SCM menu ids at the wrong contributes level", () => {
        expect(
            manifest.contributes["scm/historyItem/context"]
        ).toBeUndefined();
        expect(
            manifest.contributes["scm/graph/context"]
        ).toBeUndefined();
    });
});

describe("Removed Overall panel", () => {
    it("declares neither the Overall view container nor its views", () => {
        expect(manifest.contributes.views["superset-overall"]).toBeUndefined();
        expect(
            manifest.contributes.viewsContainers.activitybar.map(
                (c: { id: string }) => c.id
            )
        ).toEqual(["superset"]);
    });

    it("declares no superset.projectsTodo* command or menu entry", () => {
        const commandIds = manifest.contributes.commands.map(
            (c: { command: string }) => c.command
        );
        expect(
            commandIds.filter((id: string) =>
                id.startsWith("superset.projectsTodo")
            )
        ).toEqual([]);
        expect(commandIds).not.toContain("superset.focusOverallView");

        const menuEntries = Object.values(
            manifest.contributes.menus as Record<
                string,
                Array<{ command: string; when?: string }>
            >
        ).flat();
        for (const entry of menuEntries) {
            expect(entry.command.startsWith("superset.projectsTodo")).toBe(
                false
            );
            expect(entry.when ?? "").not.toContain("projectsTodo");
        }
    });

    it("declares no superset.todo* left-panel command or menu entry", () => {
        const commandIds = manifest.contributes.commands.map(
            (c: { command: string }) => c.command
        );
        expect(
            commandIds.filter(
                (id: string) =>
                    id.startsWith("superset.todo") &&
                    !id.startsWith("superset.todoPreview") &&
                    id !== "superset.todoTogglePreview"
            )
        ).toEqual([]);
        expect(commandIds).not.toContain("superset.openProject");

        const menuEntries = Object.values(
            manifest.contributes.menus as Record<
                string,
                Array<{ command: string; when?: string }>
            >
        ).flat();
        for (const entry of menuEntries) {
            expect(entry.command).not.toBe("superset.openProject");
            if (
                !entry.command.startsWith("superset.todoPreview") &&
                entry.command !== "superset.todoTogglePreview"
            ) {
                expect(entry.command.startsWith("superset.todo")).toBe(false);
            }
            expect(entry.when ?? "").not.toMatch(/view == superset\.todo\b/);
        }
    });
});

describe("Superset view layout manifest contributions", () => {
    it("declares the requested initial visibility and relative size for every view", () => {
        expect(manifest.contributes.views.superset).toEqual([
            {
                id: "superset.cliLauncher.paths",
                name: "Repo",
                contextualTitle: "SuperSet",
            },
            {
                id: "superset.cliLauncher.changes",
                name: "Change",
                contextualTitle: "SuperSet",
            },
            {
                id: "superset.mdns",
                name: "MDNS",
                contextualTitle: "SuperSet",
                visibility: "hidden",
                initialSize: 3,
            },
            {
                id: "superset.topology",
                name: "Topology",
                contextualTitle: "SuperSet",
                visibility: "hidden",
                initialSize: 3,
            },
            {
                id: "superset.sessions",
                name: "Sessions",
                contextualTitle: "SuperSet",
                visibility: "collapsed",
                initialSize: 3,
            },
            {
                id: "superset.npmScripts",
                name: "NPM Scripts",
                contextualTitle: "SuperSet",
                visibility: "collapsed",
            },
        ]);
        expect(manifest.contributes.views.npmScripts).toBeUndefined();
    });

    it("binds ctrl+cmd+s on macOS to focus the Superset view", () => {
        const containers = manifest.contributes.viewsContainers as {
            activitybar: { id: string; title: string; icon: string }[];
        };
        expect(
            containers.activitybar.find((c) => c.id === "superset")?.title
        ).toBe("SuperSet (⌃⌘S)");
        expect(manifest.contributes.keybindings).toContainEqual({
            command: "superset.focusView",
            key: "ctrl+alt+s",
            mac: "ctrl+cmd+s",
        });
    });
});

describe("CLI Launcher manifest contributions", () => {
    interface ManifestConfigBlock {
        readonly title: string;
        readonly properties: Record<string, Record<string, unknown>>;
    }

    const VIEW_ID = "superset.cliLauncher.paths";
    const titles = new Map(
        manifest.contributes.commands.map((c) => [c.command, c.title])
    );

    it("places Repo and Change as the first two panels in the Superset container", () => {
        const containers = manifest.contributes.viewsContainers as {
            activitybar: { id: string; title: string; icon: string }[];
        };
        expect(
            containers.activitybar.find((c) => c.id === "cli")
        ).toBeUndefined();
        expect(manifest.contributes.views.cli).toBeUndefined();
        expect(manifest.contributes.views.superset.slice(0, 2)).toEqual([
            { id: VIEW_ID, name: "Repo", contextualTitle: "SuperSet" },
            {
                id: "superset.cliLauncher.changes",
                name: "Change",
                contextualTitle: "SuperSet",
            },
        ]);
    });

    it("publishes one command per agent button plus git sync and path-list commands", () => {
        expect(titles.get("superset.cliLauncherRunClaude")).toBe(
            "Open with Claude"
        );
        expect(titles.get("superset.cliLauncherRunAgy")).toBe("Open with Agy");
        expect(titles.has("superset.cliLauncherRunCodex")).toBe(false);
        expect(titles.has("superset.cliLauncherRunGrok")).toBe(false);
        expect(titles.get("superset.cliLauncherGitPull")).toBe("Git Pull");
        expect(titles.get("superset.cliLauncherGitPush")).toBe("Git Push");
        expect(titles.get("superset.cliLauncherGitSync")).toBe(
            "Git Sync (Pull & Push)"
        );
        expect(titles.get("superset.cliLauncherOpen")).toBe(
            "Open Terminal at Path"
        );
        expect(titles.get("superset.cliLauncherOpenNewWindow")).toBe(
            "Open in New Window"
        );
        expect(titles.get("superset.cliLauncherCreateSubfolder")).toBe(
            "Create Subfolder"
        );
        expect(titles.get("superset.cliLauncherAddPath")).toBe("Pin Path");
        expect(titles.get("superset.cliLauncherAddPathToFocus")).toBe(
            "Add to Focus List"
        );
        expect(titles.get("superset.cliLauncherRemovePathFromFocus")).toBe(
            "Remove from Focus List"
        );
        expect(titles.get("superset.cliLauncherScopeCurrent")).toBe(
            "Scope: Current Path (Switch to Focused)"
        );
        expect(titles.get("superset.cliLauncherScopeFocused")).toBe(
            "Scope: Focused Paths (Switch to All)"
        );
        expect(titles.get("superset.cliLauncherScopeAll")).toBe(
            "Scope: All Paths (Switch to Current Path)"
        );
        expect(titles.get("superset.cliLauncherUnfoldAll")).toBe("Unfold All");
        expect(titles.get("superset.cliLauncherFoldAll")).toBe("Fold All");
        expect(titles.has("superset.cliLauncherExpandAll")).toBe(false);
        expect(titles.get("superset.cliLauncherSyncFilterAll")).toBe(
            "Sync Filter: All (Switch to Synced)"
        );
        expect(titles.get("superset.cliLauncherSyncFilterSynced")).toBe(
            "Sync Filter: Synced (Switch to Unsynced)"
        );
        expect(titles.get("superset.cliLauncherSyncFilterUnsynced")).toBe(
            "Sync Filter: Unsynced (Switch to All)"
        );
        expect(titles.get("superset.cliLauncherRemovePath")).toBe(
            "Remove from Panel"
        );
        expect(titles.get("superset.cliLauncherRestoreHidden")).toBe(
            "Restore Hidden Paths"
        );
        expect(titles.get("superset.cliLauncherCopyAllPaths")).toBe(
            "Copy All Paths"
        );
        expect(titles.get("superset.cliLauncherRefresh")).toBe("Refresh");
        expect(titles.get("superset.cliLauncherFilter")).toBe("Filter Paths");
        expect(titles.get("superset.cliLauncherStageChanges")).toBe(
            "Stage Changes"
        );
        expect(titles.get("superset.cliLauncherUnstageChanges")).toBe(
            "Unstage Changes"
        );
        expect(titles.get("superset.cliLauncherDiscardChanges")).toBe(
            "Discard Changes"
        );
        expect(titles.has("superset.cliLauncherOpenSourceControl")).toBe(false);
        expect(titles.has("superset.cliLauncherCommitStaged")).toBe(false);
        expect(titles.has("superset.cliLauncherGenerateCommitMessage")).toBe(
            false
        );
        expect(titles.has("superset.cliLauncherClearFilter")).toBe(false);

    });

    it("keeps native Filter bound to cmd+f without a title-bar button", () => {
        const titleMenu = manifest.contributes.menus["view/title"].filter(
            (m) => m.command?.startsWith("superset.cliLauncher")
        );
        expect(
            titleMenu.find((m) => m.command === "superset.cliLauncherFilter")
        ).toBeUndefined();
        expect(
            titleMenu.find(
                (m) => m.command === "superset.cliLauncherClearFilter"
            )
        ).toBeUndefined();
    });

    it("offers a three-state Scope toggle in the CLI title bar", () => {
        const titleMenu = manifest.contributes.menus["view/title"];
        expect(titleMenu).toContainEqual({
            command: "superset.cliLauncherScopeCurrent",
            when: `view == ${VIEW_ID} && superset.cliLauncher.scope == 'current'`,
            group: "navigation@2",
        });
        expect(titleMenu).toContainEqual({
            command: "superset.cliLauncherScopeFocused",
            when: `view == ${VIEW_ID} && superset.cliLauncher.scope == 'focused'`,
            group: "navigation@2",
        });
        expect(titleMenu).toContainEqual({
            command: "superset.cliLauncherScopeAll",
            when: `view == ${VIEW_ID} && superset.cliLauncher.scope != 'current' && superset.cliLauncher.scope != 'focused'`,
            group: "navigation@2",
        });
    });

    it("offers a Fold/Unfold toggle and Refresh from Repo view", () => {
        const refreshEntries = manifest.contributes.menus["view/title"].filter(
            (item) => item.command === "superset.cliLauncherRefresh"
        );
        expect(refreshEntries).toEqual([
            {
                command: "superset.cliLauncherRefresh",
                when: `view == ${VIEW_ID}`,
                group: "navigation@7",
            },
            {
                command: "superset.cliLauncherRefresh",
                when: "view == superset.cliLauncher.changes",
                group: "navigation@2",
            },
        ]);
        expect(manifest.contributes.menus["view/title"]).toContainEqual({
            command: "superset.cliLauncherUnfoldAll",
            when: `view == ${VIEW_ID} && !superset.cliLauncher.allExpanded`,
            group: "navigation@6",
        });
        expect(manifest.contributes.menus["view/title"]).toContainEqual({
            command: "superset.cliLauncherFoldAll",
            when: `view == ${VIEW_ID} && superset.cliLauncher.allExpanded`,
            group: "navigation@6",
        });
    });

    it("offers a three-state sync filter toggle in the CLI title bar", () => {
        const titleMenu = manifest.contributes.menus["view/title"];
        expect(titleMenu).toContainEqual({
            command: "superset.cliLauncherSyncFilterAll",
            when: `view == ${VIEW_ID} && superset.cliLauncher.syncFilter == 'all'`,
            group: "navigation@3",
        });
        expect(titleMenu).toContainEqual({
            command: "superset.cliLauncherSyncFilterSynced",
            when: `view == ${VIEW_ID} && superset.cliLauncher.syncFilter == 'synced'`,
            group: "navigation@3",
        });
        expect(titleMenu).toContainEqual({
            command: "superset.cliLauncherSyncFilterUnsynced",
            when: `view == ${VIEW_ID} && superset.cliLauncher.syncFilter != 'all' && superset.cliLauncher.syncFilter != 'synced'`,
            group: "navigation@3",
        });
    });

    it("uses native Change title and inline actions", () => {
        const titleMenu = manifest.contributes.menus["view/title"].filter(
            (item) => item.when === "view == superset.cliLauncher.changes"
        );
        expect(titleMenu).toEqual([
            {
                command: "superset.cliLauncherStageAllChanges",
                when: "view == superset.cliLauncher.changes",
                group: "navigation@1",
            },
            {
                command: "superset.cliLauncherRefresh",
                when: "view == superset.cliLauncher.changes",
                group: "navigation@2",
            },
        ]);

        const inline = manifest.contributes.menus["view/item/context"].filter(
            (item) =>
                item.when?.startsWith(
                    "view == superset.cliLauncher.changes &&"
                )
        );
        expect(inline).toEqual([
            {
                command: "superset.cliLauncherDiscardChanges",
                when: "view == superset.cliLauncher.changes && viewItem == superset.cliLauncher.scm.staged",
                group: "inline@1",
            },
            {
                command: "superset.cliLauncherUnstageChanges",
                when: "view == superset.cliLauncher.changes && viewItem == superset.cliLauncher.scm.staged",
                group: "inline@2",
            },
            {
                command: "superset.cliLauncherDiscardChanges",
                when: "view == superset.cliLauncher.changes && viewItem == superset.cliLauncher.scm.unstaged",
                group: "inline@1",
            },
            {
                command: "superset.cliLauncherStageChanges",
                when: "view == superset.cliLauncher.changes && viewItem == superset.cliLauncher.scm.unstaged",
                group: "inline@2",
            },
            {
                command: "superset.cliLauncherDiscardChanges",
                when: "view == superset.cliLauncher.changes && viewItem == superset.cliLauncher.scm.untracked",
                group: "inline@1",
            },
            {
                command: "superset.cliLauncherStageChanges",
                when: "view == superset.cliLauncher.changes && viewItem == superset.cliLauncher.scm.untracked",
                group: "inline@2",
            },
        ]);
    });

    it("keeps no command under the pre-move cliLauncher.* namespace", () => {
        for (const command of manifest.contributes.commands) {
            expect(command.command.startsWith("cliLauncher.")).toBe(false);
        }
    });

    it("binds CLI hotkeys only while the panel has a path selection", () => {
        interface ManifestKeybinding {
            readonly command: string;
            readonly key: string;
            readonly when?: string;
        }
        const keybindings = manifest.contributes
            .keybindings as ManifestKeybinding[];
        const cliCommands = [
            "superset.cliLauncherOpenNewWindow",
            "superset.cliLauncherGitPull",
            "superset.cliLauncherGitPush",
            "superset.cliLauncherOpen",
            "superset.cliLauncherRunClaude",
            "superset.cliLauncherRunAgy",
            "superset.cliLauncherRunCodex",
            "superset.cliLauncherRunGrok",
        ];
        const when = `focusedView == ${VIEW_ID} && superset.cliLauncher.hasPathSelection && !inputFocus`;

        expect(
            keybindings.filter((binding) =>
                cliCommands.includes(binding.command)
            )
        ).toEqual([
            {
                command: "superset.cliLauncherOpenNewWindow",
                key: "cmd+n",
                when,
            },
            {
                command: "superset.cliLauncherGitPull",
                key: "ctrl+1",
                when,
            },
            {
                command: "superset.cliLauncherGitPush",
                key: "ctrl+2",
                when,
            },
            {
                command: "superset.cliLauncherRunAgy",
                key: "ctrl+3",
                when,
            },
            {
                command: "superset.cliLauncherRunClaude",
                key: "ctrl+4",
                when,
            },
        ]);
    });

    it("binds cmd+f to filtering only while the CLI panel itself has focus", () => {
        interface ManifestKeybinding {
            readonly command: string;
            readonly key: string;
            readonly when?: string;
        }
        const keybindings = manifest.contributes
            .keybindings as ManifestKeybinding[];
        const binding = keybindings.find(
            (item) => item.command === "superset.cliLauncherFilter"
        );

        expect(binding?.key).toBe("cmd+f");
        expect(binding?.when).toBe(
            `focusedView == ${VIEW_ID} && !inputFocus`
        );
    });

    it("shows the agent and git sync buttons inline on every row kind", () => {
        const unfocusedRowKinds =
            "viewItem == superset.cliLauncher.entry || viewItem == superset.cliLauncher.folder";
        const focusedRowKinds =
            "viewItem == superset.cliLauncher.entry.focused || viewItem == superset.cliLauncher.folder.focused";
        const rowKinds = `${unfocusedRowKinds} || ${focusedRowKinds}`;
        const inline = manifest.contributes.menus["view/item/context"].filter(
            (m) =>
                m.group?.startsWith("inline@") &&
                m.when?.startsWith(`view == ${VIEW_ID} `)
        );
        expect(inline.map((m) => [m.command, m.group])).toEqual([
            ["superset.cliLauncherOpenNewWindow", "inline@1"],
            ["superset.cliLauncherRunAgy", "inline@2"],
            ["superset.cliLauncherGitSync", "inline@3"],
        ]);
        for (const item of inline) {
            expect(item.when).toBe(`view == ${VIEW_ID} && (${rowKinds})`);
        }

        // Remove works on both row kinds: pinned rows unpin, scanned rows go
        // into superset.cliLauncher.hidden. A two-layer scan always turns up
        // folders the user does not want listed.
        const remove = manifest.contributes.menus["view/item/context"].find(
            (m) => m.command === "superset.cliLauncherRemovePath"
        );
        expect(remove?.when).toBe(`view == ${VIEW_ID} && (${rowKinds})`);
        expect(remove?.group).toBe("2_modify@3");

        const createSubfolder = manifest.contributes.menus[
            "view/item/context"
        ].find(
            (item) =>
                item.command === "superset.cliLauncherCreateSubfolder"
        );
        expect(createSubfolder).toEqual({
            command: "superset.cliLauncherCreateSubfolder",
            when: `view == ${VIEW_ID} && (${rowKinds})`,
            group: "2_modify@1",
        });

        const addFocus = manifest.contributes.menus[
            "view/item/context"
        ].find(
            (item) =>
                item.command === "superset.cliLauncherAddPathToFocus"
        );
        expect(addFocus).toEqual({
            command: "superset.cliLauncherAddPathToFocus",
            when: `view == ${VIEW_ID} && (${unfocusedRowKinds})`,
            group: "2_modify@2",
        });

        const removeFocus = manifest.contributes.menus[
            "view/item/context"
        ].find(
            (item) =>
                item.command === "superset.cliLauncherRemovePathFromFocus"
        );
        expect(removeFocus).toEqual({
            command: "superset.cliLauncherRemovePathFromFocus",
            when: `view == ${VIEW_ID} && (${focusedRowKinds})`,
            group: "2_modify@2",
        });

        const openNewWindow = manifest.contributes.menus[
            "view/item/context"
        ].find(
            (m) =>
                m.command === "superset.cliLauncherOpenNewWindow" &&
                m.group === "1_run@2"
        );
        expect(openNewWindow).toEqual({
            command: "superset.cliLauncherOpenNewWindow",
            when: `view == ${VIEW_ID} && (${rowKinds})`,
            group: "1_run@2",
        });

        // Restore is the way back — without it, removing means hand-editing
        // settings.
        const restore = manifest.contributes.menus["view/title"].find(
            (m) => m.command === "superset.cliLauncherRestoreHidden"
        );
        expect(restore?.when).toBe(`view == ${VIEW_ID}`);
    });

    it("declares the five application-scoped settings", () => {
        const configuration = manifest.contributes
            .configuration as ManifestConfigBlock[];
        const block = configuration.find(
            (b) => b.title === "Superset CLI Launcher"
        );
        expect(block).toBeDefined();
        expect(Object.keys(block!.properties).sort()).toEqual([
            "superset.cliLauncher.agentCommands",
            "superset.cliLauncher.entries",
            "superset.cliLauncher.focused",
            "superset.cliLauncher.hidden",
            "superset.cliLauncher.roots",
        ]);
        // Path lists are system-level, not per-workspace.
        for (const property of Object.values(block!.properties)) {
            expect(property.scope).toBe("application");
        }
        expect(block!.properties["superset.cliLauncher.roots"].default).toEqual(
            ["~/projects"]
        );

        const entries = block!.properties["superset.cliLauncher.entries"] as {
            items?: { oneOf?: Array<{ required?: string[] }> };
            markdownDescription?: string;
        };
        const roots = block!.properties["superset.cliLauncher.roots"] as {
            markdownDescription?: string;
        };
        const hidden = block!.properties["superset.cliLauncher.hidden"] as {
            items?: { oneOf?: Array<{ required?: string[] }> };
            markdownDescription?: string;
        };
        const focused = block!.properties["superset.cliLauncher.focused"] as {
            type?: string;
            default?: unknown;
            items?: { type?: string };
            markdownDescription?: string;
        };
        expect(entries.items?.oneOf).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ required: ["path"] }),
                expect.objectContaining({ required: ["regex"] }),
            ])
        );
        expect(hidden.items?.oneOf).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ required: ["regex"] }),
            ])
        );
        expect(entries.markdownDescription).toContain("Regex");
        expect(entries.markdownDescription).toContain("non-repository");
        expect(roots.markdownDescription).toContain("Git repositories");
        expect(hidden.markdownDescription).toContain("Regex");
        expect(focused).toEqual(
            expect.objectContaining({
                type: "array",
                scope: "application",
                default: [],
                items: { type: "string" },
            })
        );
        expect(focused.markdownDescription).toContain("exact paths");
    });
});

describe("Sessions manifest contributions", () => {
    it("exposes Open Session Source File inline and in the open group", () => {
        expect(manifest.contributes.commands).toContainEqual({
            command: "superset.sessionsOpenSource",
            title: "Open Session Source File",
            icon: "$(edit)",
        });

        const items = manifest.contributes.menus["view/item/context"].filter(
            (m) => m.command === "superset.sessionsOpenSource"
        );
        // Inline gives the hover button; the named group gives the
        // right-click entry. Both are needed — inline alone is invisible to
        // keyboard-only navigation of the context menu.
        expect(items.map((m) => m.group).sort()).toEqual(["1_open", "inline"]);
        for (const item of items) {
            expect(item.when).toBe("viewItem == supersetSession");
        }
    });
});

describe("Explorer GitHub URL manifest contribution", () => {
    it("adds Copy GitHub URL to the Explorer copy-path group", () => {
        expect(manifest.contributes.commands).toContainEqual({
            command: "superset.copyGitHubUrl",
            title: "Copy GitHub URL",
            icon: "$(github)",
        });
        expect(
            manifest.contributes.menus["explorer/context"]
        ).toContainEqual({
            command: "superset.copyGitHubUrl",
            when: "resourceScheme == file && !explorerResourceIsRoot",
            group: "6_copypath@100",
        });
    });
});

describe("Editor Layout removal", () => {
    interface ManifestKeybinding {
        readonly command: string;
        readonly key: string;
        readonly when?: string;
    }
    interface ManifestConfigBlock {
        readonly title: string;
        readonly properties: Record<string, Record<string, unknown>>;
    }

    const keybindings = manifest.contributes
        .keybindings as ManifestKeybinding[];
    const configuration = manifest.contributes
        .configuration as ManifestConfigBlock[];

    it("publishes no editor-layout command, setting or keybinding", () => {
        // The feature is gone, not disabled: a leftover contribution would
        // still put a dead entry in the Command Palette and the Settings UI.
        expect(
            manifest.contributes.commands
                .map((c) => c.command)
                .filter((c) => c.startsWith("superset.editorLayout"))
        ).toEqual([]);
        expect(
            keybindings.filter((k) =>
                k.command.startsWith("superset.editorLayout")
            )
        ).toEqual([]);
        expect(
            configuration.flatMap((block) => Object.keys(block.properties))
                .filter((key) => key.startsWith("superset.editorLayout"))
        ).toEqual([]);
    });

    it("opens generated Mermaid files in Markdown Preview and images in Superset Image Preview by default", () => {
        expect(manifest.contributes.configurationDefaults).toEqual({
            "terminal.integrated.commandsToSkipShell": [
                "superset.todoPreviewToggle",
            ],
            "workbench.editorAssociations": {
                "superset-mermaid-*.md": "vscode.markdown.preview.editor",
                "*.jpg": "superset.imagePreview",
                "*.jpeg": "superset.imagePreview",
                "*.jpe": "superset.imagePreview",
                "*.jfif": "superset.imagePreview",
                "*.png": "superset.imagePreview",
                "*.gif": "superset.imagePreview",
                "*.webp": "superset.imagePreview",
                "*.bmp": "superset.imagePreview",
                "*.ico": "superset.imagePreview",
                "*.avif": "superset.imagePreview",
                "*.tif": "superset.imagePreview",
                "*.tiff": "superset.imagePreview",
                "*.heic": "superset.imagePreview",
            },
        });
    });

    it("does not turn a bound key into a chord leader", () => {
        // VS Code rejects a keybinding that is both a standalone
        // command and the prefix of a chord.
        const chords = keybindings.filter((k) => k.key.includes(" "));
        expect(chords).toEqual([]);
    });
});
