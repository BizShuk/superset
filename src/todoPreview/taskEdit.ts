// Pure helpers for reading and updating a Markdown checkbox task line's text
// while skipping fenced code blocks so code examples never shift task indices.

const FENCE_RE = /^```|^~~~/;
const TASK_CHECKBOX_LINE_RE =
    /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]((?:\s|$).*)$/;

export interface TaskEditText {
    readonly text: string;
    readonly checked: boolean;
}

export interface UpdateTaskTextResult {
    readonly updated: string;
    readonly lineIndex: number;
    readonly startCol: number;
    readonly endCol: number;
    readonly replacement: string;
    readonly prevText: string;
    readonly nextText: string;
}

function normalizeTaskText(raw: string): string {
    return raw.replace(/\r?\n/g, " ").trim();
}

/**
 * Locate the Nth Markdown task line with a checkbox (0-based, outside fenced
 * code blocks) and return its raw text after `[ ]`/`[x]`. When
 * `expectedChecked` is supplied and does not match the line on disk, returns
 * `undefined` instead of editing the wrong task.
 */
export function extractTaskEditTextFromMarkdown(
    markdown: string,
    taskIndex: number,
    expectedChecked?: boolean
): TaskEditText | undefined {
    if (!Number.isInteger(taskIndex) || taskIndex < 0) {
        return undefined;
    }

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

        const match = line.match(TASK_CHECKBOX_LINE_RE);
        if (!match) continue;

        if (seen !== taskIndex) {
            seen++;
            continue;
        }

        const checked = match[2]! !== " ";
        if (typeof expectedChecked === "boolean" && checked !== expectedChecked) {
            return undefined;
        }

        return {
            text: match[3]!.trim(),
            checked,
        };
    }

    return undefined;
}

/**
 * Locate the Nth Markdown task line with a checkbox (0-based, outside fenced
 * code blocks) and replace its text after `[ ]`/`[x]` with a normalized
 * single-line string. Preserves indentation, list marker, checkbox state, and
 * line endings. Returns `undefined` when the task does not exist, the new
 * text is empty or unchanged, or the optional staleness guards do not match.
 */
export function updateTaskTextInMarkdown(
    markdown: string,
    taskIndex: number,
    newText: string,
    expectedChecked?: boolean,
    expectedText?: string
): UpdateTaskTextResult | undefined {
    if (!Number.isInteger(taskIndex) || taskIndex < 0) {
        return undefined;
    }

    const nextText = normalizeTaskText(newText);
    if (!nextText) {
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

        const match = line.match(TASK_CHECKBOX_LINE_RE);
        if (!match) continue;

        if (seen !== taskIndex) {
            seen++;
            continue;
        }

        const prefix = match[1]!;
        const marker = match[2]!;
        const suffix = match[3]!;
        const checked = marker !== " ";
        if (typeof expectedChecked === "boolean" && checked !== expectedChecked) {
            return undefined;
        }
        const prevText = suffix.trim();
        if (typeof expectedText === "string" && prevText !== expectedText) {
            return undefined;
        }
        if (prevText === nextText) {
            return undefined;
        }

        const replacement = ` ${nextText}`;
        lines[i] = `${prefix}[${marker}]${replacement}`;
        return {
            updated: lines.join(eol),
            lineIndex: i,
            startCol: prefix.length + 3,
            endCol: line.length,
            replacement,
            prevText,
            nextText,
        };
    }

    return undefined;
}
