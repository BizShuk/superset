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
    /** `<line>` for a whole record, `<line>:<node>` for a nested object or array. */
    const collapsed = new Set(saved.collapsed || []);

    function load(start, end) {
        vscode.postMessage({ type: "load", start, end });
    }

    function saveState() {
        vscode.setState({ loaded, scrollY, collapsed: [...collapsed] });
    }

    function nodeKey(node) {
        return `${node.closest(".record").dataset.line}:${node.dataset.node}`;
    }

    function setNodeCollapsed(node, isCollapsed) {
        node.classList.toggle("collapsed", isCollapsed);
        node.querySelector(".fold").setAttribute("aria-expanded", String(!isCollapsed));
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
        if (data.type !== "records") {
            return;
        }
        // A reload that crossed this page on the way makes it stale.
        if (data.start !== 0 && data.start !== loaded) {
            return;
        }
        const page = document.createElement("template");
        page.innerHTML = data.html;
        for (const record of page.content.querySelectorAll("details")) {
            record.open = !collapsed.has(record.dataset.line);
        }
        for (const node of page.content.querySelectorAll(".node")) {
            if (collapsed.has(nodeKey(node))) {
                setNodeCollapsed(node, true);
            }
        }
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
            if (target.open) {
                collapsed.delete(target.dataset.line);
            } else {
                collapsed.add(target.dataset.line);
            }
            saveState();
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
        if (isCollapsed) {
            collapsed.add(nodeKey(node));
        } else {
            collapsed.delete(nodeKey(node));
        }
        saveState();
    });

    window.addEventListener("scroll", () => {
        if (!restoring) {
            scrollY = window.scrollY;
            saveState();
        }
    });

    load(0, saved.loaded || PAGE_LINES);
})();
