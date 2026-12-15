/**
 * Source-side checkbox catalog for the HTML Preview checklist overlay.
 *
 * The overlay lists checkboxes found in the HTML *source* (not the rendered
 * DOM), so toggling an entry always maps back to one exact `<input>` tag.
 * Pure string logic: no `vscode` import.
 */

export interface ChecklistEntry {
    /** Offset of `<input` in the source text. */
    readonly start: number;
    /** Offset just past the tag's closing `>`. */
    readonly end: number;
    readonly checked: boolean;
    readonly disabled: boolean;
    readonly label: string;
}

interface Attribute {
    readonly name: string;
    readonly value: string | undefined;
    /** Offsets relative to the tag start, including leading whitespace. */
    readonly start: number;
    readonly end: number;
}

const MAX_LABEL_LENGTH = 80;

// Regions whose content is never rendered as live form controls.
const SKIPPED_REGION = /<!--[\s\S]*?(?:-->|$)|<(script|style|template|textarea|noscript)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi;

const INPUT_TAG = /<input\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;

const ATTRIBUTE = /\s+([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

// Where the visible text that follows a checkbox stops.
const LABEL_TEXT_END = /<(?:input|br|hr|li|p|div|tr|td|th|ul|ol|table|\/li|\/p|\/label|\/div|\/td|\/th|\/tr|\/ul|\/ol|\/button|\/h[1-6])\b/i;

function parseAttributes(tag: string): Attribute[] {
    // Skip `<input`; stop before the closing `>` or `/>`.
    const inner = tag.slice(0, tag.endsWith("/>") ? -2 : -1);
    const attrs: Attribute[] = [];
    ATTRIBUTE.lastIndex = "<input".length;
    let match: RegExpExecArray | null;
    while ((match = ATTRIBUTE.exec(inner)) !== null) {
        attrs.push({
            name: match[1].toLowerCase(),
            value: match[2] ?? match[3] ?? match[4],
            start: match.index,
            end: match.index + match[0].length,
        });
    }
    return attrs;
}

function decodeEntities(text: string): string {
    return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (whole, code: string) => {
        const lower = code.toLowerCase();
        if (lower.startsWith("#x")) {
            return String.fromCodePoint(parseInt(lower.slice(2), 16));
        }
        if (lower.startsWith("#")) {
            return String.fromCodePoint(parseInt(lower.slice(1), 10));
        }
        const named: Record<string, string> = {
            amp: "&",
            lt: "<",
            gt: ">",
            quot: '"',
            apos: "'",
            nbsp: " ",
        };
        return named[lower] ?? whole;
    });
}

function cleanText(html: string): string {
    const text = decodeEntities(html.replace(/<[^>]*>/g, " "))
        .replace(/\s+/g, " ")
        .trim();
    return text.length > MAX_LABEL_LENGTH
        ? `${text.slice(0, MAX_LABEL_LENGTH - 1)}…`
        : text;
}

function labelForId(text: string, id: string): string {
    const labels = /<label\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/label\s*>/gi;
    let match: RegExpExecArray | null;
    while ((match = labels.exec(text)) !== null) {
        const forMatch = match[1].match(/\bfor\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
        if (forMatch && (forMatch[1] ?? forMatch[2] ?? forMatch[3]) === id) {
            return cleanText(match[2]);
        }
    }
    return "";
}

function followingText(text: string, from: number): string {
    const rest = text.slice(from, from + 2000);
    const stop = rest.search(LABEL_TEXT_END);
    return cleanText(stop === -1 ? rest : rest.slice(0, stop));
}

function attrValue(attrs: Attribute[], name: string): string | undefined {
    return attrs.find((a) => a.name === name)?.value;
}

function hasAttr(attrs: Attribute[], name: string): boolean {
    return attrs.some((a) => a.name === name);
}

/** Lists every `<input type="checkbox">` in document order. */
export function scanCheckboxes(text: string): ChecklistEntry[] {
    const skipped: Array<[number, number]> = [];
    SKIPPED_REGION.lastIndex = 0;
    let region: RegExpExecArray | null;
    while ((region = SKIPPED_REGION.exec(text)) !== null) {
        skipped.push([region.index, region.index + region[0].length]);
        if (region[0].length === 0) {
            SKIPPED_REGION.lastIndex++;
        }
    }
    const isSkipped = (offset: number) =>
        skipped.some(([s, e]) => offset >= s && offset < e);

    const entries: ChecklistEntry[] = [];
    INPUT_TAG.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = INPUT_TAG.exec(text)) !== null) {
        if (isSkipped(match.index)) {
            continue;
        }
        const tag = match[0];
        const attrs = parseAttributes(tag);
        if (attrValue(attrs, "type")?.toLowerCase() !== "checkbox") {
            continue;
        }
        const end = match.index + tag.length;
        const id = attrValue(attrs, "id");
        const label =
            cleanText(attrValue(attrs, "aria-label") ?? "") ||
            (id ? labelForId(text, id) : "") ||
            followingText(text, end) ||
            cleanText(attrValue(attrs, "title") ?? "") ||
            `#${entries.length + 1}`;
        entries.push({
            start: match.index,
            end,
            checked: hasAttr(attrs, "checked"),
            disabled: hasAttr(attrs, "disabled"),
            label,
        });
    }
    return entries;
}

/**
 * Returns `tag` with its `checked` attribute present or absent. Every other
 * byte of the tag is preserved.
 */
export function setCheckedAttribute(tag: string, checked: boolean): string {
    const attrs = parseAttributes(tag);
    const existing = attrs.filter((a) => a.name === "checked");
    if (checked) {
        if (existing.length > 0) {
            return tag;
        }
        const closeAt = tag.endsWith("/>") ? tag.length - 2 : tag.length - 1;
        const before = tag.slice(0, closeAt).replace(/\s+$/, "");
        const trailing = tag.slice(before.length, closeAt);
        return `${before} checked${trailing}${tag.slice(closeAt)}`;
    }
    let result = tag;
    for (const attr of [...existing].reverse()) {
        result = result.slice(0, attr.start) + result.slice(attr.end);
    }
    return result;
}
