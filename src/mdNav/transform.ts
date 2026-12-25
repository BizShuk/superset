// Pure markdown-it token transform that injects a collapsible left-edge
// outline navigation panel (linking to every heading in the document) for
// non-TODO Markdown previews.
//
// Uses pure CSS (`:has()` + checkbox toggle) — zero preview JavaScript, so
// VS Code's Markdown preview CSP and re-render cycles stay untouched.
// Kept free of any `vscode` import so it can be unit-tested directly (see
// test/mdNav.test.ts).

import { isTodoDoc } from "../todoPreview/sectionWrap";

export interface TokenLike {
    type: string;
    tag: string;
    nesting: number;
    content: string;
    block: boolean;
    children?: TokenLike[] | null;
}

export type TokenFactory = (
    type: string,
    tag: string,
    nesting: number
) => TokenLike;

export interface NavHeading {
    readonly id: string;
    readonly level: number;
    readonly text: string;
    readonly openTokenIndex: number;
}

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function headingLevel(tag: string): number | undefined {
    const match = /^h([1-6])$/.exec(tag);
    return match ? Number(match[1]) : undefined;
}

function extractInlineText(token: TokenLike): string {
    if (token.children && token.children.length > 0) {
        const parts: string[] = [];
        for (const child of token.children) {
            if (child.type === "text" || child.type === "code_inline") {
                parts.push(child.content);
            } else if (child.type === "softbreak" || child.type === "hardbreak") {
                parts.push(" ");
            }
        }
        return parts.join("").replace(/\s+/g, " ").trim();
    }
    return token.content.replace(/\s+/g, " ").trim();
}

/** Collect every non-empty `h1`-`h6` heading with a stable anchor id. */
export function extractHeadings(tokens: TokenLike[]): NavHeading[] {
    const headings: NavHeading[] = [];
    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i]!;
        if (tok.type !== "heading_open") {
            continue;
        }
        const level = headingLevel(tok.tag);
        const inline = tokens[i + 1];
        if (!level || !inline || inline.type !== "inline") {
            continue;
        }
        const text = extractInlineText(inline);
        if (!text) {
            continue;
        }
        headings.push({
            id: `md-nav-${headings.length + 1}`,
            level,
            text,
            openTokenIndex: i,
        });
    }
    return headings;
}

function buildNavPanelHtml(headings: NavHeading[]): string {
    const items = headings
        .map((h) => {
            const label = escapeHtml(h.text);
            return (
                `<li class="md-nav-item md-nav-l${h.level}">` +
                `<a class="md-nav-link" href="#${h.id}" title="${label}">${label}</a>` +
                `</li>`
            );
        })
        .join("");

    return (
        `<input type="checkbox" id="md-nav-toggle" class="md-nav-tgl">` +
        `<label for="md-nav-toggle" class="md-nav-open-btn" title="Show outline" aria-label="Show outline">☰</label>` +
        `<nav class="md-nav-panel" aria-label="Outline">` +
        `<div class="md-nav-head">` +
        `<span class="md-nav-title">Outline</span>` +
        `<label for="md-nav-toggle" class="md-nav-close-btn" title="Hide outline" aria-label="Hide outline">×</label>` +
        `</div>` +
        `<ul class="md-nav-list">${items}</ul>` +
        `</nav>\n`
    );
}

/**
 * Inject a collapsible left-edge heading outline panel and per-heading anchor
 * targets into non-TODO Markdown documents that contain at least one heading.
 */
export function addMdNavPanel(
    tokens: TokenLike[],
    make: TokenFactory
): TokenLike[] {
    if (isTodoDoc(tokens)) {
        return tokens;
    }
    const headings = extractHeadings(tokens);
    if (headings.length === 0) {
        return tokens;
    }

    const anchorByIndex = new Map<number, string>();
    for (const h of headings) {
        anchorByIndex.set(h.openTokenIndex, h.id);
    }

    const panelTok = make("html_block", "", 0);
    panelTok.content = buildNavPanelHtml(headings);
    panelTok.block = true;

    const out: TokenLike[] = [panelTok];
    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i]!;
        out.push(tok);
        const anchorId = anchorByIndex.get(i);
        if (anchorId) {
            const anchorTok = make("html_inline", "", 0);
            anchorTok.content = `<a class="md-nav-anchor" id="${anchorId}" aria-hidden="true"></a>`;
            anchorTok.block = false;
            out.push(anchorTok);
        }
    }

    return out;
}
