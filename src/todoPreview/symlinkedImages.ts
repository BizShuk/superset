// Inline images that VS Code's built-in Markdown Preview refuses to load.
//
// Its resource roots cannot be extended per image, and an image whose real path
// leaves the workspace through a symlink is rejected. The preview CSP allows
// `data:` images, so exactly those images are embedded.

import { readFileSync, realpathSync, statSync } from "node:fs";
import * as path from "node:path";
import { isInside } from "./imageRoots";

const MAX_INLINE_BYTES = 20 * 1024 * 1024;
const MIME_BY_EXT: Record<string, string> = {
    ".apng": "image/apng",
    ".avif": "image/avif",
    ".bmp": "image/bmp",
    ".gif": "image/gif",
    ".ico": "image/x-icon",
    ".jpeg": "image/jpeg",
    ".jpg": "image/jpeg",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
};

/** Data URI for an image a symlink takes out of `root`, otherwise `undefined`. */
export function inlineSymlinkedImage(
    src: string,
    documentPath: string,
    root: string
): string | undefined {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(src)) {
        return undefined;
    }
    try {
        const target = decodeURIComponent(src.replace(/[?#].*$/, ""));
        const image = target.startsWith("/")
            ? path.join(root, target)
            : path.resolve(path.dirname(documentPath), target);
        const mime = MIME_BY_EXT[path.extname(image).toLowerCase()];
        if (!mime || !isInside(root, image)) {
            return undefined;
        }
        const real = realpathSync(image);
        if (isInside(realpathSync(root), real)) {
            return undefined;
        }
        const stat = statSync(real);
        if (!stat.isFile() || stat.size > MAX_INLINE_BYTES) {
            return undefined;
        }
        return `data:${mime};base64,${readFileSync(real).toString("base64")}`;
    } catch {
        // Missing or unreadable image: keep the preview's own behaviour.
        return undefined;
    }
}

/** Wrap the image renderer; only acts inside the built-in Markdown Preview. */
export function extendWithSymlinkedImages(
    md: any,
    getRoot: (document: any) => string | undefined
): void {
    const render = md.renderer.rules.image;
    md.renderer.rules.image = (
        tokens: any[],
        idx: number,
        options: any,
        env: any,
        self: any
    ): string => {
        const token = tokens[idx];
        const document = env?.currentDocument;
        // `data-src` holds the written path once VS Code has rewritten `src`.
        const src = token.attrGet("data-src") ?? token.attrGet("src");
        if (src && env?.resourceProvider && document?.scheme === "file") {
            const inlined = inlineSymlinkedImage(
                src,
                document.fsPath,
                getRoot(document) ?? path.dirname(document.fsPath)
            );
            if (inlined) {
                token.attrSet("src", inlined);
                token.attrSet("data-src", src);
            }
        }
        return render
            ? render(tokens, idx, options, env, self)
            : self.renderToken(tokens, idx, options);
    };
}
