// Pure helpers for expanding local `**plans/*.md` links in TODO Preview HTML:
// extracts the first H1 heading as the link label and the brief text between
// that H1 and the next heading as a collapsed `<details>` block beneath the link.
// Kept free of `vscode` and `fs` I/O (caller injects `readPlan`).

import * as path from "node:path";

export interface PlanSummary {
    readonly title: string;
    readonly brief: string;
}

const FENCE_RE = /^```|^~~~/;
const H1_RE = /^#\s+(.+?)\s*#*\s*$/;
const ANY_HEADING_RE = /^#{1,6}\s+/;
export const PLAN_PATH_RE = /(?:^|\/)plans\/.+\.(?:md|markdown)$/i;

function decodeCleanHref(href: string): string {
    const clean = href.replace(/#.*$/, "").replace(/\?.*$/, "");
    try {
        return decodeURIComponent(clean);
    } catch {
        // Keep raw href when percent-encoding is malformed.
        return clean;
    }
}

/**
 * Parse a Markdown plan file's first H1 title and the prose between that H1
 * and the next heading (outside fenced code blocks).
 */
export function extractPlanSummary(markdown: string): PlanSummary | undefined {
    const lines = markdown.replace(/\r\n/g, "\n").split("\n");
    let inFence = false;
    let h1Index = -1;
    let title = "";

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (FENCE_RE.test(line.trim())) {
            inFence = !inFence;
            continue;
        }
        if (inFence) continue;
        const match = line.match(H1_RE);
        if (match?.[1]) {
            h1Index = i;
            title = match[1].trim();
            break;
        }
    }
    if (h1Index === -1 || !title) {
        return undefined;
    }

    const briefLines: string[] = [];
    inFence = false;
    for (let i = h1Index + 1; i < lines.length; i++) {
        const line = lines[i]!;
        if (FENCE_RE.test(line.trim())) {
            inFence = !inFence;
            briefLines.push(line);
            continue;
        }
        if (!inFence && ANY_HEADING_RE.test(line)) {
            break;
        }
        briefLines.push(line);
    }

    return {
        title,
        brief: briefLines.join("\n").trim(),
    };
}

/** True when `href` points to a local markdown file inside a `plans/` folder. */
export function isLocalPlanHref(href: string): boolean {
    if (!href || /^(?:https?:|mailto:|#)/i.test(href)) {
        return false;
    }
    return PLAN_PATH_RE.test(decodeCleanHref(href));
}

/**
 * Resolve a local `**plans/*.md` href to a normalized POSIX relative path
 * (relative to `workspaceFolder` when inside the workspace, otherwise relative
 * to `baseDir`). Returns `undefined` for external or non-plan links.
 */
export function resolvePlanRelativePath(
    href: string,
    baseDir: string,
    workspaceFolder: string
): string | undefined {
    if (!isLocalPlanHref(href)) {
        return undefined;
    }
    const decoded = decodeCleanHref(href);
    const absPath = decoded.startsWith("file://")
        ? path.resolve(decoded.slice("file://".length))
        : path.resolve(baseDir, decoded);
    const workspaceRel = path.relative(workspaceFolder, absPath);
    const rel =
        workspaceRel &&
        !workspaceRel.startsWith("..") &&
        !path.isAbsolute(workspaceRel)
            ? workspaceRel
            : path.relative(baseDir, absPath);
    return rel ? rel.split(path.sep).join("/") : undefined;
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function formatBriefHtml(brief: string): string {
    const escaped = escapeHtml(brief);
    return escaped
        .replace(/`([^`\n]+)`/g, "<code>$1</code>")
        .replace(/\n{2,}/g, "</p><p>")
        .replace(/\n/g, "<br>");
}

const ANCHOR_RE = /<a\b([^>]*?\bhref=["']([^"']+)["'][^>]*)>([\s\S]*?)<\/a>/gi;

/**
 * Replace local `**plans/*.md` anchor text with each plan's first H1 and
 * append a default-collapsed `<details class="plan-brief">` with its brief
 * text right after the link (on the next line via block layout).
 */
export async function expandPlanLinksInHtml(
    html: string,
    baseDir: string,
    readPlan: (absPath: string) => Promise<string | undefined>
): Promise<string> {
    const matches = [...html.matchAll(ANCHOR_RE)];
    if (matches.length === 0) {
        return html;
    }

    const cache = new Map<string, PlanSummary | undefined>();
    const loadPlan = async (href: string): Promise<PlanSummary | undefined> => {
        if (!isLocalPlanHref(href)) return undefined;
        const decoded = decodeCleanHref(href);
        const absPath = decoded.startsWith("file://")
            ? path.resolve(decoded.slice("file://".length))
            : path.resolve(baseDir, decoded);
        if (cache.has(absPath)) return cache.get(absPath);

        const content = await readPlan(absPath);
        const parsed = content ? extractPlanSummary(content) : undefined;
        cache.set(absPath, parsed);
        return parsed;
    };

    let out = "";
    let cursor = 0;
    for (const match of matches) {
        const index = match.index ?? 0;
        const [full, attrs, href] = match;
        out += html.slice(cursor, index);
        const summary = await loadPlan(href!);
        if (!summary) {
            out += full;
        } else {
            const linkHtml = `<a${attrs}>${escapeHtml(summary.title)}</a>`;
            if (summary.brief) {
                const body = `<p>${formatBriefHtml(summary.brief)}</p>`;
                out += `${linkHtml}<details class="plan-brief"><summary>Brief</summary><div class="plan-brief-body">${body}</div></details>`;
            } else {
                out += linkHtml;
            }
        }
        cursor = index + full.length;
    }
    out += html.slice(cursor);
    return out;
}
