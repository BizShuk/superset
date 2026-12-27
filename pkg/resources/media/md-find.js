// Custom DOM-based find bar for VS Code's built-in Markdown preview
// (`.md` and `README.todo` editor previews).
//
// Antigravity IDE / stock Electron builds lack Microsoft's patched
// `WebFrameMain.findInFrame()` API, so VS Code's native WebviewFindWidget
// silently returns zero matches. Intercepting Cmd+F / Ctrl+F at `document`
// (before VS Code's bubble-phase `window` listener in `webview/pre/index.html`)
// opens this lightweight DOM find bar instead.
(function () {
    "use strict";

    if (window.__supersetMdFindLoaded) {
        return;
    }
    window.__supersetMdFindLoaded = true;

    const isMac = /mac/i.test(navigator.platform || navigator.userAgent || "");
    const isFindShortcut = (event) =>
        !event.altKey &&
        !event.shiftKey &&
        (event.key === "f" || event.key === "F") &&
        (isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey);

    const isEditableTarget = (target) => {
        if (!target || typeof target !== "object") return false;
        const tag = target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
        if (target.isContentEditable) return true;
        return Boolean(
            target.closest &&
                target.closest("input, textarea, select, [contenteditable='true']")
        );
    };

    const FIND_EXCLUDE_SELECTOR =
        "script, style, input, textarea, button, .md-find-bar, .md-nav-panel, .md-nav-open-btn, .filter-bar, .fold-ctl, mark.md-find-hit";

    const findBar = document.createElement("div");
    findBar.className = "md-find-bar";
    findBar.hidden = true;
    findBar.setAttribute("role", "search");
    findBar.setAttribute("aria-label", "Find in Markdown Preview");

    const findInput = document.createElement("input");
    findInput.type = "text";
    findInput.className = "md-find-input";
    findInput.placeholder = "Find";
    findInput.setAttribute("aria-label", "Find in Markdown Preview");

    const findCount = document.createElement("span");
    findCount.className = "md-find-count";
    findCount.setAttribute("aria-live", "polite");

    const createFindButton = (className, label, title, symbol) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "md-find-btn " + className;
        btn.tabIndex = -1;
        btn.setAttribute("aria-label", label);
        btn.setAttribute("title", title);
        btn.textContent = symbol;
        return btn;
    };

    const findPrevBtn = createFindButton(
        "md-find-prev",
        "Previous match",
        "Previous match (Shift+Enter)",
        "↑"
    );
    const findNextBtn = createFindButton(
        "md-find-next",
        "Next match",
        "Next match (Enter)",
        "↓"
    );
    const findCloseBtn = createFindButton(
        "md-find-close",
        "Close find",
        "Close (Escape)",
        "×"
    );

    findBar.append(findInput, findCount, findPrevBtn, findNextBtn, findCloseBtn);

    const ensureFindBarMounted = () => {
        if (document.body && !findBar.isConnected) {
            document.body.prepend(findBar);
        }
    };
    ensureFindBarMounted();

    let findOpen = false;
    let findQuery = "";
    let findMatches = [];
    let findIndex = -1;
    const autoOpenedDetails = new Set();

    const getSearchRoot = () =>
        document.querySelector(".markdown-body") || document.body;

    const unwrapMarksIn = (root) => {
        if (!root) return;
        const marks = [...root.querySelectorAll("mark.md-find-hit")];
        const parents = new Set();
        for (const mark of marks) {
            const parent = mark.parentNode;
            if (!parent) continue;
            parents.add(parent);
            parent.replaceChild(
                document.createTextNode(mark.textContent || ""),
                mark
            );
        }
        for (const parent of parents) {
            if (typeof parent.normalize === "function") {
                parent.normalize();
            }
        }
    };

    const clearFindHighlights = () => {
        unwrapMarksIn(getSearchRoot());
        for (const el of document.querySelectorAll(".has-find-hit")) {
            el.classList.remove("has-find-hit");
        }
        for (const det of autoOpenedDetails) {
            if (det.isConnected) det.open = false;
        }
        autoOpenedDetails.clear();
        findMatches = [];
        findIndex = -1;
    };

    const isHiddenByDoneFilter = (node) => {
        const hideDone = document.getElementById("hide-done");
        if (!hideDone || !hideDone.checked) return false;
        const el = node.nodeType === 1 ? node : node.parentElement;
        if (!el || !el.closest) return false;
        if (el.closest(".sec--archive")) return true;
        let li = el.closest("li");
        while (li) {
            const doneMark = li.querySelector(
                ':scope > input[type="checkbox"]:checked, :scope > p > input[type="checkbox"]:checked, :scope > s, :scope > del, :scope > p > s, :scope > p > del'
            );
            if (
                doneMark &&
                !li.querySelector(
                    'input[type="checkbox"]:not(.fold-tgl):not(:checked)'
                )
            ) {
                return true;
            }
            li = li.parentElement ? li.parentElement.closest("li") : null;
        }
        return false;
    };

    const updateFindCount = () => {
        if (!findQuery) {
            findCount.textContent = "";
            findCount.classList.remove("is-empty");
            findPrevBtn.disabled = true;
            findNextBtn.disabled = true;
            return;
        }
        const total = findMatches.length;
        if (total === 0) {
            findCount.textContent = "0/0";
            findCount.classList.add("is-empty");
            findPrevBtn.disabled = true;
            findNextBtn.disabled = true;
            return;
        }
        findCount.textContent = findIndex + 1 + "/" + total;
        findCount.classList.remove("is-empty");
        findPrevBtn.disabled = false;
        findNextBtn.disabled = false;
    };

    const revealMatch = (mark, scroll) => {
        let det = mark.closest ? mark.closest("details") : null;
        while (det) {
            if (!det.open) {
                det.open = true;
                autoOpenedDetails.add(det);
            }
            det = det.parentElement ? det.parentElement.closest("details") : null;
        }
        if (scroll && typeof mark.scrollIntoView === "function") {
            mark.scrollIntoView({ block: "center", inline: "nearest" });
        }
    };

    const setActiveMatch = (index, scroll = true) => {
        if (findMatches.length === 0) {
            findIndex = -1;
            updateFindCount();
            return;
        }
        const prev = findMatches[findIndex];
        if (prev) prev.classList.remove("is-current");
        const total = findMatches.length;
        findIndex = ((index % total) + total) % total;
        const current = findMatches[findIndex];
        current.classList.add("is-current");
        revealMatch(current, scroll);
        updateFindCount();
    };

    const runFind = (query, options = {}) => {
        const scroll = options.scroll !== false;
        findQuery = query;
        clearFindHighlights();
        const root = getSearchRoot();
        if (!root || !query) {
            updateFindCount();
            return;
        }
        const needle = query.toLowerCase();
        const textNodes = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
            acceptNode(node) {
                if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
                const parent = node.parentElement;
                if (
                    !parent ||
                    (parent.closest && parent.closest(FIND_EXCLUDE_SELECTOR))
                ) {
                    return NodeFilter.FILTER_REJECT;
                }
                if (node.nodeValue.toLowerCase().indexOf(needle) === -1) {
                    return NodeFilter.FILTER_REJECT;
                }
                if (isHiddenByDoneFilter(node)) {
                    return NodeFilter.FILTER_REJECT;
                }
                return NodeFilter.FILTER_ACCEPT;
            },
        });
        while (walker.nextNode()) {
            textNodes.push(walker.currentNode);
        }
        for (const textNode of textNodes) {
            const text = textNode.nodeValue || "";
            const lower = text.toLowerCase();
            let pos = 0;
            let hit = lower.indexOf(needle, pos);
            if (hit === -1 || !textNode.parentNode) continue;
            const frag = document.createDocumentFragment();
            while (hit !== -1) {
                if (hit > pos) {
                    frag.appendChild(document.createTextNode(text.slice(pos, hit)));
                }
                const mark = document.createElement("mark");
                mark.className = "md-find-hit";
                mark.textContent = text.slice(hit, hit + needle.length);
                frag.appendChild(mark);
                findMatches.push(mark);
                pos = hit + needle.length;
                hit = lower.indexOf(needle, pos);
            }
            if (pos < text.length) {
                frag.appendChild(document.createTextNode(text.slice(pos)));
            }
            textNode.parentNode.replaceChild(frag, textNode);
        }
        for (const mark of findMatches) {
            let sec = mark.closest ? mark.closest(".sec") : null;
            while (sec) {
                sec.classList.add("has-find-hit");
                sec = sec.parentElement ? sec.parentElement.closest(".sec") : null;
            }
            let li = mark.closest ? mark.closest("li") : null;
            while (li) {
                li.classList.add("has-find-hit");
                li = li.parentElement ? li.parentElement.closest("li") : null;
            }
        }
        if (findMatches.length > 0) {
            const targetIndex =
                typeof options.index === "number"
                    ? Math.min(options.index, findMatches.length - 1)
                    : 0;
            setActiveMatch(targetIndex, scroll);
        } else {
            updateFindCount();
        }
    };

    const getSelectedSearchSeed = () => {
        if (typeof window.getSelection !== "function") return "";
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed) return "";
        const anchor = sel.anchorNode;
        const anchorEl =
            anchor && anchor.nodeType === 1
                ? anchor
                : anchor && anchor.parentElement;
        if (anchorEl && anchorEl.closest && anchorEl.closest(".md-find-bar")) {
            return "";
        }
        const text = String(sel.toString() || "").trim();
        if (!text || text.includes("\n") || text.length > 120) return "";
        return text;
    };

    const openFind = () => {
        ensureFindBarMounted();
        const seed = getSelectedSearchSeed();
        if (seed) {
            findQuery = seed;
        }
        findOpen = true;
        findBar.hidden = false;
        findInput.value = findQuery;
        if (findQuery && (seed || findMatches.length === 0)) {
            runFind(findQuery, { scroll: true });
        } else {
            updateFindCount();
        }
        findInput.focus({ preventScroll: true });
        findInput.select();
    };

    const closeFind = () => {
        if (!findOpen) return;
        findOpen = false;
        findBar.hidden = true;
        clearFindHighlights();
        updateFindCount();
        if (document.body && typeof document.body.focus === "function") {
            document.body.focus({ preventScroll: true });
        }
    };

    findInput.addEventListener("input", () => {
        runFind(findInput.value, { scroll: true });
    });

    findInput.addEventListener("keydown", (event) => {
        if (event.isComposing || event.keyCode === 229) return;
        if (isFindShortcut(event)) {
            event.preventDefault();
            event.stopPropagation();
            findInput.select();
            return;
        }
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            closeFind();
            return;
        }
        if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            if (findMatches.length > 0) {
                setActiveMatch(findIndex + (event.shiftKey ? -1 : 1), true);
            }
            return;
        }
        // Let unhandled keys (including Cmd/Ctrl+A/C/V/X/Z) bubble to window
        // so VS Code's webview host can dispatch native edit shortcuts.
    });

    findPrevBtn.addEventListener("click", () => {
        if (findMatches.length > 0) setActiveMatch(findIndex - 1, true);
    });
    findNextBtn.addEventListener("click", () => {
        if (findMatches.length > 0) setActiveMatch(findIndex + 1, true);
    });
    findCloseBtn.addEventListener("click", () => closeFind());

    document.addEventListener("keydown", (event) => {
        if (event.isComposing || event.keyCode === 229) return;
        if (
            event.target &&
            event.target.closest &&
            event.target.closest(".md-find-bar")
        ) {
            return;
        }
        if (isFindShortcut(event)) {
            event.preventDefault();
            event.stopPropagation();
            openFind();
            return;
        }
        if (
            event.key === "/" &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.altKey &&
            !isEditableTarget(event.target)
        ) {
            event.preventDefault();
            event.stopPropagation();
            openFind();
            return;
        }
        if (event.key === "Escape" && findOpen) {
            event.preventDefault();
            event.stopPropagation();
            closeFind();
        }
    });

    window.addEventListener("vscode.markdown.updateContent", () => {
        ensureFindBarMounted();
        if (!findOpen || !findQuery) return;
        runFind(findQuery, { scroll: false, index: Math.max(0, findIndex) });
    });
})();
