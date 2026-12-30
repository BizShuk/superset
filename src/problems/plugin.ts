// Problems plugin: copy the workspace diagnostics shown in the Problems panel.

import * as vscode from "vscode";
import type { ExtensionPlugin, PluginContext } from "../plugin";
import { formatProblem, visibleProblems, type ProblemEntry } from "./format";

export const PROBLEMS_PLUGIN_ID = "problems";

function readProblems(): ProblemEntry[] {
    return vscode.languages.getDiagnostics().flatMap(([uri, diagnostics]) => {
        const path =
            uri.scheme === "file"
                ? vscode.workspace.asRelativePath(uri)
                : uri.toString();
        return diagnostics.map((diagnostic) => ({
            path,
            line: diagnostic.range.start.line,
            column: diagnostic.range.start.character,
            severity: diagnostic.severity,
            message: diagnostic.message,
            source: diagnostic.source,
            code:
                typeof diagnostic.code === "object"
                    ? diagnostic.code.value
                    : diagnostic.code,
        }));
    });
}

async function copyProblems(): Promise<void> {
    const problems = visibleProblems(readProblems());
    if (problems.length === 0) {
        vscode.window.showInformationMessage("Superset: 目前沒有 problem");
        return;
    }
    await vscode.env.clipboard.writeText(
        problems.map(formatProblem).join("\n")
    );
    vscode.window.showInformationMessage(
        `Superset: 已複製 ${problems.length} 個 problem`
    );
}

export const problemsPlugin: ExtensionPlugin = {
    id: PROBLEMS_PLUGIN_ID,
    name: "Problems",
    activate(ctx: PluginContext): void {
        ctx.registerDisposable(
            vscode.commands.registerCommand(
                "superset.copyProblems",
                copyProblems
            )
        );
    },
};
