/**
 * Read (Done) mark of an HTML document, stored in the document itself as
 * `<meta name="superset-done">` so it travels with the file.
 * Pure string logic: no `vscode` import.
 */

export const DONE_META = '<meta name="superset-done">';

const DONE_META_TAG = /<meta\b(?:[^>"']|"[^"]*"|'[^']*')*\bname\s*=\s*(["']?)superset-done\1(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
const COMMENT = /<!--[\s\S]*?(?:-->|$)/g;

export interface TextEdit {
    readonly start: number;
    readonly end: number;
    readonly text: string;
}

function markRanges(text: string): Array<[number, number]> {
    const comments: Array<[number, number]> = [];
    for (const m of text.matchAll(COMMENT)) {
        comments.push([m.index, m.index + m[0].length]);
    }
    const ranges: Array<[number, number]> = [];
    for (const m of text.matchAll(DONE_META_TAG)) {
        if (!comments.some(([s, e]) => m.index >= s && m.index < e)) {
            ranges.push([m.index, m.index + m[0].length]);
        }
    }
    return ranges;
}

export function isDone(text: string): boolean {
    return markRanges(text).length > 0;
}

/**
 * Edits that make the document's Done mark equal `done`, applied in order
 * from the end of the text. Empty when it already matches.
 */
export function doneEdits(text: string, done: boolean): TextEdit[] {
    const ranges = markRanges(text);
    if (done) {
        if (ranges.length > 0) {
            return [];
        }
        const head = text.match(/<head\b(?:[^>"']|"[^"]*"|'[^']*')*>/i);
        if (head?.index !== undefined) {
            const at = head.index + head[0].length;
            return [{ start: at, end: at, text: `\n${DONE_META}` }];
        }
        const doctype = text.match(/^\s*<!doctype\b[^>]*>/i);
        const at = doctype ? doctype[0].length : 0;
        return [{ start: at, end: at, text: at === 0 ? `${DONE_META}\n` : `\n${DONE_META}` }];
    }
    return ranges.reverse().map(([start, end]) => {
        // Take the whole line when the tag sits alone on it.
        const lineStart = text.lastIndexOf("\n", start - 1) + 1;
        const nl = text.indexOf("\n", end);
        const lineEnd = nl === -1 ? text.length : nl + 1;
        const alone =
            text.slice(lineStart, start).trim() === "" &&
            text.slice(end, lineEnd).trim() === "";
        return alone
            ? { start: lineStart, end: lineEnd, text: "" }
            : { start, end, text: "" };
    });
}
