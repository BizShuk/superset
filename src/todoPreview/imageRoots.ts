// Extra webview resource roots for images reached through a symlink.
//
// VS Code resolves a webview resource to its real path and rejects it when that
// path is outside every root, so an image under a workspace symlink whose
// target lives elsewhere needs its real folder listed as a root too.

import { realpath } from "node:fs/promises";
import * as path from "node:path";

export function isInside(root: string, target: string): boolean {
    const rel = path.relative(root, target);
    return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/**
 * Real folders of `images` that a symlink takes out of their own folder.
 * Images whose written path is outside `roots` never widen access.
 */
export async function resolveSymlinkedImageRoots(
    images: Iterable<string>,
    roots: readonly string[]
): Promise<string[]> {
    const found = new Set<string>();
    await Promise.all(
        [...new Set(images)]
            .filter((image) => roots.some((root) => isInside(root, image)))
            .map(async (image) => {
                try {
                    const real = await realpath(image);
                    if (real !== image) {
                        found.add(path.dirname(real));
                    }
                } catch {
                    // Missing image: nothing to authorize.
                }
            })
    );
    return [...found];
}
