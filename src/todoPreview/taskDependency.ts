// Pure markdown-it token transform for task dependencies in `README.todo`.
//
// Syntax:
//   - Anchor / task ID:  `[#id]`
//   - Dependency ref:    `[dep:#id]` or `[dep:#id1, #id2]`
//
// Runs in two passes over the token stream:
//   1. Index every `[#id]` definition (its enclosing heading section and done
//      state) and every `[dep:#...]` reference (its enclosing section).
//   2. Replace markers with styled inline HTML badges and clickable `#todo-dep-*`
//      fragment links. When a dependency crosses section boundaries, both the
//      dependent task, the provider task, and the two section headings carry
//      explicit cross-section markers.
//
// Skips code, HTML, link text, and heading text so code samples and URLs stay
// untouched. Kept free of any `vscode` import for direct unit testing.

import type { TokenFactory, TokenLike } from "./sectionWrap";

const ID_PATTERN = "[a-zA-Z0-9][a-zA-Z0-9._-]*";
const DEP_TOKEN_RE = new RegExp(
    `\\[(#${ID_PATTERN}|dep:\\s*#${ID_PATTERN}(?:\\s*,\\s*#${ID_PATTERN})*)\\]`,
    "g"
);
const CHECKED_INPUT_RE = /<input\b[^>]*\btype=["']checkbox["'][^>]*\bchecked(?:\s|=|>|\/)/i;
const RAW_CHECKED_TEXT_RE = /^\s*\[[xX]\](?:\s|$)/;
const ARCHIVE_SECTION_RE = /^archive$/i;

interface SectionMeta {
    readonly index: number;
    readonly title: string;
    readonly isArchive: boolean;
    readonly headingInline: TokenLike | null;
    readonly outgoingSections: Map<string, number>; // target sec title -> ref count
    readonly incomingSections: Map<string, number>; // source sec title -> ref count
}

interface TaskIdDef {
    readonly id: string;
    readonly section: SectionMeta;
    readonly done: boolean;
    readonly crossDependents: Map<string, { firstRefId: string; count: number }>;
}

interface DepRefOccurrence {
    readonly id: string;
    readonly section: SectionMeta;
    readonly refAnchorId: string;
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

function isInlineChecked(inline: TokenLike, section: SectionMeta): boolean {
    if (section.isArchive) {
        return true;
    }
    const children = inline.children;
    if (!children || children.length === 0) {
        return false;
    }
    for (const child of children) {
        if (child.type === "html_inline") {
            if (CHECKED_INPUT_RE.test(child.content)) {
                return true;
            }
            if (/<input\b/i.test(child.content)) {
                return false;
            }
            continue;
        }
        if (child.type === "text") {
            if (child.content.length === 0) {
                continue;
            }
            return RAW_CHECKED_TEXT_RE.test(child.content);
        }
        break;
    }
    return false;
}

function parseDepIds(raw: string): string[] {
    return raw
        .slice("dep:".length)
        .split(",")
        .map((part) => part.trim().slice(1))
        .filter((id) => id.length > 0);
}

function makeSection(
    index: number,
    title: string,
    headingInline: TokenLike | null
): SectionMeta {
    return {
        index,
        title,
        isArchive: ARCHIVE_SECTION_RE.test(title),
        headingInline,
        outgoingSections: new Map(),
        incomingSections: new Map(),
    };
}

function incrementCount(map: Map<string, number>, key: string): void {
    map.set(key, (map.get(key) ?? 0) + 1);
}

function renderIdBadge(def: TaskIdDef, isDuplicate: boolean): string {
    const safeId = escapeHtml(def.id);
    if (isDuplicate) {
        return `<span class="todo-dep-id is-dup" title="Duplicate task ID: #${safeId}">#${safeId}</span>`;
    }

    const anchorId = `todo-dep-${def.id}`;
    if (def.crossDependents.size === 0) {
        const title = `Task ID: #${safeId}`;
        return `<span class="todo-dep-id" id="${anchorId}" title="${title}">#${safeId}</span>`;
    }

    const entries = [...def.crossDependents.entries()];
    const sectionSummary = entries
        .map(([secTitle, info]) =>
            info.count > 1 ? `${secTitle} (${info.count})` : secTitle
        )
        .join(", ");
    const idTitle = escapeHtml(
        `Task ID: #${def.id} - required by: ${sectionSummary}`
    );
    const outLinks = entries
        .map(([secTitle, info]) => {
            const safeSec = escapeHtml(secTitle);
            const suffix = info.count > 1 ? ` ×${info.count}` : "";
            const linkTitle = escapeHtml(
                `Required by ${info.count} task${info.count > 1 ? "s" : ""} in ${secTitle}`
            );
            return `<a class="todo-dep-out" href="#${info.firstRefId}" title="${linkTitle}">↗ ${safeSec}${suffix}</a>`;
        })
        .join("");

    return (
        `<span class="todo-dep-id is-cross-source" id="${anchorId}" title="${idTitle}">#${safeId}</span>` +
        outLinks
    );
}

function renderDepBadge(
    ref: DepRefOccurrence,
    def: TaskIdDef | undefined
): string {
    const safeId = escapeHtml(ref.id);
    if (!def) {
        return `<span class="todo-dep todo-dep-missing" title="Unresolved dependency: #${safeId}">? #${safeId}</span>`;
    }

    const href = `#todo-dep-${def.id}`;
    const doneCls = def.done ? " is-done" : "";
    const statusMark = def.done ? "✓ " : "";
    const statusSuffix = def.done ? " (done)" : "";

    if (def.section.index !== ref.section.index) {
        const safeSec = escapeHtml(def.section.title);
        const title = escapeHtml(
            `Cross-section dependency: #${def.id} in "${def.section.title}"${statusSuffix}`
        );
        return (
            `<a class="todo-dep todo-dep-cross${doneCls}" id="${ref.refAnchorId}" href="${href}" title="${title}">` +
            `${statusMark}<span class="todo-dep-arrow">⇄</span>` +
            `<span class="todo-dep-sec">${safeSec}</span>` +
            `<span class="todo-dep-sep">·</span>#${safeId}</a>`
        );
    }

    const title = escapeHtml(`Depends on #${def.id}${statusSuffix}`);
    return (
        `<a class="todo-dep todo-dep-same${doneCls}" id="${ref.refAnchorId}" href="${href}" title="${title}">` +
        `${statusMark}↳ #${safeId}</a>`
    );
}

function renderSectionBadges(section: SectionMeta): string {
    const parts: string[] = [];
    if (section.incomingSections.size > 0) {
        const list = [...section.incomingSections.entries()];
        const summary = list
            .map(([t, c]) => (c > 1 ? `${t} ×${c}` : t))
            .join(", ");
        const title = escapeHtml(`Depends on tasks in: ${summary}`);
        parts.push(
            `<span class="todo-sec-dep todo-sec-dep-in" title="${title}">↙ ${escapeHtml(summary)}</span>`
        );
    }
    if (section.outgoingSections.size > 0) {
        const list = [...section.outgoingSections.entries()];
        const summary = list
            .map(([t, c]) => (c > 1 ? `${t} ×${c}` : t))
            .join(", ");
        const title = escapeHtml(`Required by tasks in: ${summary}`);
        parts.push(
            `<span class="todo-sec-dep todo-sec-dep-out" title="${title}">↗ ${escapeHtml(summary)}</span>`
        );
    }
    return parts.join("");
}

function forEachInlineTextOutsideLinks(
    inline: TokenLike,
    visit: (text: string) => void
): void {
    if (!inline.children) {
        return;
    }
    let linkDepth = 0;
    for (const child of inline.children) {
        if (child.type === "link_open") {
            linkDepth++;
            continue;
        }
        if (child.type === "link_close") {
            linkDepth = Math.max(0, linkDepth - 1);
            continue;
        }
        if (child.type === "text" && linkDepth === 0 && child.content) {
            visit(child.content);
        }
    }
}

export function highlightDependencyTokens(
    tokens: TokenLike[],
    make: TokenFactory
): void {
    const sections: SectionMeta[] = [];
    const rootSection = makeSection(0, "Top", null);
    sections.push(rootSection);

    const defsById = new Map<string, TaskIdDef>();
    const refs: DepRefOccurrence[] = [];
    const inlineSectionMap = new Map<TokenLike, SectionMeta>();
    const defTokenTargets: Array<{ key: string; def: TaskIdDef; dup: boolean }> = [];
    let refCounter = 0;
    let headingDepth = 0;
    let currentSection = rootSection;

    // Pass 1: collect sections, `[#id]` anchors, and `[dep:#...]` references.
    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i]!;
        if (token.type === "heading_open") {
            headingDepth++;
            const inline = tokens[i + 1];
            const rawTitle = (inline?.content ?? "").trim() || "Section";
            currentSection = makeSection(
                sections.length,
                rawTitle,
                inline?.type === "inline" ? inline : null
            );
            sections.push(currentSection);
            continue;
        }
        if (token.type === "heading_close") {
            headingDepth = Math.max(0, headingDepth - 1);
            continue;
        }
        if (headingDepth > 0 || token.type !== "inline" || !token.children) {
            continue;
        }

        const section = currentSection;
        inlineSectionMap.set(token, section);
        const done = isInlineChecked(token, section);

        forEachInlineTextOutsideLinks(token, (text) => {
            DEP_TOKEN_RE.lastIndex = 0;
            let match: RegExpExecArray | null;
            while ((match = DEP_TOKEN_RE.exec(text)) !== null) {
                const raw = match[1]!;
                if (raw.startsWith("#")) {
                    const id = raw.slice(1);
                    if (!defsById.has(id)) {
                        const def: TaskIdDef = {
                            id,
                            section,
                            done,
                            crossDependents: new Map(),
                        };
                        defsById.set(id, def);
                        defTokenTargets.push({ key: id, def, dup: false });
                    } else {
                        defTokenTargets.push({
                            key: id,
                            def: defsById.get(id)!,
                            dup: true,
                        });
                    }
                } else {
                    for (const depId of parseDepIds(raw)) {
                        refCounter++;
                        refs.push({
                            id: depId,
                            section,
                            refAnchorId: `todo-dep-from-${refCounter}`,
                        });
                    }
                }
            }
        });
    }

    if (defsById.size === 0 && refs.length === 0) {
        return;
    }

    // Link cross-section references back to provider definitions and sections.
    for (const ref of refs) {
        const def = defsById.get(ref.id);
        if (!def || def.section.index === ref.section.index) {
            continue;
        }
        const existing = def.crossDependents.get(ref.section.title);
        if (existing) {
            existing.count++;
        } else {
            def.crossDependents.set(ref.section.title, {
                firstRefId: ref.refAnchorId,
                count: 1,
            });
        }
        incrementCount(def.section.outgoingSections, ref.section.title);
        incrementCount(ref.section.incomingSections, def.section.title);
    }

    // Pass 2: replace tokens with styled HTML badges.
    let defCursor = 0;
    let refCursor = 0;
    headingDepth = 0;

    for (const token of tokens) {
        if (token.type === "heading_open") {
            headingDepth++;
            continue;
        }
        if (token.type === "heading_close") {
            headingDepth = Math.max(0, headingDepth - 1);
            continue;
        }
        if (headingDepth > 0 || token.type !== "inline" || !token.children) {
            continue;
        }
        if (!inlineSectionMap.has(token)) {
            continue;
        }

        const next: TokenLike[] = [];
        let linkDepth = 0;
        let mutated = false;

        for (const child of token.children) {
            if (child.type === "link_open") {
                linkDepth++;
                next.push(child);
                continue;
            }
            if (child.type === "link_close") {
                linkDepth = Math.max(0, linkDepth - 1);
                next.push(child);
                continue;
            }
            if (child.type === "text" && linkDepth === 0 && child.content) {
                DEP_TOKEN_RE.lastIndex = 0;
                if (DEP_TOKEN_RE.test(child.content)) {
                    mutated = true;
                    DEP_TOKEN_RE.lastIndex = 0;
                    let cursor = 0;
                    let match: RegExpExecArray | null;
                    while ((match = DEP_TOKEN_RE.exec(child.content)) !== null) {
                        if (match.index > cursor) {
                            const plain = make("text", "", 0);
                            plain.content = child.content.slice(
                                cursor,
                                match.index
                            );
                            next.push(plain);
                        }
                        const raw = match[1]!;
                        const badge = make("html_inline", "", 0);
                        if (raw.startsWith("#")) {
                            const target = defTokenTargets[defCursor++]!;
                            badge.content = renderIdBadge(
                                target.def,
                                target.dup
                            );
                        } else {
                            const depIds = parseDepIds(raw);
                            const rendered = depIds
                                .map(() => {
                                    const ref = refs[refCursor++]!;
                                    return renderDepBadge(
                                        ref,
                                        defsById.get(ref.id)
                                    );
                                })
                                .join("");
                            badge.content = rendered;
                        }
                        next.push(badge);
                        cursor = match.index + match[0].length;
                    }
                    if (cursor < child.content.length) {
                        const tail = make("text", "", 0);
                        tail.content = child.content.slice(cursor);
                        next.push(tail);
                    }
                    continue;
                }
            }
            next.push(child);
        }

        if (mutated) {
            token.children = next;
        }
    }

    // Append subtle cross-section indicators to affected section headings.
    // Using `html_inline` keeps `inline.content` (used for `data-title`) and
    // `mdNav` outline text untouched.
    for (const section of sections) {
        if (!section.headingInline) {
            continue;
        }
        const badges = renderSectionBadges(section);
        if (!badges) {
            continue;
        }
        const tok = make("html_inline", "", 0);
        tok.content = badges;
        if (section.headingInline.children) {
            section.headingInline.children.push(tok);
        } else {
            const textTok = make("text", "", 0);
            textTok.content = section.headingInline.content;
            section.headingInline.children = [textTok, tok];
        }
    }
}
