// Render ```mermaid fenced code blocks into inline SVGs using the bundled
// `mermaid.min.js`. Shared by VS Code's built-in Markdown preview
// (`contributes["markdown.previewScripts"]`) and Superset's `todoPreview`
// Webviews (`TODO_SCRIPT_FILES`).
(function () {
    "use strict";

    if (window.__supersetMdMermaidLoaded) {
        return;
    }
    window.__supersetMdMermaidLoaded = true;

    let renderSeq = 0;
    let queue = Promise.resolve();

    const getMermaid = () => {
        const candidate = globalThis.mermaid || window.mermaid;
        return candidate && typeof candidate.render === "function"
            ? candidate
            : undefined;
    };

    const resolveTheme = () => {
        const body = document.body;
        const isBaseLight = Boolean(
            body &&
                (body.classList.contains("vscode-light") ||
                    body.classList.contains("vscode-high-contrast-light"))
        );
        const themeAlt = document.getElementById("theme-alt");
        const flipped = Boolean(themeAlt && themeAlt.checked);
        const isLight = flipped ? !isBaseLight : isBaseLight;
        return isLight ? "default" : "dark";
    };

    const cleanupTempErrorNode = (id) => {
        const temp = document.getElementById("d" + id);
        if (temp && temp.parentNode) {
            temp.parentNode.removeChild(temp);
        }
    };

    const ensureChild = (block, className) => {
        let child = block.querySelector(":scope > ." + className);
        if (!child) {
            child = document.createElement("div");
            child.className = className;
            block.insertBefore(child, block.firstChild);
        }
        return child;
    };

    const removeChildIfPresent = (block, className) => {
        const child = block.querySelector(":scope > ." + className);
        if (child && child.parentNode) {
            child.parentNode.removeChild(child);
        }
    };

    const renderBlock = async (mermaid, block, theme) => {
        const codeEl = block.querySelector(":scope > pre.mermaid > code");
        const raw = codeEl
            ? codeEl.textContent || ""
            : (block.querySelector(":scope > pre.mermaid") || {}).textContent || "";
        const source = raw.replace(/\r\n/g, "\n").trim();
        if (!source) {
            return;
        }
        const key = theme + "\n" + source;
        if (block.dataset.mermaidKey === key) {
            return;
        }
        const gen = String((Number(block.dataset.mermaidGen) || 0) + 1);
        block.dataset.mermaidGen = gen;
        const id = "superset-mermaid-" + ++renderSeq;

        try {
            mermaid.initialize({
                startOnLoad: false,
                securityLevel: "strict",
                suppressErrorRendering: true,
                theme,
            });
            const result = await mermaid.render(id, source);
            if (!block.isConnected || block.dataset.mermaidGen !== gen) {
                return;
            }
            const diagramEl = ensureChild(block, "mermaid-diagram");
            diagramEl.innerHTML = result.svg;
            if (typeof result.bindFunctions === "function") {
                result.bindFunctions(diagramEl);
            }
            removeChildIfPresent(block, "mermaid-error");
            block.classList.remove("is-error");
            block.classList.add("is-rendered");
            block.dataset.mermaidKey = key;
        } catch (err) {
            cleanupTempErrorNode(id);
            if (!block.isConnected || block.dataset.mermaidGen !== gen) {
                return;
            }
            removeChildIfPresent(block, "mermaid-diagram");
            const errorEl = ensureChild(block, "mermaid-error");
            const message =
                err && typeof err.message === "string"
                    ? err.message
                    : String(err);
            errorEl.textContent = "Mermaid render error: " + message;
            block.classList.remove("is-rendered");
            block.classList.add("is-error");
            block.dataset.mermaidKey = key;
        }
    };

    const renderAll = () => {
        const mermaid = getMermaid();
        if (!mermaid) {
            return;
        }
        const blocks = [...document.querySelectorAll(".mermaid-block")];
        if (blocks.length === 0) {
            return;
        }
        const theme = resolveTheme();
        queue = queue.then(async () => {
            for (const block of blocks) {
                await renderBlock(mermaid, block, theme);
            }
        });
    };

    const start = () => {
        renderAll();
        window.addEventListener("vscode.markdown.updateContent", renderAll);
        document.addEventListener("change", (event) => {
            if (event.target && event.target.id === "theme-alt") {
                renderAll();
            }
        });
        if (typeof MutationObserver === "function" && document.body) {
            const observer = new MutationObserver(renderAll);
            observer.observe(document.body, {
                attributes: true,
                attributeFilter: ["class"],
            });
        }
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", start, { once: true });
    } else {
        start();
    }
})();
