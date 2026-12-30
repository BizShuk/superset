// Pure formatter for the `Copy Problems` command. No `vscode` import.

export interface ProblemEntry {
    readonly path: string;
    /** Zero-based, as reported by the VS Code API. */
    readonly line: number;
    readonly column: number;
    /** `vscode.DiagnosticSeverity`: 0 error, 1 warning, 2 info, 3 hint. */
    readonly severity: number;
    readonly message: string;
    readonly source?: string;
    readonly code?: string | number;
}

const SEVERITY_LABELS = ["error", "warning", "info"] as const;

/** Hints never appear in the Problems panel, so the copied list omits them. */
export function visibleProblems(
    entries: readonly ProblemEntry[]
): ProblemEntry[] {
    return entries
        .filter((entry) => entry.severity < SEVERITY_LABELS.length)
        .sort(
            (a, b) =>
                a.path.localeCompare(b.path) ||
                a.line - b.line ||
                a.column - b.column ||
                a.severity - b.severity
        );
}

/** `path:line:column: severity: message [source code]`, one problem per entry. */
export function formatProblem(entry: ProblemEntry): string {
    const origin = [entry.source, entry.code]
        .filter((part) => part !== undefined && part !== "")
        .join(" ");
    const message = entry.message.trim().replace(/\r?\n/g, "\n    ");
    const position = `${entry.path}:${entry.line + 1}:${entry.column + 1}`;
    return `${position}: ${SEVERITY_LABELS[entry.severity]}: ${message}${origin ? ` [${origin}]` : ""}`;
}
