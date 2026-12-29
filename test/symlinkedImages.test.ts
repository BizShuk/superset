import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { extendWithSymlinkedImages } from "../src/todoPreview/symlinkedImages";

describe("extendWithSymlinkedImages", () => {
    let base: string;
    let root: string;
    let doc: string;

    beforeEach(() => {
        base = realpathSync(mkdtempSync(path.join(tmpdir(), "symlinked-images-")));
        root = path.join(base, "workspace");
        mkdirSync(root);
        mkdirSync(path.join(base, "external", "notes"), { recursive: true });
        writeFileSync(path.join(base, "external", "a.jpg"), "x");
        writeFileSync(path.join(root, "local.jpg"), "x");
        symlinkSync(path.join(base, "external"), path.join(root, "linked"));
        doc = path.join(root, "linked", "notes", "n.md");
    });

    afterEach(() => rmSync(base, { recursive: true, force: true }));

    function render(attrs: Record<string, string>, env: object): Record<string, string> {
        const md = { renderer: { rules: { image: () => "" } } } as any;
        extendWithSymlinkedImages(md, () => root);
        const token = {
            attrGet: (k: string) => attrs[k] ?? null,
            attrSet: (k: string, v: string) => (attrs[k] = v),
        };
        md.renderer.rules.image([token], 0, {}, env, {});
        return attrs;
    }
    const previewEnv = () => ({
        resourceProvider: {},
        currentDocument: { scheme: "file", fsPath: doc },
    });

    it("embeds an image whose real path leaves the workspace", () => {
        const expected = { src: "data:image/jpeg;base64,eA==", "data-src": "../a.jpg" };
        expect(render({ src: "../a.jpg" }, previewEnv())).toEqual(expected);
        expect(
            render({ src: "https://webview/a.jpg", "data-src": "../a.jpg" }, previewEnv())
        ).toEqual(expected);
    });

    it("leaves other images and non-preview renders alone", () => {
        for (const src of ["../../local.jpg", "../missing.jpg", "../../../external/a.jpg", "https://x/a.jpg"]) {
            expect(render({ src }, previewEnv())).toEqual({ src });
        }
        expect(render({ src: "../a.jpg" }, {})).toEqual({ src: "../a.jpg" });
    });
});
