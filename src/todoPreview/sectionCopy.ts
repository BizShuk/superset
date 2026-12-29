// Pure helper for extracting a Markdown heading section (including all nested
// sub-sections until the next heading of equal or shallower level) and
// normalizing local image references to `file://` URLs so copied sections
// preserve image URLs across web and local files.

import * as path from "node:path";
import { pathToFileURL } from "node:url";

const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})/;
const ATX_HEADING_RE = /^ {0,3}(#{1,6})(?:[ \t]+|$)/;
const URL_SCHEME_RE = /^(?:https?:|data:|file:|blob:)/i;
const HTML_IMG_SRC_RE = /(<img\b[^>]*?\bsrc=["'])([^"']+)(["'])/gi;

interface OpenFence {
    readonly char: string;
    readonly length: number;
}

function updateFenceState(
    line: string,
    fence: OpenFence | null
): { fence: OpenFence | null; isFenceLine: boolean } {
    if (!fence) {
        const open = line.match(FENCE_OPEN_RE);
        if (open?.[1]) {
            const marker = open[1];
            return {
                fence: { char: marker[0]!, length: marker.length },
                isFenceLine: true,
            };
        }
        return { fence: null, isFenceLine: false };
    }
    const closeRe = new RegExp(`^ {0,3}${fence.char}{${fence.length},}[ \\t]*$`);
    if (closeRe.test(line)) {
        return { fence: null, isFenceLine: true };
    }
    return { fence, isFenceLine: false };
}

function splitUrlSuffix(raw: string): { target: string; suffix: string } {
    const hashIdx = raw.indexOf("#");
    const queryIdx = raw.indexOf("?");
    let cut = -1;
    if (hashIdx >= 0 && queryIdx >= 0) {
        cut = Math.min(hashIdx, queryIdx);
    } else if (hashIdx >= 0) {
        cut = hashIdx;
    } else if (queryIdx >= 0) {
        cut = queryIdx;
    }
    if (cut < 0) {
        return { target: raw, suffix: "" };
    }
    return { target: raw.slice(0, cut), suffix: raw.slice(cut) };
}

function safeDecode(value: string): string {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

/**
 * Convert a local image path (relative to `baseDir` or absolute) into a
 * `file://` URL while preserving existing `http(s):`, `data:`, `file:`, and
 * `blob:` URLs as well as any `#fragment` / `?query` suffix.
 */
export function normalizeImageUrl(rawDest: string, baseDir?: string): string {
    const trimmed = rawDest.trim();
    if (!trimmed || URL_SCHEME_RE.test(trimmed) || trimmed.startsWith("#")) {
        return trimmed;
    }
    const { target, suffix } = splitUrlSuffix(trimmed);
    const decoded = safeDecode(target);
    if (!decoded) {
        return trimmed;
    }
    if (path.isAbsolute(decoded)) {
        return `${pathToFileURL(path.resolve(decoded)).href}${suffix}`;
    }
    if (!baseDir) {
        return trimmed;
    }
    return `${pathToFileURL(path.resolve(baseDir, decoded)).href}${suffix}`;
}

function rewriteHtmlImages(segment: string, baseDir?: string): string {
    return segment.replace(
        HTML_IMG_SRC_RE,
        (full, prefix: string, src: string, suffix: string) => {
            const normalized = normalizeImageUrl(src, baseDir);
            if (normalized === src) {
                return full;
            }
            return `${prefix}${normalized}${suffix}`;
        }
    );
}

function rewriteMarkdownImagesInLine(line: string, baseDir?: string): string {
    let out = "";
    let plainBuf = "";
    let i = 0;

    const flushPlain = () => {
        if (plainBuf) {
            out += rewriteHtmlImages(plainBuf, baseDir);
            plainBuf = "";
        }
    };

    while (i < line.length) {
        // Skip inline code spans so literal markdown/HTML examples stay intact.
        if (line[i] === "`") {
            flushPlain();
            let ticks = 0;
            while (i + ticks < line.length && line[i + ticks] === "`") {
                ticks++;
            }
            const fence = "`".repeat(ticks);
            const close = line.indexOf(fence, i + ticks);
            if (close === -1) {
                out += line.slice(i);
                break;
            }
            out += line.slice(i, close + ticks);
            i = close + ticks;
            continue;
        }

        if (line[i] === "!" && line[i + 1] === "[") {
            const altEnd = findClosingBracket(line, i + 2);
            if (altEnd !== -1 && line[altEnd + 1] === "(") {
                const parsed = parseLinkDestination(line, altEnd + 2);
                if (parsed) {
                    const normalized = normalizeImageUrl(parsed.dest, baseDir);
                    const wrapped = parsed.angleWrapped
                        ? `<${normalized}>`
                        : normalized;
                    plainBuf += `${line.slice(i, altEnd + 2)}${wrapped}${parsed.trailing})`;
                    i = parsed.endIndex + 1;
                    continue;
                }
            }
        }

        plainBuf += line[i];
        i++;
    }

    flushPlain();
    return out;
}

function findClosingBracket(line: string, start: number): number {
    let depth = 0;
    for (let i = start; i < line.length; i++) {
        const ch = line[i]!;
        if (ch === "\\") {
            i++;
            continue;
        }
        if (ch === "[") {
            depth++;
        } else if (ch === "]") {
            if (depth === 0) return i;
            depth--;
        }
    }
    return -1;
}

function parseLinkDestination(
    line: string,
    start: number
): {
    dest: string;
    angleWrapped: boolean;
    trailing: string;
    endIndex: number;
} | null {
    let i = start;
    while (i < line.length && (line[i] === " " || line[i] === "\t")) {
        i++;
    }
    if (i >= line.length) {
        return null;
    }

    if (line[i] === "<") {
        const closeAngle = line.indexOf(">", i + 1);
        if (closeAngle === -1) return null;
        const closeParen = line.indexOf(")", closeAngle + 1);
        if (closeParen === -1) return null;
        return {
            dest: line.slice(i + 1, closeAngle),
            angleWrapped: true,
            trailing: line.slice(closeAngle + 1, closeParen),
            endIndex: closeParen,
        };
    }

    const destStart = i;
    let parenDepth = 0;
    while (i < line.length) {
        const ch = line[i]!;
        if (ch === "\\") {
            i += 2;
            continue;
        }
        if (ch === "(") {
            parenDepth++;
            i++;
            continue;
        }
        if (ch === ")") {
            if (parenDepth === 0) {
                return {
                    dest: line.slice(destStart, i),
                    angleWrapped: false,
                    trailing: "",
                    endIndex: i,
                };
            }
            parenDepth--;
            i++;
            continue;
        }
        if (ch === " " || ch === "\t") {
            break;
        }
        i++;
    }

    const dest = line.slice(destStart, i);
    const closeParen = line.indexOf(")", i);
    if (closeParen === -1) {
        return null;
    }
    return {
        dest,
        angleWrapped: false,
        trailing: line.slice(i, closeParen),
        endIndex: closeParen,
    };
}

function rewriteImagesInSection(
    lines: readonly string[],
    baseDir?: string
): string[] {
    let fence: OpenFence | null = null;
    return lines.map((line) => {
        const wasInFence = fence !== null;
        const next = updateFenceState(line, fence);
        fence = next.fence;
        if (wasInFence || next.isFenceLine) {
            return line;
        }
        return rewriteMarkdownImagesInLine(line, baseDir);
    });
}

/**
 * Extract the Nth ATX heading section (0-based, outside fenced code blocks),
 * including all nested sub-headings and content until the next heading of
 * equal or shallower level (or EOF). Local image references outside code
 * blocks are converted to `file://` URLs when `baseDir` is provided (or when
 * already absolute).
 */
export function extractSectionCopyTextFromMarkdown(
    markdown: string,
    sectionIndex: number,
    baseDir?: string
): string | undefined {
    if (!Number.isInteger(sectionIndex) || sectionIndex < 0) {
        return undefined;
    }

    const lines = markdown.split(/\r?\n/);
    let fence: OpenFence | null = null;
    let seen = 0;
    let startIdx = -1;
    let targetLevel = 0;
    let endIdx = lines.length;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        const wasInFence = fence !== null;
        const next = updateFenceState(line, fence);
        fence = next.fence;
        if (wasInFence || next.isFenceLine) {
            continue;
        }

        const match = line.match(ATX_HEADING_RE);
        if (!match?.[1]) {
            continue;
        }
        const level = match[1].length;

        if (startIdx === -1) {
            if (seen === sectionIndex) {
                startIdx = i;
                targetLevel = level;
            } else {
                seen++;
            }
            continue;
        }

        if (level <= targetLevel) {
            endIdx = i;
            break;
        }
    }

    if (startIdx === -1) {
        return undefined;
    }

    let trimmedEnd = endIdx;
    while (trimmedEnd > startIdx + 1 && lines[trimmedEnd - 1]!.trim() === "") {
        trimmedEnd--;
    }

    const sectionLines = rewriteImagesInSection(
        lines.slice(startIdx, trimmedEnd),
        baseDir
    );
    return sectionLines.join("\n");
}
