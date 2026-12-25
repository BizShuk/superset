// Pure HTML builder for the `TODO Preview` Webview View — no `vscode` import.

export interface TodoPanelHtmlOptions {
    /** HTML rendered by VS Code's Markdown engine (or an empty-state message). */
    readonly body: string;
    readonly cspSource: string;
    readonly nonce: string;
    readonly styleUris: readonly string[];
    /** Identifies the shown file so fold/scroll state never leaks across files. */
    readonly file: string;
    /** Filter state, owned by the host because its buttons are in the View Title. */
    readonly filters: TodoPanelFilters;
    /** Return keyboard focus to the webview body on load (e.g. after Quick Pick). */
    readonly refocus?: boolean;
}

export interface TodoPanelFilters {
    readonly hideDone: boolean;
    readonly foldAll: boolean;
    readonly themeAlt: boolean;
    readonly wrap: boolean;
}

// Every refresh replaces the whole document, so section fold / scroll state is
// kept in the webview state; filter state always comes from the host. Links with a web scheme stay with VS Code; the
// rest are file links the host has to resolve against the README.todo folder.
const NAV_SELECTOR = ".todo-preview .sec-head, .todo-preview li, .todo-preview details:not(.plan-brief) > summary";
const TASK_CHECKBOX_SELECTOR = 'input[type="checkbox"]:not(.fold-tgl):not(.sec-tgl):not(.fbox)';
const PANEL_SCRIPT = `
const api = acquireVsCodeApi();
const file = document.body.dataset.file;
const boxes = [...document.querySelectorAll(".sec-tgl, .fold-tgl")];
const applyFilters = ({ hideDone, foldAll, themeAlt, wrap }) => {
    const hide = document.getElementById("hide-done");
    const fold = document.getElementById("fold-all");
    const theme = document.getElementById("theme-alt");
    if (hide) hide.checked = hideDone;
    if (fold) fold.checked = foldAll;
    if (theme) theme.checked = themeAlt;
    document.body.classList.toggle("no-wrap", !wrap);
};
const firstH1Head = () =>
    document.querySelector(".todo-preview .sec-head:has(> h1)") ||
    document.querySelector(".todo-preview .sec-head");
const focusFirstH1 = () => {
    const h1 = firstH1Head();
    if (h1) setCursor(h1, true);
    document.body.focus({ preventScroll: true });
};
applyFilters(JSON.parse(document.body.dataset.filters));
window.addEventListener("message", (event) => {
    if (event.data.type === "filters") applyFilters(event.data.filters);
    if (event.data.type === "focusFirstH1") focusFirstH1();
    if (event.data.type === "restoreFocus") document.body.focus({ preventScroll: true });
});
const navItems = () =>
    [...document.querySelectorAll("${NAV_SELECTOR}")].filter(
        (el) => el.offsetParent !== null
    );
let activeEl = null;
const saved = api.getState();
if (saved && saved.file === file) {
    for (const box of boxes) {
        if (box.id && box.id in saved.boxes) box.checked = saved.boxes[box.id];
    }
    window.scrollTo(0, saved.scroll);
}
const save = () => {
    const list = navItems();
    const cursor = activeEl ? list.indexOf(activeEl) : -1;
    api.setState({
        file,
        scroll: window.scrollY,
        cursor,
        boxes: Object.fromEntries(boxes.filter((b) => b.id).map((box) => [box.id, box.checked])),
    });
};
const setCursor = (el, scroll = true) => {
    if (activeEl && activeEl !== el) activeEl.classList.remove("kb-focus");
    activeEl = el || null;
    if (activeEl) {
        activeEl.classList.add("kb-focus");
        if (scroll) activeEl.scrollIntoView({ block: "nearest" });
    }
    save();
};
const initialList = navItems();
if (saved && saved.file === file && typeof saved.cursor === "number" && saved.cursor >= 0 && initialList.length > 0) {
    const restored = initialList[Math.min(saved.cursor, initialList.length - 1)];
    if (restored) setCursor(restored, false);
} else {
    const h1 = firstH1Head();
    if (h1) setCursor(h1, false);
}
if (document.body.dataset.refocus === "true") {
    document.body.focus({ preventScroll: true });
}
const sectionToggleOf = (head) => {
    const id = head.getAttribute("for");
    return id ? document.getElementById(id) : null;
};
const listFoldToggleOf = (el) =>
    el.tagName === "LI" ? el.querySelector(":scope > .fold-ctl > .fold-tgl") : null;
const ownDetailsOf = (el) =>
    el.tagName === "LI"
        ? el.querySelector(":scope > details, :scope > p > details")
        : null;
const parentNavOf = (el) => {
    if (el.tagName === "SUMMARY") {
        const parentLi = el.parentElement && el.parentElement.parentElement && el.parentElement.parentElement.closest("li");
        if (parentLi) return parentLi;
    }
    if (el.tagName === "LI") {
        const parentLi = el.parentElement && el.parentElement.closest("li");
        if (parentLi) return parentLi;
    }
    const owner = el.closest(".sec");
    if (!owner) return null;
    if (el.classList.contains("sec-head")) {
        const outer = owner.parentElement && owner.parentElement.closest(".sec");
        return outer ? outer.querySelector(":scope > .sec-head") : null;
    }
    return owner.querySelector(":scope > .sec-head");
};
const prevSameOrUpper = (el) => {
    if (el.classList.contains("sec-head")) {
        const sec = el.closest(".sec");
        let sib = sec && sec.previousElementSibling;
        while (sib) {
            if (sib.classList.contains("sec") && sib.offsetParent !== null) {
                const head = sib.querySelector(":scope > .sec-head");
                if (head && head.offsetParent !== null) return head;
            }
            sib = sib.previousElementSibling;
        }
        return parentNavOf(el);
    }
    if (el.tagName === "LI") {
        let sib = el.previousElementSibling;
        while (sib) {
            if (sib.tagName === "LI" && sib.offsetParent !== null) return sib;
            sib = sib.previousElementSibling;
        }
        return parentNavOf(el);
    }
    return parentNavOf(el);
};
const ownPriorityEl = (el) =>
    el.tagName === "LI"
        ? el.querySelector(":scope > .todo-prio, :scope > p > .todo-prio")
        : null;
const priorityTasks = () =>
    [...document.querySelectorAll(".todo-preview li")].filter(
        (li) => ownPriorityEl(li) !== null
    );
const ownCheckboxEl = (el) =>
    el.tagName === "LI"
        ? el.querySelector(':scope > ' + TASK_CHECKBOX_SELECTOR + ', :scope > p > ' + TASK_CHECKBOX_SELECTOR)
        : null;
const checkboxTasks = () =>
    [...document.querySelectorAll(".todo-preview li")].filter(
        (li) => ownCheckboxEl(li) !== null
    );
for (const cb of document.querySelectorAll(".todo-preview " + TASK_CHECKBOX_SELECTOR)) {
    cb.disabled = false;
}
const ownTypeEl = (el) =>
    el.tagName === "LI"
        ? el.querySelector(":scope > .todo-type, :scope > p > .todo-type")
        : null;
const typeTasks = () =>
    [...document.querySelectorAll(".todo-preview li")].filter(
        (li) => ownTypeEl(li) !== null
    );
document.addEventListener("keydown", (event) => {
    const key = event.key;
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Enter", " ", "j", "k", "h", "l", "p", "P", "s", "S", "d", "D", "t", "T"].includes(key)) {
        return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const list = navItems();
    if (list.length === 0) return;

    let idx = activeEl ? list.indexOf(activeEl) : -1;
    if (key === "ArrowDown" || key === "j") {
        event.preventDefault();
        setCursor(list[idx < 0 ? 0 : Math.min(list.length - 1, idx + 1)]);
        return;
    }
    if (key === "ArrowUp" || key === "k") {
        event.preventDefault();
        if (idx < 0) {
            setCursor(list[list.length - 1]);
            return;
        }
        const target = prevSameOrUpper(list[idx]);
        if (target) setCursor(target);
        return;
    }
    if (idx < 0) {
        event.preventDefault();
        setCursor(list[0]);
        return;
    }
    const cur = list[idx];
    if (key === "p" || key === "P") {
        const prioEl = ownPriorityEl(cur);
        if (prioEl) {
            event.preventDefault();
            const taskIndex = priorityTasks().indexOf(cur);
            if (taskIndex >= 0) {
                api.postMessage({
                    type: "cyclePriority",
                    taskIndex,
                    expectedPriority: (prioEl.textContent || "").trim(),
                });
            }
        }
        return;
    }
    if (key === "s" || key === "S") {
        const prioEl = ownPriorityEl(cur);
        if (prioEl) {
            event.preventDefault();
            const taskIndex = priorityTasks().indexOf(cur);
            if (taskIndex >= 0) {
                api.postMessage({
                    type: "moveTaskPrompt",
                    taskIndex,
                    expectedPriority: (prioEl.textContent || "").trim(),
                });
            }
        }
        return;
    }
    if (key === "d" || key === "D") {
        const checkbox = ownCheckboxEl(cur);
        if (checkbox) {
            event.preventDefault();
            const taskIndex = checkboxTasks().indexOf(cur);
            if (taskIndex >= 0) {
                api.postMessage({
                    type: "toggleTaskDone",
                    taskIndex,
                    expectedChecked: Boolean(checkbox.checked),
                });
            }
        }
        return;
    }
    if (key === "t" || key === "T") {
        const typeEl = ownTypeEl(cur);
        if (typeEl) {
            event.preventDefault();
            const taskIndex = typeTasks().indexOf(cur);
            if (taskIndex >= 0) {
                api.postMessage({
                    type: "cycleTaskType",
                    taskIndex,
                    expectedType:
                        typeEl.getAttribute("aria-label") ||
                        typeEl.getAttribute("title") ||
                        "",
                });
            }
        }
        return;
    }
    if (key === "ArrowRight" || key === "l") {
        event.preventDefault();
        if (cur.classList.contains("sec-head")) {
            const tgl = sectionToggleOf(cur);
            if (tgl && tgl.checked) {
                tgl.checked = false;
                save();
                return;
            }
            const next = navItems()[navItems().indexOf(cur) + 1];
            if (next) setCursor(next);
            return;
        }
        const listTgl = listFoldToggleOf(cur);
        if (listTgl) {
            if (listTgl.checked) {
                listTgl.checked = false;
                save();
                return;
            }
            const firstChild = cur.querySelector(":scope > ul > li, :scope > ol > li");
            if (firstChild && firstChild.offsetParent !== null) {
                setCursor(firstChild);
            }
            return;
        }
        if (cur.tagName === "SUMMARY") {
            const det = cur.parentElement;
            if (det && !det.open) {
                det.open = true;
                save();
            }
            return;
        }
        const subDetails = ownDetailsOf(cur);
        if (subDetails && !subDetails.open) {
            subDetails.open = true;
            save();
        }
        return;
    }
    if (key === "ArrowLeft" || key === "h") {
        event.preventDefault();
        if (cur.classList.contains("sec-head")) {
            const tgl = sectionToggleOf(cur);
            if (tgl && !tgl.checked) {
                tgl.checked = true;
                save();
                return;
            }
        } else {
            const listTgl = listFoldToggleOf(cur);
            if (listTgl && !listTgl.checked) {
                listTgl.checked = true;
                save();
                return;
            }
            if (cur.tagName === "SUMMARY") {
                const det = cur.parentElement;
                if (det && det.open) {
                    det.open = false;
                    save();
                    return;
                }
            }
            const subDetails = ownDetailsOf(cur);
            if (subDetails && subDetails.open) {
                subDetails.open = false;
                save();
                return;
            }
        }
        const parent = parentNavOf(cur);
        if (parent) setCursor(parent);
        return;
    }
    if (key === "Enter" || key === " ") {
        event.preventDefault();
        if (cur.classList.contains("sec-head")) {
            const tgl = sectionToggleOf(cur);
            if (tgl) {
                tgl.checked = !tgl.checked;
                save();
            }
            return;
        }
        if (cur.tagName === "SUMMARY") {
            const det = cur.parentElement;
            if (det) {
                det.open = !det.open;
                save();
            }
            return;
        }
        if (key === " ") {
            const listTgl = listFoldToggleOf(cur);
            if (listTgl) {
                listTgl.checked = !listTgl.checked;
                save();
                return;
            }
            const subDetails = ownDetailsOf(cur);
            if (subDetails) {
                subDetails.open = !subDetails.open;
                save();
                return;
            }
        }
        const link = cur.querySelector("a[href]");
        if (link) link.click();
    }
});
document.addEventListener("change", save);
window.addEventListener("scroll", save);
document.addEventListener("click", (event) => {
    const target = event.target.closest("${NAV_SELECTOR}");
    if (target) {
        setCursor(target, false);
    } else {
        focusFirstH1();
    }
    const checkbox = event.target.closest(".todo-preview " + TASK_CHECKBOX_SELECTOR);
    if (checkbox) {
        const li = checkbox.closest("li");
        if (li && ownCheckboxEl(li) === checkbox) {
            const taskIndex = checkboxTasks().indexOf(li);
            if (taskIndex >= 0) {
                event.preventDefault();
                api.postMessage({
                    type: "toggleTaskDone",
                    taskIndex,
                    expectedChecked: Boolean(checkbox.defaultChecked),
                });
                return;
            }
        }
    }
    const link = event.target.closest("a[href]");
    const href = link && link.getAttribute("href");
    if (!href || /^(#|https?:|mailto:)/i.test(href)) return;
    event.preventDefault();
    api.postMessage({ type: "openLink", href });
});
`;

function escapeAttribute(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

/** Rewrite relative `<img src="...">` paths so sibling images render inside the webview. */
export function rewriteImageSrcs(
    html: string,
    resolveSrc: (src: string) => string
): string {
    return html.replace(
        /(<img\b[^>]*?\bsrc=["'])([^"']+)(["'])/gi,
        (full, prefix: string, src: string, suffix: string) => {
            if (/^(?:https?:|data:|vscode-webview-resource:|vscode-resource:|#|\/)/i.test(src)) {
                return full;
            }
            return `${prefix}${escapeAttribute(resolveSrc(src))}${suffix}`;
        }
    );
}

export function buildTodoPanelHtml(options: TodoPanelHtmlOptions): string {
    const { body, cspSource, nonce, styleUris, file, filters, refocus } = options;
    const styles = styleUris
        .map((uri) => `<link rel="stylesheet" href="${escapeAttribute(uri)}">`)
        .join("\n");
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${cspSource} https: data:; style-src ${cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
${styles}
</head>
<body class="todo-panel" tabindex="-1" data-file="${escapeAttribute(file)}" data-filters="${escapeAttribute(JSON.stringify(filters))}"${refocus ? ' data-refocus="true"' : ""}>
${body}
<script nonce="${nonce}">${PANEL_SCRIPT}</script>
</body>
</html>`;
}
