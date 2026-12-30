// Pure helpers for detecting and rendering `mermaid` fenced code blocks.
// The raw source stays inside `<pre class="mermaid"><code>...</code></pre>` so
// previews without JavaScript, copy serialization, and syntax-error fallback
// all keep the original diagram text.

export function isMermaidFenceInfo(info: string): boolean {
    const first = info.trim().split(/\s+/)[0] ?? "";
    return first.toLowerCase() === "mermaid";
}

export function renderMermaidFence(
    content: string,
    escapeHtml: (value: string) => string
): string {
    const escaped = escapeHtml(content.replace(/\n$/, ""));
    return `<div class="mermaid-block"><pre class="mermaid"><code>${escaped}</code></pre></div>\n`;
}
