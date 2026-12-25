// Pure helper for cycling a Markdown task line's leading type tag
// (`[feature]` -> `[bug]` -> `[ui]` -> `[perf]` -> `[refactor]` -> `[docs]` ->
// `[test]` -> `[chore]` -> `[feature]`).
// Ignores fenced code blocks so code examples never shift task indices.

import { TODO_TASK_TYPES, type TodoTaskType } from "./typeIcon";

const FENCE_RE = /^```|^~~~/;
const TYPE_TASK_LINE_RE = new RegExp(
    `^(\\s*(?:[-*+]|\\d+[.)])\\s+\\[[ xX]\\]\\s+(?:\\[P[0-4]\\]\\s+)?)\\[(${TODO_TASK_TYPES.join("|")})\\]((?:\\s|$).*)$`
);

export function nextTaskType(current: TodoTaskType): TodoTaskType {
    const idx = TODO_TASK_TYPES.indexOf(current);
    return TODO_TASK_TYPES[(idx + 1) % TODO_TASK_TYPES.length]!;
}

export interface CycleTaskTypeResult {
    readonly updated: string;
    readonly lineIndex: number;
    readonly startCol: number;
    readonly endCol: number;
    readonly prevType: TodoTaskType;
    readonly nextType: TodoTaskType;
}

/**
 * Locate the Nth type-bearing task line (0-based, outside fenced code blocks)
 * and cycle its `[type]` tag. When `expectedType` is supplied and does not
 * match the line on disk, returns `undefined` instead of editing the wrong task.
 */
export function cycleTaskTypeInMarkdown(
    markdown: string,
    taskIndex: number,
    expectedType?: string
): CycleTaskTypeResult | undefined {
    if (!Number.isInteger(taskIndex) || taskIndex < 0) {
        return undefined;
    }

    const eol = markdown.includes("\r\n") ? "\r\n" : "\n";
    const lines = markdown.split(/\r?\n/);
    let inFence = false;
    let seen = 0;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (FENCE_RE.test(line.trim())) {
            inFence = !inFence;
            continue;
        }
        if (inFence) continue;

        const match = line.match(TYPE_TASK_LINE_RE);
        if (!match) continue;

        if (seen !== taskIndex) {
            seen++;
            continue;
        }

        const prefix = match[1]!;
        const prev = match[2] as TodoTaskType;
        const suffix = match[3]!;
        if (expectedType && prev !== expectedType) {
            return undefined;
        }
        const next = nextTaskType(prev);
        lines[i] = `${prefix}[${next}]${suffix}`;
        return {
            updated: lines.join(eol),
            lineIndex: i,
            startCol: prefix.length,
            endCol: prefix.length + prev.length + 2,
            prevType: prev,
            nextType: next,
        };
    }

    return undefined;
}
