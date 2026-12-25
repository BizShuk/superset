// Pure helper for extracting a Markdown task line's copy text while skipping
// fenced code blocks so task indices match the rendered preview checkboxes.
// Link formatting delegates to `src/todoEngine/linkUtils.ts` as the single
// source of truth.

import { extractLink, formatLinkCopyText } from "../todoEngine/linkUtils";

const FENCE_RE = /^```|^~~~/;
const TASK_CHECKBOX_LINE_RE =
    /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]((?:\s|$).*)$/;

/**
 * Locate the Nth Markdown task line with a checkbox (0-based, outside fenced
 * code blocks) and format its copy payload. Tasks containing a link use
 * `formatLinkCopyText` (task text + target URL/path on the next line).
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

    for (const line of lines) {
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

        const text = match[3]!.trim();
        if (!text) {
            return undefined;
        }
        if (extractLink(text) !== null) {
            return formatLinkCopyText({ kind: "checkboxWithLink", text }) ?? text;
        }
        return text;
    }

    return undefined;
}
