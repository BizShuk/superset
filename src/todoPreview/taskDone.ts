// Pure helper for toggling a Markdown task line's checkbox (`[ ]` <-> `[x]`)
// while skipping fenced code blocks so code examples never shift task indices.

const FENCE_RE = /^```|^~~~/;
const TASK_CHECKBOX_LINE_RE =
    /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]((?:\s|$).*)$/;

export interface ToggleTaskDoneResult {
    readonly updated: string;
    readonly lineIndex: number;
    readonly startCol: number;
    readonly endCol: number;
    readonly prevChecked: boolean;
    readonly nextChecked: boolean;
    readonly nextMarker: "x" | " ";
}

/**
 * Locate the Nth Markdown task line with a checkbox (0-based, outside fenced
 * code blocks) and toggle it between `[ ]` and `[x]`. When `expectedChecked`
 * is supplied and does not match the line on disk, returns `undefined` instead
 * of editing the wrong task.
 */
export function toggleTaskDoneInMarkdown(
    markdown: string,
    taskIndex: number,
    expectedChecked?: boolean
): ToggleTaskDoneResult | undefined {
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

        const match = line.match(TASK_CHECKBOX_LINE_RE);
        if (!match) continue;

        if (seen !== taskIndex) {
            seen++;
            continue;
        }

        const prefix = match[1]!;
        const marker = match[2]!;
        const suffix = match[3]!;
        const prevChecked = marker !== " ";
        if (
            typeof expectedChecked === "boolean" &&
            prevChecked !== expectedChecked
        ) {
            return undefined;
        }
        const nextChecked = !prevChecked;
        const nextMarker: "x" | " " = nextChecked ? "x" : " ";
        lines[i] = `${prefix}[${nextMarker}]${suffix}`;
        return {
            updated: lines.join(eol),
            lineIndex: i,
            startCol: prefix.length,
            endCol: prefix.length + 3,
            prevChecked,
            nextChecked,
            nextMarker,
        };
    }

    return undefined;
}
