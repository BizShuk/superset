// VS Code 內建 Git extension API 的最小型別與取得方式。

import * as vscode from "vscode";

interface GitRemoteApi {
    readonly name: string;
    readonly fetchUrl?: string;
    readonly pushUrl?: string;
}

export interface GitRepositoryApi {
    readonly rootUri: vscode.Uri;
    readonly state: {
        readonly remotes: readonly GitRemoteApi[];
        readonly mergeChanges: readonly unknown[];
    };
    /** 空陣列等同在 repository root 執行 `git add -A -- .`。 */
    add(paths: string[]): Promise<void>;
}

export interface GitApi {
    readonly repositories: readonly GitRepositoryApi[];
    getRepository(uri: vscode.Uri): GitRepositoryApi | null;
}

interface GitExtensionExports {
    getAPI(version: 1): GitApi;
}

export async function getGitApi(): Promise<GitApi | null> {
    const extension =
        vscode.extensions.getExtension<GitExtensionExports>("vscode.git");
    if (!extension) return null;

    try {
        const exports = extension.isActive
            ? extension.exports
            : await extension.activate();
        return exports.getAPI(1);
    } catch {
        return null;
    }
}
