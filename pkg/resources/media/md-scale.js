// Scale Markdown preview body text size with Ctrl+= / Ctrl+- (and reset with
// Ctrl+0) while keeping headlines fixed at `--md-base-font-size`. Shared by
// VS Code's built-in Markdown preview (`contributes["markdown.previewScripts"]`)
// and Superset's `todoPreview` Webviews (`TODO_SCRIPT_FILES`).
(function () {
    "use strict";

    if (window.__supersetMdScaleLoaded) {
        return;
    }
    window.__supersetMdScaleLoaded = true;

    const STEP = 0.1;
    const MIN_SCALE = 0.6;
    const MAX_SCALE = 2.5;
    const CSS_VAR = "--md-text-scale";

    const roundScale = (value) => Math.round(value * 10) / 10;
    const clampScale = (value) =>
        Math.min(MAX_SCALE, Math.max(MIN_SCALE, roundScale(value)));

    const readCurrentScale = () => {
        if (
            typeof window.__supersetMdTextScale === "number" &&
            Number.isFinite(window.__supersetMdTextScale)
        ) {
            return clampScale(window.__supersetMdTextScale);
        }
        const raw = document.documentElement.style.getPropertyValue(CSS_VAR);
        const parsed = parseFloat(raw);
        return Number.isFinite(parsed) ? clampScale(parsed) : 1;
    };

    const applyScale = (next) => {
        const clamped = clampScale(next);
        window.__supersetMdTextScale = clamped;
        document.documentElement.style.setProperty(CSS_VAR, String(clamped));
        window.dispatchEvent(
            new CustomEvent("superset.mdTextScaleChange", {
                detail: { scale: clamped },
            })
        );
    };

    const isResetShortcut = (event) => {
        if (event.isComposing || event.keyCode === 229) return false;
        if (!event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
            return false;
        }
        return (
            event.key === "0" ||
            event.code === "Digit0" ||
            event.code === "Numpad0"
        );
    };

    const getScaleDelta = (event) => {
        if (event.isComposing || event.keyCode === 229) return 0;
        if (!event.ctrlKey || event.metaKey || event.altKey) return 0;
        if (
            event.key === "=" ||
            event.key === "+" ||
            event.code === "Equal" ||
            event.code === "NumpadAdd"
        ) {
            return STEP;
        }
        if (
            !event.shiftKey &&
            (event.key === "-" ||
                event.code === "Minus" ||
                event.code === "NumpadSubtract")
        ) {
            return -STEP;
        }
        return 0;
    };

    document.addEventListener("keydown", (event) => {
        if (isResetShortcut(event)) {
            event.preventDefault();
            event.stopPropagation();
            applyScale(1);
            return;
        }
        const delta = getScaleDelta(event);
        if (delta === 0) return;
        event.preventDefault();
        event.stopPropagation();
        applyScale(readCurrentScale() + delta);
    });
})();
