// linkUtils — the single source of truth for todo-link parsing/resolution
// helpers shared by the `todo` panel (and the
// `todoEngine` command factory that serves both).
//
// History: `extractLink` / `resolveTodoLink` / `cleanLabelText` previously
// lived in `src/todo/todoTreeProvider.ts`, with a mirror-copy of
// `extractLink` here and a third copy (`resolveTodoLinkFactory`) in
// `commandFactory.ts`. The duplication existed because the factory must
// not import from a panel module (one-way dependency direction). Now
// that this module is the canonical home, the panel-side copies are
// removed and the factory's local copy is deleted — one implementation,
// imported from here by all three consumers.
//
// All functions are pure (no I/O, no `vscode`), so they are unit-tested
// in isolation in `test/todoEngine/linkUtils.test.ts` and
// `test/todoTreeProvider.test.ts`.

import * as path from "node:path";

const MARKDOWN_LINK_RE = /\[([^\]]*)\]\(([^)]+)\)/;
const RAW_URL_RE = /https?:\/\/[^\s]+/;

/**
 * Extract the first hyperlink (Markdown link target or raw HTTP/HTTPS
 * URL) from text. Returns `null` when no link is present.
 */
export function extractLink(text: string): string | null {
    // 1. Check for markdown link: [text](target)
    const markdownMatch = text.match(MARKDOWN_LINK_RE);
    if (markdownMatch) {
        return markdownMatch[2]!.trim();
    }
    // 2. Check for HTTP/HTTPS URL
    const urlMatch = text.match(RAW_URL_RE);
    if (urlMatch) {
        return urlMatch[0].trim();
    }
    return null;
}

/**
 * Replace markdown links `[text](target)` with just the link text, so
 * a row label renders without the trailing URL.
 */
export function cleanLabelText(text: string): string {
    return text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1");
}

export interface ResolvedLink {
    readonly type: "url" | "file";
    readonly uriOrPath: string;
}

/**
 * Resolve a todo link target to a full path or URL, taking into
 * account workspace-relative paths and `file://` protocols.
 *
 * - `http(s)://...` and `file:///...` (three slashes) are treated as
 *   absolute URLs and returned verbatim.
 * - `file://<path>` (two slashes) is stripped of the `file://` prefix
 *   and then treated as a path.
 * - Absolute paths (`/...`) are returned as-is.
 * - Everything else is joined onto `workspaceFolder`.
 */
export function resolveTodoLink(
    target: string,
    workspaceFolder: string
): ResolvedLink {
    if (
        target.startsWith("http://") ||
        target.startsWith("https://") ||
        target.startsWith("file:///")
    ) {
        return { type: "url", uriOrPath: target };
    }

    let cleanPath = target;
    if (target.startsWith("file://")) {
        cleanPath = target.substring("file://".length);
    }

    const resolvedPath = path.isAbsolute(cleanPath)
        ? cleanPath
        : path.join(workspaceFolder, cleanPath);

    return { type: "file", uriOrPath: resolvedPath };
}

/**
 * Kinds whose rows carry a hyperlink in `text`. Used by the Copy
 * command to decide whether the clipboard should receive the label
 * alone (plain checkbox/list/section/plan) or the label + the link
 * target on a second line.
 *
 * `*Archived` variants are included because the archive status is
 * purely visual (it changes icon + viewItem) and does not strip the
 * underlying link.
 */
const LINK_BEARING_KINDS = new Set<string>([
    "checkboxWithLink",
    "checkboxWithLinkArchived",
    "listWithLink",
    "listWithLinkArchived",
]);

/**
 * Format a `*WithLink` row for the Copy command without duplicating
 * the extracted link target:
 * - Markdown link `[text](target)` → unwraps that first link to plain
 *   label text on line 1 and puts the bare target on line 2 so users
 *   can paste the target straight into a browser, terminal, or chat
 *   while keeping any additional links untouched. If the cleaned label
 *   is empty or identical to the target, returns only the target.
 * - Bare HTTP/HTTPS URL (no Markdown wrapper) → returns `item.text`
 *   once so the URL is not repeated on a second line.
 * - No extractable link → falls back to `${item.text}\n${item.text}`.
 *
 * Returns `null` for non-link-bearing kinds so callers fall back to
 * copying the plain label via `item.text`.
 */
export function formatLinkCopyText(item: {
    readonly kind: string;
    readonly text: string;
}): string | null {
    if (!LINK_BEARING_KINDS.has(item.kind)) return null;

    const markdownMatch = item.text.match(MARKDOWN_LINK_RE);
    if (markdownMatch) {
        const target = markdownMatch[2]!.trim();
        const label = item.text.replace(MARKDOWN_LINK_RE, "$1").trim();
        return !label || label === target ? target : `${label}\n${target}`;
    }

    if (RAW_URL_RE.test(item.text)) {
        return item.text;
    }

    return `${item.text}\n${item.text}`;
}
