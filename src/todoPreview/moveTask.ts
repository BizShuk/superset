// Pure helpers for listing `##` (H2) sections in a `README.todo` and moving a
// focused task block (including its indented child lines) into a chosen H2
// section. Keeps fenced code blocks untouched and preserves line endings.

const FENCE_RE = /^```|^~~~/;
const H2_RE = /^##\s+(.+?)\s*#*\s*$/;
const PRIORITY_TASK_LINE_RE =
    /^(\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s+)\[(P[0-4])\](?:\s|$)/;

export interface H2Section {
    readonly title: string;
    readonly lineIndex: number;
}

export interface MoveTaskResult {
    readonly updated: string;
    readonly targetTitle: string;
}

/** Return every `##` heading outside fenced code blocks in document order. */
export function listH2Sections(markdown: string): H2Section[] {
    const lines = markdown.split(/\r?\n/);
    const out: H2Section[] = [];
    let inFence = false;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (FENCE_RE.test(line.trim())) {
            inFence = !inFence;
            continue;
        }
        if (inFence) continue;
        const match = line.match(H2_RE);
        if (match?.[1]) {
            out.push({ title: match[1].trim(), lineIndex: i });
        }
    }
    return out;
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
 * Move the Nth priority-bearing task line (0-based, outside fenced code blocks)
 * along with its indented descendant lines to the end of `targetTitle`'s H2
 * section. Returns `undefined` if the task is missing, mismatched, the target
 * section is missing, or the task is already inside that H2 section.
 */
export function moveTaskBlockToH2(
    markdown: string,
    taskIndex: number,
    targetTitle: string,
    expectedPriority?: string
): MoveTaskResult | undefined {
    if (!Number.isInteger(taskIndex) || taskIndex < 0) {
        return undefined;
    }

    const eol = markdown.includes("\r\n") ? "\r\n" : "\n";
    const lines = markdown.split(/\r?\n/);

    // Locate the target task line index.
    let inFence = false;
    let seen = 0;
    let startIdx = -1;
    let currentH2Title = "";

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (FENCE_RE.test(line.trim())) {
            inFence = !inFence;
            continue;
        }
        if (inFence) continue;

        const h2 = line.match(H2_RE);
        if (h2?.[1]) {
            currentH2Title = h2[1].trim();
            continue;
        }

        const match = line.match(PRIORITY_TASK_LINE_RE);
        if (!match) continue;
        if (seen !== taskIndex) {
            seen++;
            continue;
        }
        if (expectedPriority && match[2] !== expectedPriority) {
            return undefined;
        }
        startIdx = i;
        break;
    }

    if (startIdx === -1) return undefined;
    if (currentH2Title === targetTitle) return undefined;

    // Capture the task line plus any strictly more-indented child lines.
    const baseIndent = indentWidth(lines[startIdx]!);
    let endIdx = startIdx + 1;
    while (endIdx < lines.length) {
        const nextLine = lines[endIdx]!;
        if (nextLine.trim() === "") break;
        if (indentWidth(nextLine) <= baseIndent) break;
        endIdx++;
    }
    const block = lines.slice(startIdx, endIdx);

    // Strip any unindent beyond root level so a moved nested item becomes clean top-level.
    const minTrim = block[0]!.match(/^\s*/)?.[0].length ?? 0;
    const normalizedBlock =
        minTrim > 0
            ? block.map((l) =>
                  l.startsWith(" ".repeat(minTrim)) ? l.slice(minTrim) : l.trimStart()
              )
            : block;

    // Remove block from original position.
    const remaining = [...lines.slice(0, startIdx), ...lines.slice(endIdx)];

    // Find target H2 in `remaining`.
    let targetH2Line = -1;
    inFence = false;
    for (let i = 0; i < remaining.length; i++) {
        const line = remaining[i]!;
        if (FENCE_RE.test(line.trim())) {
            inFence = !inFence;
            continue;
        }
        if (inFence) continue;
        const h2 = line.match(H2_RE);
        if (h2?.[1]?.trim() === targetTitle) {
            targetH2Line = i;
            break;
        }
    }
    if (targetH2Line === -1) return undefined;

    // Find end of target H2 section (right before the next H2 heading or EOF).
    let sectionEnd = remaining.length;
    inFence = false;
    for (let i = targetH2Line + 1; i < remaining.length; i++) {
        const line = remaining[i]!;
        if (FENCE_RE.test(line.trim())) {
            inFence = !inFence;
            continue;
        }
        if (inFence) continue;
        if (H2_RE.test(line)) {
            sectionEnd = i;
            break;
        }
    }

    // Trim trailing blank lines at the end of target section before appending.
    let insertAt = sectionEnd;
    while (insertAt > targetH2Line + 1 && remaining[insertAt - 1]!.trim() === "") {
        insertAt--;
    }

    const toInsert: string[] = [];
    if (insertAt === targetH2Line + 1) {
        toInsert.push("");
    }
    toInsert.push(...normalizedBlock);
    if (sectionEnd < remaining.length || markdown.endsWith(eol)) {
        toInsert.push("");
    }

    remaining.splice(insertAt, sectionEnd - insertAt, ...toInsert);
    return {
        updated: remaining.join(eol),
        targetTitle,
    };
}
