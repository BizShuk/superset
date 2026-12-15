(function () {
    "use strict";

    function throttle(fn, waitMs) {
        var timer = null;
        var lastArgs = null;
        return function () {
            lastArgs = arguments;
            if (timer !== null) {
                return;
            }
            timer = setTimeout(function () {
                timer = null;
                var args = lastArgs;
                lastArgs = null;
                fn.apply(null, args);
            }, waitMs);
        };
    }

    function getData(attr) {
        var el = document.getElementById("vscode-html-preview-data");
        if (!el) {
            return {};
        }
        var raw = el.getAttribute(attr);
        if (!raw) {
            return {};
        }
        try {
            return JSON.parse(raw);
        } catch (_err) {
            return {};
        }
    }

    function getCodeLineElements() {
        var elements = [];
        var nodes = document.getElementsByClassName("code-line");
        for (var i = 0; i < nodes.length; i++) {
            var element = nodes[i];
            if (element.hasAttribute("data-line")) {
                var line = +element.getAttribute("data-line");
                if (!isNaN(line)) {
                    elements.push({ element: element, line: line });
                }
            }
        }
        return elements;
    }

    function getElementsForSourceLine(targetLine) {
        var lineNumber = Math.floor(targetLine);
        var elements = getCodeLineElements();
        var previous = elements[0] || null;
        for (var i = 0; i < elements.length; i++) {
            var entry = elements[i];
            if (entry.line === lineNumber) {
                return { previous: entry, next: undefined };
            }
            if (entry.line > lineNumber) {
                return { previous: previous, next: entry };
            }
            previous = entry;
        }
        return { previous: previous };
    }

    function getLineElementsAtPageOffset(offset) {
        var elements = getCodeLineElements();
        var position = offset - window.scrollY;
        var lo = -1;
        var hi = elements.length - 1;
        while (lo + 1 < hi) {
            var mid = Math.floor((lo + hi) / 2);
            var bounds = elements[mid].element.getBoundingClientRect();
            if (bounds.top + bounds.height >= position) {
                hi = mid;
            } else {
                lo = mid;
            }
        }
        var hiElement = elements[hi];
        var hiBounds = hiElement ? hiElement.element.getBoundingClientRect() : null;
        if (hi >= 1 && hiBounds && hiBounds.top > position) {
            return { previous: elements[lo], next: hiElement };
        }
        if (hi > 1 && hiBounds && hiBounds.top === 0 && hiBounds.height === 0) {
            return { previous: elements[hi], next: elements[hi + 1] };
        }
        return { previous: hiElement };
    }

    function getEditorLineNumberForPageOffset(offset) {
        var pair = getLineElementsAtPageOffset(offset);
        if (!pair.previous) {
            return null;
        }
        if (pair.next) {
            var prevBounds = pair.previous.element.getBoundingClientRect();
            var nextBounds = pair.next.element.getBoundingClientRect();
            if (nextBounds.top !== prevBounds.top) {
                var progress = (offset - window.scrollY - prevBounds.top) / (nextBounds.top - prevBounds.top);
                return pair.previous.line + progress * (pair.next.line - pair.previous.line);
            }
        }
        return pair.previous.line;
    }

    function scrollToRevealSourceLine(line) {
        if (line <= 0) {
            window.scroll(window.scrollX, 0);
            return;
        }
        var pair = getElementsForSourceLine(line);
        if (!pair.previous) {
            return;
        }
        var rect = pair.previous.element.getBoundingClientRect();
        var previousTop = rect.top;
        var scrollTo = window.scrollY + previousTop;
        if (pair.next) {
            var nextRect = pair.next.element.getBoundingClientRect();
            var betweenProgress = (line - pair.previous.line) / (pair.next.line - pair.previous.line);
            scrollTo += betweenProgress * (nextRect.top - previousTop);
        }
        window.scroll(window.scrollX, Math.max(1, scrollTo));
    }

    var settings = getData("data-settings");
    var vscode = acquireVsCodeApi();
    // Webview state survives re-render and window reload; keep the last
    // scroll offset of this document so the preview reopens where it was.
    var saved = vscode.getState() || {};
    var sameSource = saved.source === settings.source;
    var savedScrollY = sameSource && typeof saved.scrollY === "number" ? saved.scrollY : undefined;
    var state = { source: settings.source, scrollY: savedScrollY, checklistOpen: sameSource && saved.checklistOpen === true };
    vscode.setState(state);

    function saveScroll() {
        state.scrollY = window.scrollY;
        vscode.setState(state);
    }

    var messaging = {
        postMessage: function (type, body) {
            vscode.postMessage({ type: type, source: settings.source, body: body });
        },
        postCommand: function (command, args) {
            messaging.postMessage("command", { command: command, args: args });
        }
    };

    // Top-right overlay, fixed while scrolling. Holds two independent parts:
    // - Done badge: whether this document has been read; the mark is a
    //   `<meta name="superset-done">` in the source, toggled host-side.
    // - Checklist: the source's checkboxes (built host-side) as ✅ / ⬜ rows.
    //   Clicking the mark asks the extension to rewrite that checkbox's
    //   `checked` attribute (the edit re-renders the preview); clicking the
    //   label scrolls to the checkbox in the page.
    var OVERLAY_ID = "superset-overlay";
    var PANEL_BOX =
        "background:var(--vscode-editorWidget-background,#252526);color:var(--vscode-editorWidget-foreground,#ccc);" +
        "border:1px solid var(--vscode-editorWidget-border,#454545);border-radius:6px;box-shadow:0 2px 8px var(--vscode-widget-shadow,rgba(0,0,0,.36));";
    var OVERLAY_STYLE =
        "#" + OVERLAY_ID + "{position:fixed;top:8px;right:8px;z-index:2147483647;display:flex;flex-direction:column;align-items:flex-end;gap:6px;" +
        "max-width:min(360px,80vw);max-height:calc(100vh - 16px);font:13px/1.4 var(--vscode-font-family,sans-serif)}" +
        "#" + OVERLAY_ID + " .sd-done{" + PANEL_BOX + "padding:4px 10px;font-weight:600}" +
        "#" + OVERLAY_ID + " .sc-panel{" + PANEL_BOX + "overflow:auto;max-height:70vh;padding:6px 0;align-self:stretch}" +
        "#" + OVERLAY_ID + " .sc-title{padding:2px 12px 6px;font-weight:600;opacity:.8}" +
        "#" + OVERLAY_ID + " .sc-row{display:flex;gap:8px;align-items:flex-start;padding:3px 12px}" +
        "#" + OVERLAY_ID + " .sc-row:hover{background:var(--vscode-list-hoverBackground,rgba(255,255,255,.08))}" +
        "#" + OVERLAY_ID + " .sc-mark,#" + OVERLAY_ID + " .sc-label{padding:0;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}" +
        "#" + OVERLAY_ID + " .sc-label{flex:1}" +
        "#" + OVERLAY_ID + " .sc-label:hover{text-decoration:underline}" +
        "#" + OVERLAY_ID + " .sc-mark:disabled{cursor:default;opacity:.5}" +
        "#" + OVERLAY_ID + " .sc-empty{padding:3px 12px;opacity:.7}";

    var overlay = null;
    var overlayStyle = null;

    function buildDoneBadge() {
        var badge = document.createElement("div");
        badge.className = "sd-done";
        badge.setAttribute("role", "status");
        badge.textContent = "\u2705 Done";
        return badge;
    }

    function buildChecklist() {
        var items = Array.isArray(settings.checklist) ? settings.checklist : [];
        var done = items.filter(function (item) { return item.checked; }).length;
        var panel = document.createElement("div");
        panel.className = "sc-panel";
        panel.setAttribute("role", "group");
        panel.setAttribute("aria-label", "Checklist");
        var title = document.createElement("div");
        title.className = "sc-title";
        title.textContent = "Checklist " + done + "/" + items.length;
        panel.appendChild(title);
        if (items.length === 0) {
            var empty = document.createElement("div");
            empty.className = "sc-empty";
            empty.textContent = "No checkboxes";
            panel.appendChild(empty);
        }
        items.forEach(function (item, index) {
            var row = document.createElement("div");
            row.className = "sc-row";
            var mark = document.createElement("button");
            mark.type = "button";
            mark.className = "sc-mark";
            mark.disabled = item.disabled === true;
            mark.setAttribute("role", "checkbox");
            mark.setAttribute("aria-checked", item.checked ? "true" : "false");
            mark.textContent = item.checked ? "\u2705" : "\u2B1C";
            mark.addEventListener("click", function () {
                // Optimistic: the re-render after the source edit confirms it.
                item.checked = !item.checked;
                messaging.postMessage("toggleCheckbox", { index: index, checked: item.checked });
                renderOverlay();
            });
            var label = document.createElement("button");
            label.type = "button";
            label.className = "sc-label";
            label.textContent = item.label;
            label.title = "Go to checkbox";
            label.addEventListener("click", function () {
                revealCheckbox(index);
            });
            row.appendChild(mark);
            row.appendChild(label);
            panel.appendChild(row);
        });
        return panel;
    }

    // Scrolls the index-th rendered checkbox into view and flashes it. The
    // host lists checkboxes in source order; rendered order matches unless a
    // page script injects or removes checkboxes.
    function revealCheckbox(index) {
        var boxes = Array.prototype.filter.call(
            document.querySelectorAll('input[type="checkbox"]'),
            function (box) { return !overlay || !overlay.contains(box); }
        );
        var target = boxes[index];
        if (!target) {
            return;
        }
        target.scrollIntoView({ block: "center", behavior: "smooth" });
        var previous = target.style.outline;
        var previousOffset = target.style.outlineOffset;
        target.style.outline = "2px solid var(--vscode-focusBorder,#007fd4)";
        target.style.outlineOffset = "2px";
        setTimeout(function () {
            target.style.outline = previous;
            target.style.outlineOffset = previousOffset;
        }, 1500);
    }

    function renderOverlay() {
        if (overlay && overlay.parentNode) {
            overlay.parentNode.removeChild(overlay);
        }
        overlay = null;
        if ((!settings.done && !state.checklistOpen) || !document.body) {
            return;
        }
        if (!overlayStyle) {
            overlayStyle = document.createElement("style");
            overlayStyle.textContent = OVERLAY_STYLE;
            (document.head || document.body).appendChild(overlayStyle);
        }
        overlay = document.createElement("div");
        overlay.id = OVERLAY_ID;
        if (settings.done) {
            overlay.appendChild(buildDoneBadge());
        }
        if (state.checklistOpen) {
            overlay.appendChild(buildChecklist());
        }
        document.body.appendChild(overlay);
    }

    function toggleChecklist() {
        state.checklistOpen = !state.checklistOpen;
        vscode.setState(state);
        renderOverlay();
    }

    if (window.cspAlerter && typeof window.cspAlerter.setPoster === "function") {
        window.cspAlerter.setPoster(messaging);
    }

    var scrollDisabled = true;
    var activeLine = null;

    function markActiveLine(line) {
        var current = document.getElementsByClassName("code-active-line");
        while (current.length > 0) {
            current[0].classList.remove("code-active-line");
        }
        activeLine = null;
        var found = getElementsForSourceLine(line + 1);
        if (found.previous) {
            found.previous.element.classList.add("code-active-line");
            activeLine = found.previous.element;
        }
    }

    var onReady = function () {
        renderOverlay();
        setTimeout(function () {
            // A visible source editor wins (its line is the live position);
            // otherwise fall back to the offset saved before re-render/reload.
            var initialLine = settings.line === undefined || settings.line === null ? NaN : +settings.line;
            if (settings.scrollPreviewWithEditor && !isNaN(initialLine)) {
                scrollDisabled = true;
                scrollToRevealSourceLine(initialLine);
            } else if (typeof savedScrollY === "number") {
                scrollDisabled = true;
                window.scroll(window.scrollX, savedScrollY);
            }
        }, 0);
    };

    window.addEventListener("scroll", throttle(saveScroll, 100));

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", onReady, { once: true });
    } else {
        onReady();
    }

    var doScroll = throttle(function (line) {
        scrollDisabled = true;
        scrollToRevealSourceLine(line);
    }, 50);

    window.addEventListener("resize", function () {
        scrollDisabled = true;
    }, true);

    window.addEventListener("message", function (event) {
        if (!event.data || event.data.source !== settings.source) {
            return;
        }
        switch (event.data.type) {
            case "onDidChangeTextEditorSelection":
                markActiveLine(event.data.line);
                break;
            case "toggleChecklist":
                toggleChecklist();
                break;
            case "updateView":
                if (!isNaN(event.data.line)) {
                    settings.line = event.data.line;
                    doScroll(event.data.line);
                }
                break;
        }
    }, false);

    document.addEventListener("dblclick", function (event) {
        if (!settings.doubleClickToSwitchToEditor) {
            return;
        }
        for (var node = event.target; node; node = node.parentNode) {
            if (node.tagName === "A" || node.id === OVERLAY_ID) {
                return;
            }
        }
        var line = getEditorLineNumberForPageOffset(event.pageY);
        if (typeof line === "number" && !isNaN(line)) {
            messaging.postMessage("didClick", { line: Math.floor(line) });
        }
    });

    // Resolved hrefs of local links: `file://`, legacy `vscode-resource:`,
    // or the webview resource origin produced by the injected <base>
    // (`https://file+.vscode-resource.vscode-cdn.net/<abs path>`). Anything
    // else (http/https sites, mailto) keeps the default external handling.
    function localLinkTarget(href) {
        if (/^(file:\/\/|vscode-resource:)/i.test(href)) {
            var parts = href.replace(/^(file:\/\/|vscode-resource:)/i, "").split("#");
            return { path: parts[0], fragment: parts[1] || "" };
        }
        var url;
        try {
            url = new URL(href);
        } catch (e) {
            return undefined;
        }
        if (/\.vscode-resource\.vscode-cdn\.net$/i.test(url.hostname)) {
            return { path: url.pathname, fragment: url.hash.replace(/^#/, "") };
        }
        return undefined;
    }

    document.addEventListener("click", function (event) {
        if (!event) {
            return;
        }
        var node = event.target;
        while (node) {
            if (node.tagName === "A" && node.href) {
                var rawHref = node.getAttribute("href") || "";
                if (rawHref.indexOf("#") === 0) {
                    break;
                }
                var local = localLinkTarget(node.href);
                if (local) {
                    messaging.postCommand("superset.htmlOpenDocumentLink", [local]);
                    event.preventDefault();
                    event.stopPropagation();
                }
                break;
            }
            node = node.parentNode;
        }
    }, true);

    if (settings.scrollEditorWithPreview) {
        window.addEventListener("scroll", throttle(function () {
            if (scrollDisabled) {
                scrollDisabled = false;
            } else {
                var line = getEditorLineNumberForPageOffset(window.scrollY);
                if (typeof line === "number" && !isNaN(line)) {
                    messaging.postMessage("revealLine", { line: line });
                }
            }
        }, 50));
    }
})();
