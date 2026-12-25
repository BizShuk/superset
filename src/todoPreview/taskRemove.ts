// Pure helper for removing a Markdown checkbox task block (the task line plus
// any strictly more-indented child lines) while skipping fenced code blocks so
// code examples never shift task indices.

const FENCE_RE = /^```|^~~~/;
const TASK_CHECKBOX_LINE_RE =
    /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]((?:\s|$).*)$/;

export interface RemoveTaskResult {
    readonly updated: string;
    readonly removedLineCount: number;
    readonly removedText: string;
}

function indentWidth(line: string): number {
    let width = 0;
    for (const ch of line) {
        if (ch === " ") width += 1;
        else if (ch === "\t") width += 4;
        else break;
    }
    return width;
}

/**
 * Locate the Nth Markdown task line with a checkbox (0-based, outside fenced
 * code blocks) and remove it along with its strictly more-indented descendant
 * lines. When `expectedChecked` is supplied and does not match the line on
 * disk, returns `undefined` instead of removing the wrong task.
 */
export function removeTaskBlockInMarkdown(
    markdown: string,
    taskIndex: number,
    expectedChecked?: boolean
): RemoveTaskResult | undefined {
    if (!Number.isInteger(taskIndex) || taskIndex < 0) {
        return undefined;
    }

    const eol = markdown.includes("\r\n") ? "\r\n" : "\n";
    const lines = markdown.split(/\r?\n/);
    let inFence = false;
    let seen = 0;
    let startIdx = -1;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (FENCE_RE.test(line.trim())) {
            inFence = !inFence;
            continue;
        }
        if (inFence) continue;

        const match = line.match(TASK_CHECKBOX_LINE_RE);
        if (!match) continue;

        if (seen !== taskIndex) {
            seen++;
            continue;
        }

        const prevChecked = match[2]! !== " ";
        if (
            typeof expectedChecked === "boolean" &&
            prevChecked !== expectedChecked
        ) {
            return undefined;
        }
        startIdx = i;
        break;
    }

    if (startIdx === -1) {
        return undefined;
    }

    const baseIndent = indentWidth(lines[startIdx]!);
    let endIdx = startIdx + 1;
    while (endIdx < lines.length) {
        const nextLine = lines[endIdx]!;
        if (nextLine.trim() === "") break;
        if (indentWidth(nextLine) <= baseIndent) break;
        endIdx++;
    }

    const removedLines = lines.slice(startIdx, endIdx);
    let removeEnd = endIdx;
    if (
        startIdx > 0 &&
        lines[startIdx - 1]!.trim() === "" &&
        endIdx < lines.length &&
        lines[endIdx]!.trim() === ""
    ) {
        removeEnd = endIdx + 1;
    }

    const remaining = [...lines.slice(0, startIdx), ...lines.slice(removeEnd)];
    return {
        updated: remaining.join(eol),
        removedLineCount: removedLines.length,
        removedText: removedLines.join(eol),
    };
}
