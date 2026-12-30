// Pure helper to attach a sanitized `data-lang` attribute to fenced code
// block `<pre>` output so pkg/resources/styles/markdown-preview.css can display a quiet
// language label in the top-right corner without wrapping or mutating code.

const SAFE_LANG_RE = /^[a-zA-Z0-9_+#.-]+$/;

export function extractFenceLang(info: string): string | undefined {
    const first = info.trim().split(/\s+/)[0] ?? "";
    const lower = first.toLowerCase();
    if (!first || first === "tree" || lower === "mermaid" || !SAFE_LANG_RE.test(first)) {
        return undefined;
    }
    return first;
}

export function injectDataLang(html: string, info: string): string {
    const lang = extractFenceLang(info);
    if (!lang) {
        return html;
    }
    return html.replace(/<pre(?=\s|>)/, `<pre data-lang="${lang}"`);
}
