// Single source of truth for how far a task's indented detail lines reach, so
// copy, move, remove and archive always act on the same block.

import { createFenceTracker } from "./codeFence";

export function indentWidth(line: string): number {
    let width = 0;
    for (const ch of line) {
        if (ch === " ") width += 1;
        else if (ch === "\t") width += 4;
        else break;
    }
    return width;
}

/**
 * Return the exclusive end index of the task block starting at `startIdx`: the
 * task line plus every strictly more-indented line after it. A blank line ends
 * the block unless it sits inside a fenced code block.
 */
export function findTaskBlockEnd(
    lines: readonly string[],
    startIdx: number
): number {
    const baseIndent = indentWidth(lines[startIdx]!);
    const isFenced = createFenceTracker();
    let endIdx = startIdx + 1;
    for (let i = startIdx + 1; i < lines.length; i++) {
        const line = lines[i]!;
        const fenced = isFenced(line);
        if (line.trim() === "") {
            if (fenced) continue;
            break;
        }
        if (indentWidth(line) <= baseIndent) break;
        endIdx = i + 1;
    }
    return endIdx;
}
