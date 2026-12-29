// Copy an image to the system clipboard with BOTH representations at once:
//   - Raw image bytes (`image/png` / `public.png`) so Web apps paste pixels.
//   - File URL (`public.file-url` / `CF_HDROP`) so Finder / File Explorer
//     pastes the physical file.
//
// Zero native npm dependencies: uses AppKit NSPasteboard via `osascript` (JXA)
// on macOS and System.Windows.Forms Clipboard via PowerShell STA on Windows.
// Kept free of `vscode` imports so it can be unit-tested directly.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, stat, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const FETCH_TIMEOUT_MS = 15_000;
const CLIPBOARD_TIMEOUT_MS = 15_000;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const TEMP_CACHE_SUBDIR = "superset-clipboard-images";

const MIME_TO_EXT: Readonly<Record<string, string>> = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "image/bmp": ".bmp",
    "image/tiff": ".tiff",
    "image/heic": ".heic",
    "image/avif": ".avif",
    "image/x-icon": ".ico",
    "image/vnd.microsoft.icon": ".ico",
    "image/svg+xml": ".svg",
};

const KNOWN_IMG_EXTS = new Set(Object.values(MIME_TO_EXT));

// JXA script writes both `public.png` (NSPasteboardTypePNG) and
// `public.file-url` (NSPasteboardTypeFileURL) onto one NSPasteboardItem so
// macOS synthesizes legacy compatibility types (e.g. NSFilenamesPboardType)
// and both Web paste and Finder file paste succeed from one atomic write.
export const MAC_CLIPBOARD_SCRIPT = [
    'ObjC.import("AppKit");',
    "function isPngData(data) {",
    "    if (!data || data.length < 8) return false;",
    "    const raw = $.NSData.dataWithBytesLength(data.bytes, 8);",
    "    const b64 = raw.base64EncodedStringWithOptions(0).js;",
    '    return b64.startsWith("iVBORw0KGgo=");',
    "}",
    "function run(argv) {",
    "    const filePath = argv[0];",
    '    if (!filePath) throw new Error("Missing image file path.");',
    "    let pngData = null;",
    '    if (/\\.png$/i.test(filePath)) {',
    "        const raw = $.NSData.dataWithContentsOfFile(filePath);",
    "        if (raw && raw.length > 0 && isPngData(raw)) {",
    "            pngData = raw;",
    "        }",
    "    }",
    "    if (!pngData) {",
    "        const img = $.NSImage.alloc.initWithContentsOfFile(filePath);",
    '        if (!img || !img.isValid) throw new Error("Failed to load image: " + filePath);',
    "        const tiff = img.TIFFRepresentation;",
    '        if (!tiff) throw new Error("Failed to encode image TIFF representation.");',
    "        const rep = $.NSBitmapImageRep.imageRepWithData(tiff);",
    '        if (!rep) throw new Error("Failed to create bitmap image representation.");',
    "        pngData = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}));",
    '        if (!pngData || pngData.length === 0) throw new Error("Failed to convert image to PNG.");',
    "    }",
    "    const fileUrl = $.NSURL.fileURLWithPath(filePath);",
    '    if (!fileUrl) throw new Error("Failed to construct file URL.");',
    "    const item = $.NSPasteboardItem.alloc.init;",
    "    if (!item.setDataForType(pngData, $.NSPasteboardTypePNG)) {",
    '        throw new Error("Failed to set public.png on pasteboard item.");',
    "    }",
    "    if (!item.setStringForType(fileUrl.absoluteString, $.NSPasteboardTypeFileURL)) {",
    '        throw new Error("Failed to set public.file-url on pasteboard item.");',
    "    }",
    "    const pb = $.NSPasteboard.generalPasteboard;",
    "    pb.clearContents;",
    "    if (!pb.writeObjects($.NSArray.arrayWithObject(item))) {",
    '        throw new Error("Failed to write pasteboard item.");',
    "    }",
    '    return "ok";',
    "}",
].join("\n");

// PowerShell STA script writes PNG stream + Bitmap (Web/native paste) and
// CF_HDROP FileDropList (File Explorer paste) in a single DataObject.
export const WIN_CLIPBOARD_SCRIPT = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.Windows.Forms",
    "Add-Type -AssemblyName System.Drawing",
    "$path = $env:SUPERSET_IMG_PATH",
    "if (-not $path) { throw 'Missing image file path.' }",
    "$img = [System.Drawing.Image]::FromFile($path)",
    "$ms = New-Object System.IO.MemoryStream",
    "try {",
    "    $img.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)",
    "    $ms.Position = 0",
    "    $data = New-Object System.Windows.Forms.DataObject",
    "    $data.SetData('PNG', $false, $ms)",
    "    $data.SetImage($img)",
    "    $files = New-Object System.Collections.Specialized.StringCollection",
    "    [void]$files.Add($path)",
    "    $data.SetFileDropList($files)",
    "    [System.Windows.Forms.Clipboard]::SetDataObject($data, $true)",
    "} finally {",
    "    $ms.Dispose()",
    "    $img.Dispose()",
    "}",
].join("\n");

export interface ClipboardCommandPlan {
    readonly command: string;
    readonly args: readonly string[];
    readonly env?: NodeJS.ProcessEnv;
}

export interface CopyImageOptions {
    readonly platform?: NodeJS.Platform;
    readonly tmpDir?: string;
    readonly fetchFn?: typeof fetch;
    readonly execPlan?: (plan: ClipboardCommandPlan) => Promise<void>;
}

/** Build the platform-native command plan without touching the OS clipboard. */
export function buildClipboardCommandPlan(
    platform: NodeJS.Platform,
    filePath: string
): ClipboardCommandPlan {
    if (platform === "darwin") {
        return {
            command: "osascript",
            args: ["-l", "JavaScript", "-e", MAC_CLIPBOARD_SCRIPT, filePath],
        };
    }
    if (platform === "win32") {
        return {
            command: "powershell.exe",
            args: [
                "-NoProfile",
                "-NonInteractive",
                "-STA",
                "-Command",
                WIN_CLIPBOARD_SCRIPT,
            ],
            env: { ...process.env, SUPERSET_IMG_PATH: filePath },
        };
    }
    throw new Error(
        `Dual-representation image clipboard copy is not supported on ${platform}.`
    );
}

function safeDecode(value: string): string {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

function sanitizeFileName(name: string): string {
    const cleaned = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim();
    return cleaned || "image";
}

function extensionFromMime(mime: string | null | undefined): string | undefined {
    if (!mime) return undefined;
    const base = mime.split(";")[0]?.trim().toLowerCase();
    return base ? MIME_TO_EXT[base] : undefined;
}

async function ensureLocalFile(filePath: string): Promise<string> {
    const resolved = path.resolve(filePath);
    const info = await stat(resolved);
    if (!info.isFile()) {
        throw new Error(`Image path is not a regular file: ${resolved}`);
    }
    return resolved;
}

function parseDataUrl(rawSrc: string): { bytes: Buffer; ext: string } {
    const match = rawSrc.match(/^data:([^;,]+)?(;base64)?,([\s\S]*)$/i);
    if (!match) {
        throw new Error("Invalid data URL.");
    }
    const mime = match[1]?.trim().toLowerCase() || "image/png";
    const isBase64 = Boolean(match[2]);
    const payload = match[3] ?? "";
    const bytes = isBase64
        ? Buffer.from(payload, "base64")
        : Buffer.from(safeDecode(payload), "utf8");
    if (bytes.length === 0) {
        throw new Error("Data URL image payload is empty.");
    }
    if (bytes.length > MAX_IMAGE_BYTES) {
        throw new Error("Image exceeds 25 MB limit.");
    }
    const ext = extensionFromMime(mime) ?? ".png";
    return { bytes, ext };
}

async function saveTempImage(
    cacheDir: string,
    key: string,
    preferredName: string,
    bytes: Buffer
): Promise<string> {
    await mkdir(cacheDir, { recursive: true });
    const hash = createHash("sha256").update(key).digest("hex").slice(0, 12);
    const filePath = path.join(cacheDir, `${hash}-${sanitizeFileName(preferredName)}`);
    await writeFile(filePath, bytes);
    return filePath;
}

/**
 * Resolve an image source from the preview (relative path, absolute path,
 * `file://` URL, `http(s)://` URL, or `data:` URL) to a real local file path.
 * Remote and data-URL images are persisted under a temp cache directory so
 * Finder / File Explorer can paste the file asynchronously after copy.
 */
export async function resolveImageToLocalFile(
    rawSrc: string,
    baseDir: string,
    options?: Pick<CopyImageOptions, "tmpDir" | "fetchFn">
): Promise<string> {
    const trimmed = rawSrc.trim();
    if (!trimmed) {
        throw new Error("Empty image source.");
    }
    const cacheDir = path.join(
        options?.tmpDir ?? os.tmpdir(),
        TEMP_CACHE_SUBDIR
    );

    if (/^data:/i.test(trimmed)) {
        const { bytes, ext } = parseDataUrl(trimmed);
        return await saveTempImage(cacheDir, trimmed, `image${ext}`, bytes);
    }

    if (/^https?:/i.test(trimmed)) {
        const fetchFn = options?.fetchFn ?? fetch;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
        try {
            const response = await fetchFn(trimmed, {
                signal: controller.signal,
            });
            if (!response.ok) {
                throw new Error(
                    `Failed to fetch image (${response.status} ${response.statusText}).`
                );
            }
            const contentLength = Number(
                response.headers.get("content-length") ?? "0"
            );
            if (Number.isFinite(contentLength) && contentLength > MAX_IMAGE_BYTES) {
                throw new Error("Image exceeds 25 MB limit.");
            }
            const arrayBuf = await response.arrayBuffer();
            const bytes = Buffer.from(arrayBuf);
            if (bytes.length === 0) {
                throw new Error("Fetched image is empty.");
            }
            if (bytes.length > MAX_IMAGE_BYTES) {
                throw new Error("Image exceeds 25 MB limit.");
            }
            const urlObj = new URL(trimmed);
            const rawBase = safeDecode(path.basename(urlObj.pathname));
            const baseExt = path.extname(rawBase).toLowerCase();
            const mimeExt = extensionFromMime(
                response.headers.get("content-type")
            );
            let fileName: string;
            if (rawBase && KNOWN_IMG_EXTS.has(baseExt)) {
                fileName = rawBase;
            } else {
                const stem = rawBase
                    ? rawBase.replace(/\.[^.]+$/, "")
                    : "image";
                fileName = `${stem}${mimeExt ?? ".png"}`;
            }
            return await saveTempImage(cacheDir, trimmed, fileName, bytes);
        } finally {
            clearTimeout(timer);
        }
    }

    if (/^file:/i.test(trimmed)) {
        const cleanUrl = trimmed.replace(/[?#].*$/, "");
        return await ensureLocalFile(fileURLToPath(cleanUrl));
    }

    const cleanPath = safeDecode(trimmed.replace(/[?#].*$/, ""));
    const absPath = path.isAbsolute(cleanPath)
        ? cleanPath
        : path.resolve(baseDir, cleanPath);
    return await ensureLocalFile(absPath);
}

function defaultExecPlan(plan: ClipboardCommandPlan): Promise<void> {
    return new Promise((resolve, reject) => {
        execFile(
            plan.command,
            [...plan.args],
            { timeout: CLIPBOARD_TIMEOUT_MS, env: plan.env },
            (error) => {
                if (error) {
                    reject(error);
                    return;
                }
                resolve();
            }
        );
    });
}

/**
 * Resolve `rawSrc` to a local file and write both `image/png` (`public.png`)
 * and `public.file-url` (`CF_HDROP`) to the OS clipboard in one operation.
 */
export async function copyImageDualToClipboard(
    rawSrc: string,
    baseDir: string,
    options?: CopyImageOptions
): Promise<string> {
    const filePath = await resolveImageToLocalFile(rawSrc, baseDir, options);
    const plan = buildClipboardCommandPlan(
        options?.platform ?? process.platform,
        filePath
    );
    await (options?.execPlan ?? defaultExecPlan)(plan);
    return filePath;
}
