// 內建 Source Control repository 標題列的 `git add -A`。

import * as vscode from "vscode";
import type { PluginContext } from "../plugin";
import { getGitApi } from "./api";

const STAGE_ALL_ACTION = "Stage All";

export async function stageAll(
    sourceControl: Pick<vscode.SourceControl, "rootUri"> | undefined,
    ctx: PluginContext
): Promise<void> {
    const rootPath = sourceControl?.rootUri?.fsPath;
    const api = rootPath ? await getGitApi() : null;
    // 以 root 完全相符比對，避免 submodule 落到 parent repository。
    const repository = api?.repositories.find(
        candidate => candidate.rootUri.fsPath === rootPath
    );
    if (!repository) {
        await vscode.window.showErrorMessage(
            "Superset: 找不到要 Stage All 的 Git repository"
        );
        return;
    }

    const conflicts = repository.state.mergeChanges.length;
    if (conflicts > 0) {
        const answer = await vscode.window.showWarningMessage(
            `有 ${conflicts} 個檔案在 merge conflict 清單中，Stage All 會把它們標記為已解決。`,
            { modal: true },
            STAGE_ALL_ACTION
        );
        if (answer !== STAGE_ALL_ACTION) return;
    }

    try {
        await repository.add([]);
        ctx.log(`git: staged all changes in ${rootPath}`);
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        ctx.log(`git: stage all failed in ${rootPath}: ${message}`);
        await vscode.window.showErrorMessage(
            `Superset: Stage All 失敗: ${message}`
        );
    }
}
