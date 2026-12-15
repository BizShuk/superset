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
    var state = { source: settings.source, scrollY: savedScrollY };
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

    // Read-only `✅ Done` badge, top-right and fixed while scrolling. The mark
    // is a `<meta name="superset-done">` in the source; it is toggled from
    // the Checklist view title, and the edit re-renders this preview.
    function renderDoneBadge() {
        if (!settings.done || !document.body) {
            return;
        }
        var badge = document.createElement("div");
        badge.id = "superset-done";
        badge.setAttribute("role", "status");
        badge.textContent = "\u2705 Done";
        badge.style.cssText =
            "position:fixed;top:8px;right:8px;z-index:2147483647;padding:4px 10px;font:600 13px/1.4 var(--vscode-font-family,sans-serif);" +
            "background:var(--vscode-editorWidget-background,#252526);color:var(--vscode-editorWidget-foreground,#ccc);" +
            "border:1px solid var(--vscode-editorWidget-border,#454545);border-radius:6px;box-shadow:0 2px 8px var(--vscode-widget-shadow,rgba(0,0,0,.36));pointer-events:none";
        document.body.appendChild(badge);
    }

    // Scrolls the index-th rendered checkbox into view and flashes it; the
    // Checklist view lists checkboxes in source order, which matches the
    // rendered order unless a page script injects or removes checkboxes.
    function revealCheckbox(index) {
        var target = document.querySelectorAll('input[type="checkbox"]')[index];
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
        renderDoneBadge();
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
            case "revealCheckbox":
                revealCheckbox(event.data.index);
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
