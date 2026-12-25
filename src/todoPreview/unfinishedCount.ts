// Pure counter for unfinished high/medium-priority (`P0`–`P2`) Markdown task
// items (`- [ ] [P0] ...`) in a `README.todo` file. Skips `P3`/`P4`, untagged
// items, fenced code blocks, and everything inside `## Archive`.

const FENCE_RE = /^```|^~~~/;
const ARCHIVE_HEADING_RE = /^##\s+archive\s*$/i;
const H1_OR_H2_RE = /^#{1,2}\s+/;
const UNFINISHED_TASK_RE = /^\s*(?:[-*+]|\d+[.)])\s+\[ \]\s+\[P[012]\](?:\s|$)/;

export function countUnfinishedTasks(markdown: string): number {
    const lines = markdown.replace(/\r\n/g, "\n").split("\n");
    let inFence = false;
    let inArchive = false;
    let count = 0;

    for (const line of lines) {
        if (FENCE_RE.test(line.trim())) {
            inFence = !inFence;
            continue;
        }
        if (inFence) continue;

        if (ARCHIVE_HEADING_RE.test(line.trim())) {
            inArchive = true;
            continue;
        }
        if (inArchive && H1_OR_H2_RE.test(line.trim())) {
            inArchive = false;
        }
        if (inArchive) continue;

        if (UNFINISHED_TASK_RE.test(line)) {
            count++;
        }
    }

    return count;
}
