// Pure markdown-it token transform that converts the horizontal YAML
// frontmatter table emitted by `markdown-it-github-preamble`
// (`bierner.markdown-yaml-preamble`) into a vertical key-value table wrapped
// in a collapsible section that starts collapsed by default.
//
// Kept free of any `vscode` import so it can be unit-tested directly (see
// test/frontmatter.test.ts).

import type { TokenFactory, TokenLike } from "./sectionWrap";

export interface FrontmatterEntry {
    readonly key: string;
    readonly value: string;
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function extractCells(
    tokens: TokenLike[],
    startIdx: number,
    endIdx: number,
    openType: string,
    closeType: string
): string[] {
    const cells: string[] = [];
    let i = startIdx;
    while (i < endIdx) {
        if (tokens[i]!.type !== openType) {
            i++;
            continue;
        }
        let j = i + 1;
        const parts: string[] = [];
        while (j < endIdx && tokens[j]!.type !== closeType) {
            if (tokens[j]!.type === "inline") {
                parts.push(tokens[j]!.content);
            }
            j++;
        }
        cells.push(parts.join(""));
        i = j + 1;
    }
    return cells;
}

/** Extract key-value pairs from a `preamble_open`..`preamble_close` slice. */
export function extractFrontmatterEntries(
    tokens: TokenLike[],
    openIdx: number,
    closeIdx: number
): FrontmatterEntry[] {
    let theadStart = -1;
    let theadEnd = -1;
    let tbodyStart = -1;
    let tbodyEnd = -1;

    for (let i = openIdx + 1; i < closeIdx; i++) {
        const type = tokens[i]!.type;
        if (type === "preamble_thead_open" && theadStart === -1) {
            theadStart = i + 1;
        } else if (type === "preamble_thead_close" && theadStart !== -1 && theadEnd === -1) {
            theadEnd = i;
        } else if (type === "preamble_tbody_open" && tbodyStart === -1) {
            tbodyStart = i + 1;
        } else if (type === "preamble_tbody_close" && tbodyStart !== -1 && tbodyEnd === -1) {
            tbodyEnd = i;
        }
    }

    if (theadStart === -1 || theadEnd === -1) {
        return [];
    }

    const keys = extractCells(
        tokens,
        theadStart,
        theadEnd,
        "preamble_th_open",
        "preamble_th_close"
    );
    const values =
        tbodyStart !== -1 && tbodyEnd !== -1
            ? extractCells(
                  tokens,
                  tbodyStart,
                  tbodyEnd,
                  "preamble_td_open",
                  "preamble_td_close"
              )
            : [];

    return keys.map((key, index) => ({
        key,
        value: values[index] ?? "",
    }));
}

const FRONTMATTER_TOKEN_RE = /`([^`\r\n]+)`|"([^"\r\n]+)"|(^|[^\w])'([^'\r\n]+)'(?=$|[^\w])/g;

function formatFrontmatterValue(value: string): string {
    let out = "";
    let lastIndex = 0;
    FRONTMATTER_TOKEN_RE.lastIndex = 0;
    for (const match of value.matchAll(FRONTMATTER_TOKEN_RE)) {
        const index = match.index ?? 0;
        const prefix = match[3] ?? "";
        if (index > lastIndex) {
            out += escapeHtml(value.slice(lastIndex, index));
        }
        if (prefix) {
            out += escapeHtml(prefix);
        }
        if (match[1] !== undefined) {
            out += `<code>${escapeHtml(match[1])}</code>`;
        } else if (match[2] !== undefined) {
            out += `<span class="fm-quote">${escapeHtml(`"${match[2]}"`)}</span>`;
        } else if (match[4] !== undefined) {
            out += `<span class="fm-quote">${escapeHtml(`'${match[4]}'`)}</span>`;
        }
        lastIndex = index + match[0].length;
    }
    if (lastIndex < value.length) {
        out += escapeHtml(value.slice(lastIndex));
    }
    return out;
}

function isTagsKey(key: string): boolean {
    return key.trim().toLowerCase() === "tags";
}

const IMAGE_PATH_EXT_RE =
    /\.(?:png|jpe?g|gif|webp|avif|svg|bmp|ico)(?:[?#][^\s]*)?$/i;
const UNSAFE_SCHEME_RE = /^(?!https?:\/\/)[a-z][a-z0-9+.-]*:/i;

function unwrapQuotes(raw: string): string {
    const trimmed = raw.trim();
    if (trimmed.length >= 2) {
        const first = trimmed[0];
        const last = trimmed[trimmed.length - 1];
        if (
            (first === '"' && last === '"') ||
            (first === "'" && last === "'") ||
            (first === "`" && last === "`")
        ) {
            return trimmed.slice(1, -1).trim();
        }
    }
    return trimmed;
}

export function isImagePath(raw: string): boolean {
    const candidate = unwrapQuotes(raw);
    if (!candidate || /\s/.test(candidate)) {
        return false;
    }
    if (UNSAFE_SCHEME_RE.test(candidate)) {
        return false;
    }
    return IMAGE_PATH_EXT_RE.test(candidate);
}

function extractFrontmatterImagePaths(value: string): string[] | undefined {
    const trimmed = value.trim();
    if (!trimmed) {
        return undefined;
    }
    const items = trimmed
        .split(",")
        .map((item) => unwrapQuotes(item))
        .filter((item) => item.length > 0);
    if (items.length === 0 || !items.every((item) => isImagePath(item))) {
        return undefined;
    }
    return items;
}

function formatFrontmatterImages(paths: readonly string[]): string {
    const items = paths
        .map((src) => {
            const escaped = escapeHtml(src);
            return `<img class="fm-thumb" src="${escaped}" alt="${escaped}" title="${escaped}" loading="lazy" decoding="async">`;
        })
        .join(" ");
    return `<span class="fm-images">${items}</span>`;
}

function formatFrontmatterTags(value: string): string {
    const tags = value
        .split(",")
        .map((tag) => tag.trim())
        .filter((tag) => tag.length > 0);
    if (tags.length === 0) {
        return "";
    }
    const items = tags
        .map((tag) => `<span class="fm-tag">${escapeHtml(tag)}</span>`)
        .join(" ");
    return `<span class="fm-tags">${items}</span>`;
}

function renderFrontmatterSection(entries: readonly FrontmatterEntry[]): string {
    const rows = entries
        .map(({ key, value }) => {
            const imagePaths = isTagsKey(key)
                ? undefined
                : extractFrontmatterImagePaths(value);
            const rendered = isTagsKey(key)
                ? formatFrontmatterTags(value)
                : imagePaths
                  ? formatFrontmatterImages(imagePaths)
                  : formatFrontmatterValue(value);
            return `<tr><th scope="row">${escapeHtml(key)}</th><td>${rendered}</td></tr>`;
        })
        .join("");

    return (
        '<section class="sec sec--frontmatter" data-title="Frontmatter">' +
        '<input type="checkbox" class="sec-tgl" id="sec-frontmatter" checked>' +
        '<label class="sec-head" for="sec-frontmatter">' +
        '<span class="frontmatter-title">Frontmatter</span>' +
        "</label>" +
        '<div class="sec-body">' +
        '<div class="md-table-wrap">' +
        `<table class="frontmatter-table"><tbody>${rows}</tbody></table>` +
        "</div>" +
        "</div>" +
        "</section>"
    );
}

/**
 * Replace a `preamble_open`..`preamble_close` horizontal table emitted by
 * `markdown-it-github-preamble` with a vertical key-value table inside a
 * `.sec--frontmatter` section that is collapsed by default.
 */
export function transformFrontmatter(
    tokens: TokenLike[],
    make: TokenFactory
): TokenLike[] {
    const openIdx = tokens.findIndex((tok) => tok.type === "preamble_open");
    if (openIdx === -1) {
        return tokens;
    }

    let closeIdx = -1;
    for (let i = openIdx + 1; i < tokens.length; i++) {
        if (tokens[i]!.type === "preamble_close") {
            closeIdx = i;
            break;
        }
    }
    if (closeIdx === -1) {
        return tokens;
    }

    const entries = extractFrontmatterEntries(tokens, openIdx, closeIdx);
    if (entries.length === 0) {
        return tokens;
    }

    const section = make("html_block", "", 0);
    section.content = renderFrontmatterSection(entries);
    section.block = true;

    return [
        ...tokens.slice(0, openIdx),
        section,
        ...tokens.slice(closeIdx + 1),
    ];
}
