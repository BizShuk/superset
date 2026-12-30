import { describe, expect, it } from "vitest";
import { extractFenceLang, injectDataLang } from "../src/codeLangLabel/inject";

describe("codeLangLabel", () => {
    it("extracts safe language identifiers and ignores tree or empty info", () => {
        expect(extractFenceLang("ts")).toBe("ts");
        expect(extractFenceLang("bash title=demo")).toBe("bash");
        expect(extractFenceLang("c++")).toBe("c++");
        expect(extractFenceLang("tree")).toBeUndefined();
        expect(extractFenceLang("mermaid")).toBeUndefined();
        expect(extractFenceLang("MERMAID")).toBeUndefined();
        expect(extractFenceLang("")).toBeUndefined();
        expect(extractFenceLang('js" onclick="x')).toBeUndefined();
    });

    it("adds data-lang only to the first opening <pre> tag", () => {
        expect(injectDataLang('<pre class="hljs"><code>x</code></pre>', "typescript")).toBe(
            '<pre data-lang="typescript" class="hljs"><code>x</code></pre>'
        );
        expect(injectDataLang('<pre class="tree-block"><code>x</code></pre>', "tree")).toBe(
            '<pre class="tree-block"><code>x</code></pre>'
        );
    });
});
