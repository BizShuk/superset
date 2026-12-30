// Pulls rendered records from the extension host page by page.
(function () {
    const PAGE_LINES = 200;
    const vscode = acquireVsCodeApi();
    const records = document.getElementById("records");
    const more = document.getElementById("more");
    const saved = vscode.getState() || {};
    /** Source lines loaded so far. */
    let loaded = 0;
    let scrollY = saved.scrollY || 0;
    let restoring = true;
    /** Whether records and nested values are folded unless toggled one by one. */
    let foldAll = saved.foldAll || false;
    /**
     * Items whose state differs from `foldAll`: `<line>` for a whole record,
     * `<line>:<node>` for a nested object or array.
     */
    const toggled = new Set(saved.toggled || []);

    function load(start, end) {
        vscode.postMessage({ type: "load", start, end });
    }

    function saveState() {
        vscode.setState({ loaded, scrollY, foldAll, toggled: [...toggled] });
    }

    function isFolded(key) {
        return toggled.has(key) !== foldAll;
    }

    function rememberFold(key, folded) {
        if (folded === foldAll) {
            toggled.delete(key);
        } else {
            toggled.add(key);
        }
        saveState();
    }

    function nodeKey(node) {
        return `${node.closest(".record").dataset.line}:${node.dataset.node}`;
    }

    function setNodeCollapsed(node, isCollapsed) {
        node.classList.toggle("collapsed", isCollapsed);
        node.querySelector(".fold").setAttribute("aria-expanded", String(!isCollapsed));
    }

    function applyFolds(root) {
        for (const record of root.querySelectorAll(".record")) {
            record.open = !isFolded(record.dataset.line);
        }
        for (const node of root.querySelectorAll(".node")) {
            setNodeCollapsed(node, isFolded(nodeKey(node)));
        }
    }

    const observer = new IntersectionObserver(
        (entries) => {
            if (entries.some((entry) => entry.isIntersecting)) {
                observer.unobserve(more);
                load(loaded, loaded + PAGE_LINES);
            }
        },
        { rootMargin: "1000px" }
    );

    window.addEventListener("message", ({ data }) => {
        if (data.type === "changed") {
            load(0, Math.max(loaded, PAGE_LINES));
            return;
        }
        if (data.type === "setFoldAll") {
            foldAll = data.value;
            toggled.clear();
            applyFolds(records);
            saveState();
            vscode.postMessage({ type: "foldAll", value: foldAll });
            return;
        }
        if (data.type !== "records") {
            return;
        }
        // A reload that crossed this page on the way makes it stale.
        if (data.start !== 0 && data.start !== loaded) {
            return;
        }
        const page = document.createElement("template");
        page.innerHTML = data.html;
        applyFolds(page.content);
        if (data.start === 0) {
            records.replaceChildren(page.content);
            window.scrollTo(0, scrollY);
        } else {
            records.append(page.content);
        }
        restoring = false;
        loaded = data.end;
        saveState();

        observer.unobserve(more);
        if (loaded < data.lineCount) {
            more.textContent = `Loading… (${data.lineCount} lines)`;
            observer.observe(more);
        } else {
            more.textContent = records.childElementCount ? "" : "No records";
        }
    });

    // `toggle` does not bubble, so listen in the capture phase.
    records.addEventListener(
        "toggle",
        ({ target }) => {
            rememberFold(target.dataset.line, !target.open);
        },
        true
    );

    records.addEventListener("click", ({ target }) => {
        if (!target.matches(".fold, .ellipsis")) {
            return;
        }
        const node = target.parentElement;
        const isCollapsed = !node.classList.contains("collapsed");
        setNodeCollapsed(node, isCollapsed);
        rememberFold(nodeKey(node), isCollapsed);
    });

    window.addEventListener("scroll", () => {
        if (!restoring) {
            scrollY = window.scrollY;
            saveState();
        }
    });

    vscode.postMessage({ type: "foldAll", value: foldAll });
    load(0, saved.loaded || PAGE_LINES);
})();
