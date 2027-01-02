// Pure HTML builder for the `TODO Preview` Webview View — no `vscode` import.

import { PLAN_PATH_RE } from "./planBrief";

export interface TodoPanelHtmlOptions {
    /** HTML rendered by VS Code's Markdown engine (or an empty-state message). */
    readonly body: string;
    readonly cspSource: string;
    readonly nonce: string;
    readonly styleUris: readonly string[];
    readonly scriptUris?: readonly string[];
    /** Identifies the shown file so fold/scroll state never leaks across files. */
    readonly file: string;
    /** Optional relative/human-readable path shown in a dim header inside the panel. */
    readonly displayPath?: string;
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
const PANEL_SCRIPT = `
const TASK_CHECKBOX_SELECTOR = 'input[type="checkbox"]:not(.fold-tgl):not(.sec-tgl):not(.fbox):not(.md-nav-tgl)';
const api = acquireVsCodeApi();
const file = document.body.dataset.file;
const boxes = [...document.querySelectorAll(".sec-tgl, .fold-tgl")];
let refreshActiveFind = () => {};
const applyFilters = ({ hideDone, foldAll, themeAlt, wrap }) => {
    const hide = document.getElementById("hide-done");
    const fold = document.getElementById("fold-all");
    const theme = document.getElementById("theme-alt");
    if (hide) hide.checked = hideDone;
    if (fold) fold.checked = foldAll;
    if (theme) theme.checked = themeAlt;
    document.body.classList.toggle("no-wrap", !wrap);
    refreshActiveFind();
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
    if (event.data.type === "openFind") openFind();
    if (event.data.type === "restoreFocus") document.body.focus({ preventScroll: true });
    if (event.data.type === "copyTaskResult" && event.data.ok) {
        markButtonCopied(copyButtonsByIndex.get(event.data.taskIndex), "Copy task");
    }
    if (event.data.type === "copyPlanPathResult" && event.data.ok) {
        markButtonCopied(planCopyButtonsByIndex.get(event.data.planIndex), "Copy plan path");
    }
    if (event.data.type === "copySectionResult" && event.data.ok) {
        markButtonCopied(secCopyButtonsByIndex.get(event.data.sectionIndex), "Copy section");
    }
    if (event.data.type === "copyImageResult" && event.data.ok) {
        markButtonCopied(imageCopyButtonsByIndex.get(event.data.imgIndex), "Copy image");
    }
    if (event.data.type === "copyCodeResult" && event.data.ok) {
        markButtonCopied(codeCopyButtonsByIndex.get(event.data.codeIndex), "Copy code");
    }
    if (event.data.type === "startEditTask") {
        requestEditTask(event.data.taskIndex, event.data.expectedChecked);
    }
    if (event.data.type === "taskEditData") {
        handleTaskEditData(event.data);
    }
    if (event.data.type === "editTaskFailed") {
        handleEditTaskFailed(event.data.taskIndex);
    }
});
const navItems = () =>
    [...document.querySelectorAll("${NAV_SELECTOR}")].filter(
        (el) => el.offsetParent !== null
    );
let activeEl = null;
let findOpen = false;
let findQuery = "";
let findMatches = [];
let findIndex = -1;
let textScale = 1;
const autoOpenedDetails = new Set();
const saved = api.getState();
if (saved && saved.file === file) {
    for (const box of boxes) {
        if (box.id && box.id in saved.boxes) box.checked = saved.boxes[box.id];
    }
    if (saved.findOpen && typeof saved.findQuery === "string") {
        findOpen = true;
        findQuery = saved.findQuery;
    }
    if (typeof saved.textScale === "number" && Number.isFinite(saved.textScale)) {
        textScale = saved.textScale;
        window.__supersetMdTextScale = textScale;
        document.documentElement.style.setProperty("--md-text-scale", String(textScale));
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
        findOpen,
        findQuery,
        textScale,
        boxes: Object.fromEntries(boxes.filter((b) => b.id).map((box) => [box.id, box.checked])),
    });
};
window.addEventListener("superset.mdTextScaleChange", (event) => {
    const next = event && event.detail && event.detail.scale;
    if (typeof next === "number" && Number.isFinite(next)) {
        textScale = next;
        save();
    }
});
const scrollFocusedToCenter = (el) => {
    if (!el) return;
    if (
        typeof el.getBoundingClientRect !== "function" ||
        typeof window.innerHeight !== "number"
    ) {
        if (typeof el.scrollIntoView === "function") {
            el.scrollIntoView({ block: "center", inline: "nearest" });
        }
        return;
    }
    const ownP =
        el.tagName === "LI" && typeof el.querySelector === "function"
            ? el.querySelector(":scope > p:first-child")
            : null;
    const ownCb =
        el.tagName === "LI" && !ownP && typeof el.querySelector === "function"
            ? el.querySelector(":scope > " + TASK_CHECKBOX_SELECTOR)
            : null;
    const anchor = ownP || ownCb || el;
    const rect = anchor.getBoundingClientRect();
    let anchorHeight = rect.height;
    if (
        anchor === el &&
        el.tagName === "LI" &&
        typeof el.querySelector === "function" &&
        el.querySelector(":scope > ul, :scope > ol, :scope > details")
    ) {
        const computed =
            typeof window.getComputedStyle === "function"
                ? parseFloat(window.getComputedStyle(el).lineHeight)
                : NaN;
        const lineHeight = Number.isFinite(computed) && computed > 0 ? computed : 28;
        anchorHeight = Math.min(rect.height, lineHeight);
    }
    const targetTop =
        window.scrollY + rect.top + anchorHeight / 2 - window.innerHeight / 2;
    const docEl = document.documentElement;
    const maxScroll =
        docEl && typeof docEl.scrollHeight === "number"
            ? Math.max(0, docEl.scrollHeight - window.innerHeight)
            : Math.max(0, targetTop);
    const clampedTop = Math.max(0, Math.min(maxScroll, targetTop));
    window.scrollTo(window.scrollX || 0, clampedTop);
};
const setCursor = (el, scroll = true) => {
    if (activeEl && activeEl !== el) activeEl.classList.remove("kb-focus");
    activeEl = el || null;
    if (activeEl) {
        activeEl.classList.add("kb-focus");
        if (scroll) scrollFocusedToCenter(activeEl);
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
const PLAN_PATH_RE = ${PLAN_PATH_RE.toString()};
const isLocalPlanHref = (href) => {
    if (!href || /^(?:https?:|mailto:|#)/i.test(href)) return false;
    const clean = href.replace(/#.*$/, "").replace(/\\?.*$/, "");
    let decoded = clean;
    try {
        decoded = decodeURIComponent(clean);
    } catch {
        // keep raw
    }
    return PLAN_PATH_RE.test(decoded);
};
const ownPlanLinkEl = (el) => {
    if (el.tagName !== "LI" || ownCheckboxEl(el) !== null) return null;
    const links = el.querySelectorAll(":scope > a[href], :scope > p > a[href]");
    for (const link of links) {
        const href = link.getAttribute("href") || "";
        if (isLocalPlanHref(href)) return link;
    }
    return null;
};
for (const cb of document.querySelectorAll(".todo-preview " + TASK_CHECKBOX_SELECTOR)) {
    cb.disabled = false;
}
const copyButtonsByIndex = new Map();
const planCopyButtonsByIndex = new Map();
const secCopyButtonsByIndex = new Map();
const secIndexByHead = new Map();
const imageCopyButtonsByIndex = new Map();
const codeCopyButtonsByIndex = new Map();
const codeTextByIndex = new Map();
const planItemByLi = new Map();
const copyResetTimers = new WeakMap();
const pressTimers = new WeakMap();
const markButtonCopied = (btn, defaultLabel) => {
    if (!btn) return;
    btn.classList.add("is-copied");
    btn.setAttribute("aria-label", "Copied");
    btn.setAttribute("title", "Copied");
    const prev = copyResetTimers.get(btn);
    if (prev) clearTimeout(prev);
    copyResetTimers.set(
        btn,
        setTimeout(() => {
            btn.classList.remove("is-copied");
            btn.setAttribute("aria-label", defaultLabel);
            btn.setAttribute("title", defaultLabel);
        }, 1200)
    );
};
const pulseButtonPress = (btn) => {
    if (!btn) return;
    btn.classList.remove("is-pressed");
    void btn.offsetWidth;
    btn.classList.add("is-pressed");
    const prevPress = pressTimers.get(btn);
    if (prevPress) clearTimeout(prevPress);
    pressTimers.set(
        btn,
        setTimeout(() => btn.classList.remove("is-pressed"), 110)
    );
};
const createCopyButton = (className, label) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = className;
    btn.tabIndex = -1;
    btn.setAttribute("aria-label", label);
    btn.setAttribute("title", label);
    const icon = document.createElement("span");
    icon.className = "task-copy-icon";
    icon.setAttribute("aria-hidden", "true");
    btn.appendChild(icon);
    return btn;
};
for (const li of document.querySelectorAll(".todo-preview li")) {
    if (ownCheckboxEl(li) === null) {
        li.dataset.vscodeContext = JSON.stringify({
            webviewSection: "todoPlainItem",
        });
    }
}
for (const brief of document.querySelectorAll(".todo-preview .plan-brief")) {
    brief.dataset.vscodeContext = JSON.stringify({
        webviewSection: "todoPlanBrief",
    });
}
checkboxTasks().forEach((li, index) => {
    const cb = ownCheckboxEl(li);
    if (!cb) return;
    li.dataset.vscodeContext = JSON.stringify({
        webviewSection: "todoCheckboxTask",
        taskIndex: index,
        expectedChecked: Boolean(cb.defaultChecked),
    });
    const btn = createCopyButton("task-copy-btn", "Copy task");
    btn.dataset.taskIndex = String(index);
    li.classList.add("has-task-copy");
    const host = cb.parentElement && cb.parentElement.tagName === "P" ? cb.parentElement : li;
    host.appendChild(btn);
    copyButtonsByIndex.set(index, btn);
});
let planIndex = 0;
for (const li of document.querySelectorAll(".todo-preview li")) {
    const link = ownPlanLinkEl(li);
    if (!link) continue;
    const href = link.getAttribute("href") || "";
    const index = planIndex++;
    const btn = createCopyButton("plan-copy-btn", "Copy plan path");
    btn.dataset.planIndex = String(index);
    btn.dataset.planHref = href;
    li.classList.add("has-plan-copy");
    const host = link.parentElement && link.parentElement.tagName === "P" ? link.parentElement : li;
    host.appendChild(btn);
    planCopyButtonsByIndex.set(index, btn);
    planItemByLi.set(li, { index, href });
}
[...document.querySelectorAll(".todo-preview .sec:not(.sec--frontmatter) > .sec-head")].forEach((head, index) => {
    const btn = createCopyButton("sec-copy-btn", "Copy section");
    btn.dataset.sectionIndex = String(index);
    const heading = head.querySelector(":scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6");
    if (heading && heading.tagName !== "H1") {
        heading.classList.add("has-sec-copy");
        heading.appendChild(btn);
    } else {
        head.classList.add("has-sec-copy");
        head.appendChild(btn);
    }
    secCopyButtonsByIndex.set(index, btn);
    secIndexByHead.set(head, index);
});
let codeIndex = 0;
for (const pre of [...document.querySelectorAll(".todo-preview pre:not(.tree-block):not(.mermaid)")]) {
    if (!pre.parentNode) continue;
    const codeEl = pre.querySelector("code");
    const rawText = (codeEl ? codeEl.textContent : pre.textContent) || "";
    const text = rawText.replace(/\\r?\\n$/, "");
    const lang = pre.getAttribute("data-lang") || "";
    const index = codeIndex++;
    const wrap = document.createElement("div");
    wrap.className = "code-copy-wrap";
    pre.parentNode.insertBefore(wrap, pre);
    wrap.appendChild(pre);
    const header = document.createElement("div");
    header.className = lang ? "code-copy-head" : "code-copy-head no-lang";
    if (lang) {
        const langEl = document.createElement("span");
        langEl.className = "code-copy-lang";
        langEl.textContent = lang;
        header.appendChild(langEl);
    }
    const btn = createCopyButton("code-copy-btn", "Copy code");
    btn.dataset.codeIndex = String(index);
    header.appendChild(btn);
    wrap.appendChild(header);
    codeCopyButtonsByIndex.set(index, btn);
    codeTextByIndex.set(index, text);
}
let imgIndex = 0;
for (const img of [...document.querySelectorAll(".todo-preview img")]) {
    const rawSrc = img.getAttribute("data-img-src") || img.getAttribute("src") || "";
    if (!rawSrc || !img.parentNode) continue;
    const index = imgIndex++;
    const wrap = document.createElement("span");
    wrap.className = "img-copy-wrap";
    img.parentNode.insertBefore(wrap, img);
    wrap.appendChild(img);
    const btn = createCopyButton("img-copy-btn", "Copy image");
    btn.dataset.imgIndex = String(index);
    btn.dataset.imgSrc = rawSrc;
    wrap.appendChild(btn);
    imageCopyButtonsByIndex.set(index, btn);
}
const triggerCopyTask = (taskIndex) => {
    pulseButtonPress(copyButtonsByIndex.get(taskIndex));
    api.postMessage({ type: "copyTask", taskIndex });
};
const triggerCopyPlan = (index) => {
    const btn = planCopyButtonsByIndex.get(index);
    if (!btn) return;
    pulseButtonPress(btn);
    api.postMessage({
        type: "copyPlanPath",
        planIndex: index,
        href: btn.dataset.planHref || "",
    });
};
const triggerCopySection = (sectionIndex) => {
    pulseButtonPress(secCopyButtonsByIndex.get(sectionIndex));
    api.postMessage({ type: "copySection", sectionIndex });
};
const triggerCopyImage = (index) => {
    const btn = imageCopyButtonsByIndex.get(index);
    if (!btn) return;
    pulseButtonPress(btn);
    api.postMessage({
        type: "copyImage",
        imgIndex: index,
        src: btn.dataset.imgSrc || "",
    });
};
const COPY_SKIP_SELECTOR =
    ".fold-ctl, .task-copy-btn, .plan-copy-btn, .sec-copy-btn, .img-copy-btn, .code-copy-head, .code-copy-btn, .task-edit-orig, .todo-sec-dep, .todo-dep-out, .todo-dep";
const shouldSkipCopyNode = (node) =>
    Boolean(node && node.nodeType === 1 && node.matches && node.matches(COPY_SKIP_SELECTOR));
const inlineTextOf = (node) => {
    if (!node) return "";
    if (node.nodeType === 3) return node.nodeValue || "";
    if (node.nodeType !== 1 || shouldSkipCopyNode(node)) return "";
    if (node.tagName === "BR") return "\\n";
    if (node.tagName === "IMG") {
        const alt = node.getAttribute("alt") || "";
        const src = node.getAttribute("data-img-src") || node.getAttribute("src") || "";
        return src ? "![" + alt + "](" + src + ")" : alt;
    }
    let out = "";
    for (const child of node.childNodes || []) {
        out += inlineTextOf(child);
    }
    return out;
};
const serializeListForCopy = (listEl, depth) => {
    const ordered = listEl.tagName === "OL";
    const indent = "  ".repeat(depth);
    const lines = [];
    let num = 1;
    for (const child of listEl.children || []) {
        if (child.tagName !== "LI") continue;
        const marker = ordered ? num++ + ". " : "- ";
        const text = serializeLiForCopy(child, depth, marker, indent);
        if (text) lines.push(text);
    }
    return lines.join("\\n");
};
const serializeCodeBlockForCopy = (preEl, indent, langOverride) => {
    const lang = langOverride !== undefined ? langOverride : preEl.getAttribute("data-lang") || "";
    const codeEl = preEl.querySelector && preEl.querySelector("code");
    const raw = ((codeEl ? codeEl.textContent : preEl.textContent) || "").replace(/\\r?\\n$/, "");
    const fence = "\`\`\`" + lang;
    return [indent + fence, ...raw.split("\\n").map((l) => indent + l), indent + "\`\`\`"].join("\\n");
};
const serializeDetailsForCopy = (detEl, depth) => {
    const indent = "  ".repeat(depth);
    const lines = [];
    for (const child of detEl.children || []) {
        if (shouldSkipCopyNode(child)) continue;
        if (child.tagName === "SUMMARY") {
            const title = inlineTextOf(child).trim();
            if (title) lines.push(indent + title);
        } else {
            const block = serializeBlockForCopy(child, depth + 1);
            if (block) lines.push(block);
        }
    }
    return lines.join("\\n");
};
const serializeBlockForCopy = (el, depth) => {
    if (!el || el.nodeType !== 1 || shouldSkipCopyNode(el)) return "";
    const indent = "  ".repeat(depth);
    const tag = el.tagName;
    if (tag === "UL" || tag === "OL") return serializeListForCopy(el, depth);
    if (tag === "DETAILS") return serializeDetailsForCopy(el, depth);
    if (tag === "PRE") return serializeCodeBlockForCopy(el, indent);
    if (tag === "DIV" && el.classList && el.classList.contains("code-copy-wrap")) {
        const pre = el.querySelector("pre");
        return pre ? serializeCodeBlockForCopy(pre, indent) : "";
    }
    if (tag === "DIV" && el.classList && el.classList.contains("mermaid-block")) {
        const pre = el.querySelector("pre.mermaid");
        return pre ? serializeCodeBlockForCopy(pre, indent, "mermaid") : "";
    }
    if (tag === "BLOCKQUOTE") {
        const inner = [];
        for (const child of el.children || []) {
            const block = serializeBlockForCopy(child, 0);
            if (block) inner.push(block);
        }
        const raw = inner.length > 0 ? inner.join("\\n") : inlineTextOf(el).trim();
        return raw ? raw.split("\\n").map((l) => indent + "> " + l).join("\\n") : "";
    }
    if (tag === "TABLE") {
        return [...(el.querySelectorAll("tr") || [])]
            .map((tr) =>
                [...(tr.children || [])]
                    .map((cell) => inlineTextOf(cell).trim())
                    .join(" | ")
            )
            .filter(Boolean)
            .map((row) => indent + row)
            .join("\\n");
    }
    const text = inlineTextOf(el).trim();
    return text ? text.split("\\n").map((l) => indent + l).join("\\n") : "";
};
const serializeLiForCopy = (liEl, depth = 0, marker = "", indent = "") => {
    const headParts = [];
    const nestedBlocks = [];
    for (const child of liEl.childNodes || []) {
        if (child.nodeType === 3) {
            headParts.push(child.nodeValue || "");
            continue;
        }
        if (child.nodeType !== 1 || shouldSkipCopyNode(child)) continue;
        const tag = child.tagName;
        if (
            tag === "UL" ||
            tag === "OL" ||
            tag === "DETAILS" ||
            tag === "PRE" ||
            tag === "TABLE" ||
            tag === "BLOCKQUOTE" ||
            (tag === "DIV" && child.classList && (child.classList.contains("code-copy-wrap") || child.classList.contains("mermaid-block")))
        ) {
            const block = serializeBlockForCopy(child, depth + 1);
            if (block) nestedBlocks.push(block);
        } else if (tag === "P") {
            const pText = inlineTextOf(child).trim();
            if (pText) headParts.push((headParts.length > 0 ? "\\n" : "") + pText);
        } else {
            headParts.push(inlineTextOf(child));
        }
    }
    const head = headParts
        .join("")
        .split("\\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .join("\\n");
    const lines = [];
    if (head) lines.push(indent + marker + head);
    for (const block of nestedBlocks) lines.push(block);
    return lines.join("\\n");
};
const serializeFrontmatterForCopy = (headEl) => {
    const sec = headEl.closest && headEl.closest(".sec--frontmatter");
    if (!sec) return "";
    const rows = [...(sec.querySelectorAll(".frontmatter-table tr") || [])];
    return rows
        .map((tr) => {
            const th = tr.querySelector("th");
            const td = tr.querySelector("td");
            const key = th ? inlineTextOf(th).trim() : "";
            const val = td ? inlineTextOf(td).trim() : "";
            return key ? key + ": " + val : val;
        })
        .filter(Boolean)
        .join("\\n");
};
const triggerCopyElement = (cur) => {
    let text = "";
    if (cur.classList.contains("sec-head")) {
        text = serializeFrontmatterForCopy(cur);
    } else if (cur.tagName === "SUMMARY" && cur.parentElement) {
        text = serializeDetailsForCopy(cur.parentElement, 0);
    } else if (cur.tagName === "LI") {
        text = serializeLiForCopy(cur, 0);
    }
    if (text) {
        api.postMessage({ type: "copyText", text });
    }
};
const triggerCopyCode = (index) => {
    const btn = codeCopyButtonsByIndex.get(index);
    if (!btn) return;
    pulseButtonPress(btn);
    api.postMessage({
        type: "copyCode",
        codeIndex: index,
        text: codeTextByIndex.get(index) || "",
    });
};
const ownTypeEl = (el) =>
    el.tagName === "LI"
        ? el.querySelector(":scope > .todo-type, :scope > p > .todo-type")
        : null;
const typeTasks = () =>
    [...document.querySelectorAll(".todo-preview li")].filter(
        (li) => ownTypeEl(li) !== null
    );
const isMac = /mac/i.test(navigator.platform || navigator.userAgent || "");
const isFindShortcut = (event) =>
    !event.altKey &&
    !event.shiftKey &&
    (event.key === "f" || event.key === "F") &&
    (isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey);

const findBar = document.createElement("div");
findBar.className = "todo-find-bar";
findBar.hidden = true;
findBar.setAttribute("role", "search");
findBar.setAttribute("aria-label", "Find in Markdown Preview");

const findInput = document.createElement("input");
findInput.type = "text";
findInput.className = "todo-find-input";
findInput.placeholder = "Find";
findInput.setAttribute("aria-label", "Find in Markdown Preview");

const findCount = document.createElement("span");
findCount.className = "todo-find-count";
findCount.setAttribute("aria-live", "polite");

const createFindButton = (className, label, title, symbol) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "todo-find-btn " + className;
    btn.tabIndex = -1;
    btn.setAttribute("aria-label", label);
    btn.setAttribute("title", title);
    btn.textContent = symbol;
    return btn;
};

const findPrevBtn = createFindButton("todo-find-prev", "Previous match", "Previous match (Shift+Enter)", "↑");
const findNextBtn = createFindButton("todo-find-next", "Next match", "Next match (Enter)", "↓");
const findCloseBtn = createFindButton("todo-find-close", "Close find", "Close (Escape)", "×");

findBar.append(findInput, findCount, findPrevBtn, findNextBtn, findCloseBtn);
document.body.prepend(findBar);

const FIND_EXCLUDE_SELECTOR =
    "script, style, input, textarea, button, .todo-find-bar, .filter-bar, .fold-ctl, .task-copy-btn, .plan-copy-btn, .sec-copy-btn, .img-copy-btn, .code-copy-head, .code-copy-btn, .task-edit-orig, .todo-sec-dep, .mermaid-diagram, .mermaid-error, mark.todo-find-hit";

const unwrapMarksIn = (root) => {
    if (!root) return;
    const marks = [...root.querySelectorAll("mark.todo-find-hit")];
    const parents = new Set();
    for (const mark of marks) {
        const parent = mark.parentNode;
        if (!parent) continue;
        parents.add(parent);
        parent.replaceChild(document.createTextNode(mark.textContent || ""), mark);
    }
    for (const parent of parents) {
        parent.normalize();
    }
};

const clearFindHighlights = () => {
    unwrapMarksIn(document.querySelector(".todo-preview"));
    for (const el of document.querySelectorAll(".todo-preview .has-find-hit")) {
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
    if (!el) return false;
    if (el.closest(".sec--archive")) return true;
    let li = el.closest("li");
    while (li) {
        const doneMark = li.querySelector(
            ':scope > input[type="checkbox"]:checked, :scope > p > input[type="checkbox"]:checked, :scope > s, :scope > del, :scope > p > s, :scope > p > del'
        );
        if (
            doneMark &&
            !li.querySelector('input[type="checkbox"]:not(.fold-tgl):not(:checked)')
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
    findCount.textContent = (findIndex + 1) + "/" + total;
    findCount.classList.remove("is-empty");
    findPrevBtn.disabled = false;
    findNextBtn.disabled = false;
};

const revealMatch = (mark, scroll) => {
    let det = mark.closest("details");
    while (det) {
        if (!det.open) {
            det.open = true;
            autoOpenedDetails.add(det);
        }
        det = det.parentElement ? det.parentElement.closest("details") : null;
    }
    const navTarget = mark.closest("${NAV_SELECTOR}");
    if (navTarget) setCursor(navTarget, false);
    if (scroll) mark.scrollIntoView({ block: "nearest" });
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
    const root = document.querySelector(".todo-preview");
    if (!root || !query) {
        updateFindCount();
        save();
        return;
    }
    const needle = query.toLowerCase();
    const textNodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
            if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
            const parent = node.parentElement;
            if (!parent || parent.closest(FIND_EXCLUDE_SELECTOR)) {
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
            if (hit > pos) frag.appendChild(document.createTextNode(text.slice(pos, hit)));
            const mark = document.createElement("mark");
            mark.className = "todo-find-hit";
            mark.textContent = text.slice(hit, hit + needle.length);
            frag.appendChild(mark);
            findMatches.push(mark);
            pos = hit + needle.length;
            hit = lower.indexOf(needle, pos);
        }
        if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
        textNode.parentNode.replaceChild(frag, textNode);
    }
    for (const mark of findMatches) {
        let sec = mark.closest(".sec");
        while (sec) {
            sec.classList.add("has-find-hit");
            sec = sec.parentElement ? sec.parentElement.closest(".sec") : null;
        }
        let li = mark.closest("li");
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
    save();
};

refreshActiveFind = () => {
    if (!findOpen || !findQuery) return;
    runFind(findQuery, { scroll: false, index: Math.max(0, findIndex) });
};

const openFind = () => {
    findOpen = true;
    findBar.hidden = false;
    findInput.value = findQuery;
    if (findQuery && findMatches.length === 0) {
        runFind(findQuery, { scroll: true });
    } else {
        updateFindCount();
    }
    findInput.focus({ preventScroll: true });
    findInput.select();
    save();
};

const closeFind = () => {
    if (!findOpen) return;
    findOpen = false;
    findBar.hidden = true;
    clearFindHighlights();
    updateFindCount();
    save();
    document.body.focus({ preventScroll: true });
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
    // Let unhandled keys (including Cmd/Ctrl+A/C/V/X/Z) bubble to window so
    // VS Code's webview host can dispatch native edit shortcuts; the document
    // listener already ignores events inside .todo-find-bar.
});
findPrevBtn.addEventListener("click", () => {
    if (findMatches.length > 0) setActiveMatch(findIndex - 1, true);
});
findNextBtn.addEventListener("click", () => {
    if (findMatches.length > 0) setActiveMatch(findIndex + 1, true);
});
findCloseBtn.addEventListener("click", () => closeFind());
if (findOpen) {
    findBar.hidden = false;
    findInput.value = findQuery;
    if (findQuery) {
        runFind(findQuery, { scroll: false });
    } else {
        updateFindCount();
    }
}

let editRequestId = 0;
let activeEditRequestId = 0;
let activeEditor = null;
const requestEditTask = (taskIndex, expectedChecked) => {
    if (!Number.isInteger(taskIndex) || taskIndex < 0) return;
    if (activeEditor && activeEditor.taskIndex === taskIndex && activeEditor.input) {
        activeEditor.input.focus({ preventScroll: true });
        return;
    }
    const li = checkboxTasks()[taskIndex];
    if (!li) return;
    setCursor(li, false);
    const reqId = ++editRequestId;
    activeEditRequestId = reqId;
    api.postMessage({
        type: "beginEditTask",
        requestId: reqId,
        taskIndex,
        expectedChecked:
            typeof expectedChecked === "boolean" ? expectedChecked : undefined,
    });
};
const handleEditTaskFailed = (taskIndex) => {
    if (!activeEditor || activeEditor.taskIndex !== taskIndex) return;
    activeEditor.restore();
    document.body.focus({ preventScroll: true });
};
const handleTaskEditData = (data) => {
    if (!data || data.requestId !== activeEditRequestId || !data.ok) return;
    const { taskIndex, checked, text } = data;
    const li = checkboxTasks()[taskIndex];
    if (!li || !li.isConnected) return;
    if (activeEditor) {
        if (activeEditor.taskIndex === taskIndex) return;
        activeEditor.restore();
    }
    const cb = ownCheckboxEl(li);
    if (!cb) return;
    const host =
        cb.parentElement && cb.parentElement.tagName === "P"
            ? cb.parentElement
            : li;
    unwrapMarksIn(host);
    setCursor(li, true);

    const origWrap = document.createElement("span");
    origWrap.className = "task-edit-orig";
    origWrap.hidden = true;
    const toMove = [];
    for (const node of host.childNodes) {
        if (node === cb) continue;
        if (node.nodeType === 1) {
            const tag = node.tagName;
            if (tag === "UL" || tag === "OL") continue;
            if (node.classList && (node.classList.contains("fold-ctl") || node.classList.contains("task-copy-btn"))) {
                continue;
            }
        }
        toMove.push(node);
    }
    for (const node of toMove) {
        origWrap.appendChild(node);
    }

    const input = document.createElement("textarea");
    input.rows = 1;
    input.className = "task-edit-input";
    input.value = typeof text === "string" ? text : "";
    input.setAttribute("aria-label", "Edit task");
    input.dataset.vscodeContext = JSON.stringify({
        webviewSection: "todoTaskEditInput",
    });

    const resizeInput = () => {
        input.style.height = "auto";
        input.style.height = input.scrollHeight + "px";
    };

    cb.after(input, origWrap);
    li.classList.add("is-editing");
    resizeInput();

    let finished = false;
    const onWindowResize = () => {
        if (!finished) resizeInput();
    };
    window.addEventListener("resize", onWindowResize);
    const restore = () => {
        window.removeEventListener("resize", onWindowResize);
        input.remove();
        while (origWrap.firstChild) {
            origWrap.before(origWrap.firstChild);
        }
        origWrap.remove();
        li.classList.remove("is-editing");
        if (activeEditor && activeEditor.taskIndex === taskIndex) {
            activeEditor = null;
        }
    };
    const cancel = () => {
        if (finished) return;
        finished = true;
        restore();
        document.body.focus({ preventScroll: true });
    };
    const commit = () => {
        if (finished) return;
        const normalized = input.value.replace(/\\r?\\n/g, " ").trim();
        const prev = typeof text === "string" ? text : "";
        if (!normalized || normalized === prev) {
            cancel();
            return;
        }
        finished = true;
        window.removeEventListener("resize", onWindowResize);
        input.disabled = true;
        api.postMessage({
            type: "editTaskText",
            taskIndex,
            expectedChecked: Boolean(checked),
            expectedText: prev,
            newText: normalized,
        });
    };

    activeEditor = { li, taskIndex, input, restore };

    const sel = window.getSelection();
    if (sel) sel.removeAllRanges();
    input.focus({ preventScroll: true });
    const end = input.value.length;
    input.setSelectionRange(end, end);
    resizeInput();

    input.addEventListener("input", resizeInput);
    input.addEventListener("keydown", (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            cancel();
            return;
        }
        if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            commit();
            return;
        }
        e.stopPropagation();
    });
    input.addEventListener("blur", () => {
        if (!finished) commit();
    });
};
let imageLightbox = null;
let imageLightboxImg = null;
const closeImageLightbox = () => {
    if (!imageLightbox || imageLightbox.hidden) return;
    imageLightbox.hidden = true;
    if (imageLightboxImg) {
        imageLightboxImg.removeAttribute("src");
        imageLightboxImg.alt = "";
    }
};
const openImageLightbox = (src, alt) => {
    if (!src) return;
    if (!imageLightbox) {
        imageLightbox = document.createElement("div");
        imageLightbox.className = "img-lightbox";
        imageLightbox.setAttribute("role", "dialog");
        imageLightbox.setAttribute("aria-modal", "true");
        imageLightbox.setAttribute("aria-label", "Image preview");
        imageLightbox.hidden = true;
        imageLightboxImg = document.createElement("img");
        imageLightboxImg.className = "img-lightbox-img";
        imageLightbox.appendChild(imageLightboxImg);
        imageLightbox.addEventListener("click", (event) => {
            if (event.target === imageLightbox) {
                closeImageLightbox();
            }
        });
        document.body.appendChild(imageLightbox);
    }
    imageLightboxImg.src = src;
    imageLightboxImg.alt = alt || "";
    imageLightbox.hidden = false;
};
document.addEventListener("keydown", (event) => {
    if (imageLightbox && !imageLightbox.hidden && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeImageLightbox();
        return;
    }
    if (event.target && event.target.closest && event.target.closest(".todo-find-bar")) {
        return;
    }
    if (isFindShortcut(event)) {
        event.preventDefault();
        openFind();
        return;
    }
    if (event.target && event.target.closest && event.target.closest(".task-edit-input")) {
        return;
    }
    const key = event.key;
    if (key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        openFind();
        return;
    }
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Enter", " ", "j", "k", "h", "l", "p", "P", "s", "S", "d", "D", "t", "T", "r", "R", "c", "C"].includes(key)) {
        return;
    }
    if (event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
        if (key === "ArrowLeft" || key === "ArrowRight") {
            const bodyFile = document.body.dataset.file || "";
            if (!/(?:^|[\\/])README\.todo$/.test(bodyFile)) return;
            event.preventDefault();
            api.postMessage({
                type: "navigateTodoFile",
                delta: key === "ArrowLeft" ? -1 : 1,
            });
            return;
        }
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
        if (key === "c" || key === "C") return;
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
    if (key === "r" || key === "R") {
        const checkbox = ownCheckboxEl(cur);
        if (checkbox) {
            event.preventDefault();
            const taskIndex = checkboxTasks().indexOf(cur);
            if (taskIndex >= 0) {
                api.postMessage({
                    type: "removeTask",
                    taskIndex,
                    expectedChecked: Boolean(checkbox.checked),
                });
            }
        }
        return;
    }
    if (key === "c" || key === "C") {
        if (cur.classList.contains("sec-head")) {
            const secIdx = secIndexByHead.get(cur);
            if (typeof secIdx === "number" && secIdx >= 0) {
                event.preventDefault();
                triggerCopySection(secIdx);
                return;
            }
            if (cur.closest && cur.closest(".sec--frontmatter")) {
                event.preventDefault();
                triggerCopyElement(cur);
            }
            return;
        }
        const checkbox = ownCheckboxEl(cur);
        if (checkbox) {
            event.preventDefault();
            const taskIndex = checkboxTasks().indexOf(cur);
            if (taskIndex >= 0) {
                triggerCopyTask(taskIndex);
            }
            return;
        }
        const planItem = planItemByLi.get(cur);
        if (planItem) {
            event.preventDefault();
            triggerCopyPlan(planItem.index);
            return;
        }
        event.preventDefault();
        triggerCopyElement(cur);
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
        const link =
            cur.querySelector("a[href]:not(.todo-dep):not(.todo-dep-out)") ||
            cur.querySelector("a[href]");
        if (link) link.click();
    }
});
document.addEventListener("change", (event) => {
    if (event.target && event.target.closest && event.target.closest(".task-edit-input")) {
        return;
    }
    save();
});
window.addEventListener("scroll", save);
document.addEventListener("mousedown", (event) => {
    if (event.target.closest && event.target.closest(".task-copy-btn, .plan-copy-btn, .sec-copy-btn, .img-copy-btn, .code-copy-btn, .todo-find-btn")) {
        event.preventDefault();
    }
});
document.addEventListener("dblclick", (event) => {
    if (
        event.target.closest &&
        event.target.closest(
            ".todo-find-bar, .task-edit-input, .task-copy-btn, .plan-copy-btn, .sec-copy-btn, .img-copy-btn, .code-copy-head, .code-copy-btn, .fold-ctl, .plan-brief, a[href], input[type='checkbox']"
        )
    ) {
        return;
    }
    const li = event.target.closest && event.target.closest("li");
    if (!li) return;
    const cb = ownCheckboxEl(li);
    if (!cb) return;
    const taskIndex = checkboxTasks().indexOf(li);
    if (taskIndex < 0) return;
    event.preventDefault();
    event.stopPropagation();
    requestEditTask(taskIndex, Boolean(cb.defaultChecked));
});
const navTargetFor = (el) => {
    if (!el || typeof el.closest !== "function") return null;
    const direct = el.closest("${NAV_SELECTOR}");
    if (direct) return direct;
    const sec = el.closest(".todo-preview .sec");
    return sec ? sec.querySelector(":scope > .sec-head") : null;
};
document.addEventListener("click", (event) => {
    if (event.target.closest && event.target.closest(".todo-find-bar, .task-edit-input, .todo-preview .filter-bar")) {
        return;
    }
    const selectBtn = event.target.closest(".todo-select-btn");
    if (selectBtn) {
        event.preventDefault();
        event.stopPropagation();
        api.postMessage({ type: "selectTodoFile" });
        return;
    }
    const copyBtn = event.target.closest(".task-copy-btn");
    if (copyBtn) {
        event.preventDefault();
        event.stopPropagation();
        const li = copyBtn.closest("li");
        if (li) setCursor(li, false);
        const taskIndex = Number(copyBtn.dataset.taskIndex);
        if (Number.isInteger(taskIndex) && taskIndex >= 0) {
            triggerCopyTask(taskIndex);
        }
        return;
    }
    const planCopyBtn = event.target.closest(".plan-copy-btn");
    if (planCopyBtn) {
        event.preventDefault();
        event.stopPropagation();
        const li = planCopyBtn.closest("li");
        if (li) setCursor(li, false);
        const idx = Number(planCopyBtn.dataset.planIndex);
        if (Number.isInteger(idx) && idx >= 0) {
            triggerCopyPlan(idx);
        }
        return;
    }
    const secCopyBtn = event.target.closest(".sec-copy-btn");
    if (secCopyBtn) {
        event.preventDefault();
        event.stopPropagation();
        const head = secCopyBtn.closest(".sec-head");
        if (head) setCursor(head, false);
        const idx = Number(secCopyBtn.dataset.sectionIndex);
        if (Number.isInteger(idx) && idx >= 0) {
            triggerCopySection(idx);
        }
        return;
    }
    const imgCopyBtn = event.target.closest(".img-copy-btn");
    if (imgCopyBtn) {
        event.preventDefault();
        event.stopPropagation();
        const focusTarget = navTargetFor(imgCopyBtn);
        if (focusTarget) setCursor(focusTarget, false);
        const idx = Number(imgCopyBtn.dataset.imgIndex);
        if (Number.isInteger(idx) && idx >= 0) {
            triggerCopyImage(idx);
        }
        return;
    }
    const clickedImg = event.target.closest(".todo-preview img");
    if (clickedImg) {
        const src = clickedImg.getAttribute("src") || "";
        if (src) {
            event.preventDefault();
            event.stopPropagation();
            openImageLightbox(src, clickedImg.getAttribute("alt") || "");
        }
        return;
    }
    const codeCopyBtn = event.target.closest(".code-copy-btn");
    if (codeCopyBtn) {
        event.preventDefault();
        event.stopPropagation();
        const focusTarget = navTargetFor(codeCopyBtn);
        if (focusTarget) setCursor(focusTarget, false);
        const idx = Number(codeCopyBtn.dataset.codeIndex);
        if (Number.isInteger(idx) && idx >= 0) {
            triggerCopyCode(idx);
        }
        return;
    }
    const target = navTargetFor(event.target);
    if (target) {
        setCursor(target, false);
    }
    if (event.target.closest && event.target.closest(".todo-preview .sec-tgl")) {
        return;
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
    if (href && href.startsWith("#")) {
        const targetAnchor = document.getElementById(href.slice(1));
        if (targetAnchor) {
            let sec = targetAnchor.closest(".sec");
            while (sec) {
                const tgl = sec.querySelector(":scope > .sec-tgl");
                if (tgl) tgl.checked = false;
                sec = sec.parentElement && sec.parentElement.closest(".sec");
            }
            let li = targetAnchor.closest("li");
            while (li) {
                const listTgl = li.querySelector(":scope > .fold-ctl > .fold-tgl");
                if (listTgl) listTgl.checked = false;
                li = li.parentElement && li.parentElement.closest("li");
            }
            const foldAll = document.getElementById("fold-all");
            if (foldAll && foldAll.checked) foldAll.checked = false;
        }
        return;
    }
    if (!href || /^(https?:|mailto:)/i.test(href)) return;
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
            return `${prefix}${escapeAttribute(resolveSrc(src))}${suffix} data-img-src="${escapeAttribute(src)}"`;
        }
    );
}

export function buildTodoPanelHtml(options: TodoPanelHtmlOptions): string {
    const {
        body,
        cspSource,
        nonce,
        styleUris,
        scriptUris = [],
        file,
        displayPath,
        filters,
        refocus,
    } = options;
    const pathBar = displayPath
        ? `<div class="todo-file-path" title="${escapeAttribute(displayPath)}">${escapeAttribute(displayPath)}</div>\n`
        : "";
    const styles = styleUris
        .map((uri) => `<link rel="stylesheet" href="${escapeAttribute(uri)}">`)
        .join("\n");
    const scripts = scriptUris
        .map((uri) => `<script nonce="${nonce}" src="${escapeAttribute(uri)}"></script>`)
        .join("\n");
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${cspSource} https: data:; style-src ${cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
${styles}
</head>
<body class="todo-panel" tabindex="-1" data-file="${escapeAttribute(file)}" data-filters="${escapeAttribute(JSON.stringify(filters))}"${refocus ? ' data-refocus="true"' : ""}>
${pathBar}${body}
${scripts}
<script nonce="${nonce}">${PANEL_SCRIPT}</script>
</body>
</html>`;
}
