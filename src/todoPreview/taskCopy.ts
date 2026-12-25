// Pure helper for extracting a Markdown task block's copy text (task line plus
// strictly more-indented detail lines) while skipping fenced code blocks so
// task indices match the rendered preview checkboxes. Link formatting delegates
// to `src/todoEngine/linkUtils.ts` as the single source of truth.

import { extractLink, formatLinkCopyText } from "../todoEngine/linkUtils";

const FENCE_RE = /^```|^~~~/;
const TASK_CHECKBOX_LINE_RE =
    /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]((?:\s|$).*)$/;

function indentWidth(line: string): number {
    let width = 0;
    for (const ch of line) {
        if (ch === " ") width += 1;
        else if (ch === "\t") width += 4;
        else break;
    }
    return width;
}

function stripLeadingIndent(line: string, width: number): string {
    let removed = 0;
    let idx = 0;
    while (idx < line.length && removed < width) {
        if (line[idx] === " ") {
            removed += 1;
            idx += 1;
        } else if (line[idx] === "\t") {
            removed += 4;
            idx += 1;
        } else {
            break;
        }
    }
    return line.slice(idx);
}

/**
 * Locate the Nth Markdown task line with a checkbox (0-based, outside fenced
 * code blocks) and format its copy payload, including any strictly more-indented
 * child/detail lines that immediately follow it. Tasks whose header line
 * contains a link use `formatLinkCopyText` (task text + target URL/path on the
 * next line) before appending detail lines.
 */
export function extractTaskCopyTextFromMarkdown(
    markdown: string,
    taskIndex: number
): string | undefined {
    if (!Number.isInteger(taskIndex) || taskIndex < 0) {
        return undefined;
    }

    const lines = markdown.split(/\r?\n/);
    let inFence = false;
    let seen = 0;
    let startIdx = -1;
    let taskText = "";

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

        taskText = match[3]!.trim();
        if (!taskText) {
            return undefined;
        }
        startIdx = i;
        break;
    }

    if (startIdx === -1) {
        return undefined;
    }

    const header =
        extractLink(taskText) !== null
            ? (formatLinkCopyText({
                  kind: "checkboxWithLink",
                  text: taskText,
              }) ?? taskText)
            : taskText;

    const baseIndent = indentWidth(lines[startIdx]!);
    const detailLines: string[] = [];
    for (let i = startIdx + 1; i < lines.length; i++) {
        const nextLine = lines[i]!;
        if (nextLine.trim() === "") break;
        if (indentWidth(nextLine) <= baseIndent) break;
        detailLines.push(stripLeadingIndent(nextLine, baseIndent));
    }

    if (detailLines.length === 0) {
        return header;
    }
    return [header, ...detailLines].join("\n");
}
