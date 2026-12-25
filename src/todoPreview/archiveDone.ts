// Pure helper for moving completed Markdown task blocks (`- [x] ...`, etc.)
// from outside `## Archive` into the `## Archive` section.
// Keeps fenced code blocks untouched, preserves parent tasks that still have
// unchecked children, leaves checked subtasks inside unchecked parents, and
// creates `## Archive` at EOF if missing.

const FENCE_RE = /^```|^~~~/;
const ARCHIVE_HEADING_RE = /^##\s+archive\s*$/i;
const H2_OR_HIGHER_RE = /^#{1,2}\s+/;
const CHECKED_TASK_LINE_RE = /^\s*(?:[-*+]|\d+[.)])\s+\[[xX]\](?:\s|$)/;
const UNCHECKED_TASK_LINE_RE = /^\s*(?:[-*+]|\d+[.)])\s+\[ \](?:\s|$)/;

export interface ArchiveDoneResult {
    readonly updated: string;
    readonly archivedCount: number;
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
 * Extract every completed task block outside `## Archive` whose indented
 * descendants contain no unchecked checkbox, and append them to `## Archive`.
 * Returns `undefined` when nothing can be archived.
 */
export function archiveDoneTasksInMarkdown(
    markdown: string
): ArchiveDoneResult | undefined {
    const eol = markdown.includes("\r\n") ? "\r\n" : "\n";
    const hadTrailingNewline = markdown.endsWith(eol);
    const lines = markdown.split(/\r?\n/);

    const kept: string[] = [];
    const archivedBlocks: string[][] = [];
    let inFence = false;
    let inArchive = false;

    let i = 0;
    while (i < lines.length) {
        const line = lines[i]!;
        if (FENCE_RE.test(line.trim())) {
            inFence = !inFence;
            kept.push(line);
            i++;
            continue;
        }
        if (inFence) {
            kept.push(line);
            i++;
            continue;
        }

        if (ARCHIVE_HEADING_RE.test(line.trim())) {
            inArchive = true;
            kept.push(line);
            i++;
            continue;
        }
        if (inArchive && H2_OR_HIGHER_RE.test(line.trim())) {
            inArchive = false;
            kept.push(line);
            i++;
            continue;
        }
        if (inArchive) {
            kept.push(line);
            i++;
            continue;
        }

        if (UNCHECKED_TASK_LINE_RE.test(line)) {
            const baseIndent = indentWidth(line);
            let endIdx = i + 1;
            while (endIdx < lines.length) {
                const nextLine = lines[endIdx]!;
                if (nextLine.trim() === "") break;
                if (indentWidth(nextLine) <= baseIndent) break;
                endIdx++;
            }
            kept.push(...lines.slice(i, endIdx));
            i = endIdx;
            continue;
        }

        if (CHECKED_TASK_LINE_RE.test(line)) {
            const baseIndent = indentWidth(line);
            let endIdx = i + 1;
            while (endIdx < lines.length) {
                const nextLine = lines[endIdx]!;
                if (nextLine.trim() === "") break;
                if (indentWidth(nextLine) <= baseIndent) break;
                endIdx++;
            }
            const block = lines.slice(i, endIdx);
            const hasUncheckedChild = block
                .slice(1)
                .some((child) => UNCHECKED_TASK_LINE_RE.test(child));
            if (hasUncheckedChild) {
                kept.push(...block);
            } else {
                const minTrim = block[0]!.match(/^\s*/)?.[0].length ?? 0;
                const normalized =
                    minTrim > 0
                        ? block.map((l) =>
                              l.startsWith(" ".repeat(minTrim))
                                  ? l.slice(minTrim)
                                  : l.trimStart()
                          )
                        : block;
                archivedBlocks.push(normalized);
            }
            i = endIdx;
            continue;
        }

        kept.push(line);
        i++;
    }

    if (archivedBlocks.length === 0) {
        return undefined;
    }

    // Locate `## Archive` in `kept`.
    let archiveHeadingIdx = -1;
    inFence = false;
    for (let j = 0; j < kept.length; j++) {
        const line = kept[j]!;
        if (FENCE_RE.test(line.trim())) {
            inFence = !inFence;
            continue;
        }
        if (inFence) continue;
        if (ARCHIVE_HEADING_RE.test(line.trim())) {
            archiveHeadingIdx = j;
            break;
        }
    }

    const flattened = archivedBlocks.flat();

    if (archiveHeadingIdx === -1) {
        while (kept.length > 0 && kept[kept.length - 1]!.trim() === "") {
            kept.pop();
        }
        if (kept.length > 0) {
            kept.push("");
        }
        kept.push("## Archive", "", ...flattened);
        if (hadTrailingNewline) {
            kept.push("");
        }
    } else {
        let sectionEnd = kept.length;
        inFence = false;
        for (let j = archiveHeadingIdx + 1; j < kept.length; j++) {
            const line = kept[j]!;
            if (FENCE_RE.test(line.trim())) {
                inFence = !inFence;
                continue;
            }
            if (inFence) continue;
            if (H2_OR_HIGHER_RE.test(line.trim())) {
                sectionEnd = j;
                break;
            }
        }
        let insertAt = sectionEnd;
        while (
            insertAt > archiveHeadingIdx + 1 &&
            kept[insertAt - 1]!.trim() === ""
        ) {
            insertAt--;
        }
        const toInsert: string[] = [];
        if (insertAt === archiveHeadingIdx + 1) {
            toInsert.push("");
        }
        toInsert.push(...flattened);
        if (sectionEnd < kept.length || hadTrailingNewline) {
            toInsert.push("");
        }
        kept.splice(insertAt, sectionEnd - insertAt, ...toInsert);
    }

    // Collapse 3+ consecutive blank lines left behind by removed task blocks.
    const cleaned: string[] = [];
    let blankRun = 0;
    inFence = false;
    for (const line of kept) {
        if (FENCE_RE.test(line.trim())) {
            inFence = !inFence;
            blankRun = 0;
            cleaned.push(line);
            continue;
        }
        if (inFence) {
            cleaned.push(line);
            continue;
        }
        if (line.trim() === "") {
            blankRun++;
            if (blankRun <= 2) {
                cleaned.push(line);
            }
        } else {
            blankRun = 0;
            cleaned.push(line);
        }
    }

    return {
        updated: cleaned.join(eol),
        archivedCount: archivedBlocks.length,
    };
}
