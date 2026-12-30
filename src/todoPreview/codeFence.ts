// Single source of truth for skipping fenced code blocks in line-based task
// helpers, so task indices match the checkboxes rendered in the preview.

const FENCE_RE = /^(`{3,}|~{3,})(.*)$/;

/**
 * Feed lines in order; returns true for every line belonging to a fenced code
 * block, markers included. As in CommonMark, a fence only closes on a bare
 * marker of the same character that is at least as long as the opening one.
 */
export function createFenceTracker(): (line: string) => boolean {
    let open: string | undefined;
    return (line) => {
        const match = line.trim().match(FENCE_RE);
        if (!match) return open !== undefined;
        const marker = match[1]!;
        const info = match[2]!;
        if (open === undefined) {
            // Backticks in the info string make it inline code, not a fence.
            if (marker[0] === "`" && info.includes("`")) return false;
            open = marker;
            return true;
        }
        if (marker[0] === open[0] && marker.length >= open.length && info === "") {
            open = undefined;
        }
        return true;
    };
}
