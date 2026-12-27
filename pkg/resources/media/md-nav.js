// Toggle the Markdown preview outline nav panel with Ctrl+Cmd+S when the
// preview webview is focused. Runs inside VS Code's built-in Markdown preview
// via `contributes["markdown.previewScripts"]`.
(function () {
    "use strict";

    window.addEventListener("keydown", function (event) {
        if (
            !event.ctrlKey ||
            !event.metaKey ||
            event.altKey ||
            event.shiftKey
        ) {
            return;
        }
        if (event.code !== "KeyS" && event.key.toLowerCase() !== "s") {
            return;
        }
        var toggle = document.getElementById("md-nav-toggle");
        if (!(toggle instanceof HTMLInputElement)) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        toggle.checked = !toggle.checked;
    }, true);
})();
