// Toggle the collapsed Frontmatter section with the `f` hotkey when the
// Markdown or TODO preview webview is focused. Shared by VS Code's built-in
// Markdown preview (`contributes["markdown.previewScripts"]`) and Superset's
// `todoPreview` Webviews (`TODO_SCRIPT_FILES`).
(function () {
    "use strict";

    if (window.__supersetMdFrontmatterLoaded) {
        return;
    }
    window.__supersetMdFrontmatterLoaded = true;

    const isEditableTarget = (target) => {
        if (!target || typeof target !== "object") return false;
        const tag = target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
        if (target.isContentEditable) return true;
        return Boolean(
            target.closest &&
                target.closest(
                    "input, textarea, select, [contenteditable='true'], .md-find-bar, .todo-find-bar, .task-edit-input"
                )
        );
    };

    document.addEventListener("keydown", (event) => {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        if (event.key !== "f" && event.key !== "F") return;
        if (isEditableTarget(event.target)) return;

        const toggle = document.getElementById("sec-frontmatter");
        if (!toggle || toggle.type !== "checkbox") return;

        event.preventDefault();
        event.stopPropagation();
        toggle.checked = !toggle.checked;
        if (typeof toggle.dispatchEvent === "function" && typeof Event === "function") {
            toggle.dispatchEvent(new Event("change", { bubbles: true }));
        }
    });
})();
