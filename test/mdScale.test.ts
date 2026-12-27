import { readFileSync } from "fs";
import * as path from "path";
import vm from "vm";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const SCALE_SCRIPT = readFileSync(
    path.join(ROOT, "pkg/resources/media/md-scale.js"),
    "utf8"
);
const MD_PREVIEW_CSS = readFileSync(
    path.join(ROOT, "pkg/resources/styles/markdown-preview.css"),
    "utf8"
);
const TODO_PREVIEW_CSS = readFileSync(
    path.join(ROOT, "pkg/resources/styles/todo-preview.css"),
    "utf8"
);
const TODO_PANEL_CSS = readFileSync(
    path.join(ROOT, "pkg/resources/styles/todo-panel.css"),
    "utf8"
);

function mountScaleScript(initialScale?: number) {
    const vars = new Map<string, string>();
    const docListeners = new Map<string, Array<(e: unknown) => void>>();
    const scaleEvents: number[] = [];

    const doc = {
        documentElement: {
            style: {
                getPropertyValue(name: string) {
                    return vars.get(name) ?? "";
                },
                setProperty(name: string, value: string) {
                    vars.set(name, value);
                },
            },
        },
        addEventListener(type: string, fn: (e: unknown) => void) {
            const list = docListeners.get(type) ?? [];
            list.push(fn);
            docListeners.set(type, list);
        },
    };

    const win: Record<string, unknown> = {
        dispatchEvent(event: { type?: string; detail?: { scale?: number } }) {
            if (
                event.type === "superset.mdTextScaleChange" &&
                typeof event.detail?.scale === "number"
            ) {
                scaleEvents.push(event.detail.scale);
            }
        },
    };
    if (initialScale !== undefined) {
        win.__supersetMdTextScale = initialScale;
    }

    class FakeCustomEvent {
        public type: string;
        public detail: unknown;
        constructor(type: string, init?: { detail?: unknown }) {
            this.type = type;
            this.detail = init?.detail;
        }
    }

    vm.runInNewContext(SCALE_SCRIPT, {
        window: win,
        document: doc,
        CustomEvent: FakeCustomEvent,
    });

    const fireKeydown = (overrides: Record<string, unknown>) => {
        let prevented = false;
        let stopped = false;
        const event = {
            key: "",
            code: "",
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            shiftKey: false,
            isComposing: false,
            keyCode: 0,
            preventDefault() {
                prevented = true;
            },
            stopPropagation() {
                stopped = true;
            },
            ...overrides,
        };
        for (const fn of docListeners.get("keydown") ?? []) {
            fn(event);
        }
        return {
            prevented,
            stopped,
            scale: vars.get("--md-text-scale"),
            windowScale: win.__supersetMdTextScale,
            scaleEvents,
        };
    };

    return { fireKeydown, vars, win, scaleEvents };
}

describe("md-scale.js", () => {
    it("scales up on Ctrl+= and Ctrl++ and scales down on Ctrl+-", () => {
        const { fireKeydown } = mountScaleScript();

        const up = fireKeydown({ ctrlKey: true, key: "=", code: "Equal" });
        expect(up.prevented).toBe(true);
        expect(up.stopped).toBe(true);
        expect(up.scale).toBe("1.1");
        expect(up.windowScale).toBe(1.1);

        const upShift = fireKeydown({
            ctrlKey: true,
            shiftKey: true,
            key: "+",
            code: "Equal",
        });
        expect(upShift.scale).toBe("1.2");

        const down = fireKeydown({ ctrlKey: true, key: "-", code: "Minus" });
        expect(down.prevented).toBe(true);
        expect(down.scale).toBe("1.1");
        expect(down.scaleEvents).toEqual([1.1, 1.2, 1.1]);
    });

    it("supports NumpadAdd and NumpadSubtract", () => {
        const { fireKeydown } = mountScaleScript();
        expect(
            fireKeydown({ ctrlKey: true, key: "+", code: "NumpadAdd" }).scale
        ).toBe("1.1");
        expect(
            fireKeydown({ ctrlKey: true, key: "-", code: "NumpadSubtract" })
                .scale
        ).toBe("1");
    });

    it("clamps scale between 0.6 and 2.5", () => {
        const low = mountScaleScript(0.6);
        expect(
            low.fireKeydown({ ctrlKey: true, key: "-", code: "Minus" }).scale
        ).toBe("0.6");

        const high = mountScaleScript(2.5);
        expect(
            high.fireKeydown({ ctrlKey: true, key: "=", code: "Equal" }).scale
        ).toBe("2.5");
    });

    it("resets scale to 1 on Ctrl+0 and Ctrl+Numpad0", () => {
        const { fireKeydown } = mountScaleScript(1.4);

        const reset = fireKeydown({ ctrlKey: true, key: "0", code: "Digit0" });
        expect(reset.prevented).toBe(true);
        expect(reset.stopped).toBe(true);
        expect(reset.scale).toBe("1");
        expect(reset.windowScale).toBe(1);

        fireKeydown({ ctrlKey: true, key: "-", code: "Minus" });
        const resetNumpad = fireKeydown({
            ctrlKey: true,
            key: "0",
            code: "Numpad0",
        });
        expect(resetNumpad.scale).toBe("1");
        expect(resetNumpad.scaleEvents).toEqual([1, 0.9, 1]);
    });

    it("ignores non-Ctrl, Cmd/Alt combos, Shift+Minus, and IME composition", () => {
        const { fireKeydown } = mountScaleScript();
        expect(
            fireKeydown({ key: "=", code: "Equal" }).prevented
        ).toBe(false);
        expect(
            fireKeydown({
                ctrlKey: true,
                metaKey: true,
                key: "=",
                code: "Equal",
            }).prevented
        ).toBe(false);
        expect(
            fireKeydown({
                ctrlKey: true,
                altKey: true,
                key: "-",
                code: "Minus",
            }).prevented
        ).toBe(false);
        expect(
            fireKeydown({
                ctrlKey: true,
                shiftKey: true,
                key: "_",
                code: "Minus",
            }).prevented
        ).toBe(false);
        expect(
            fireKeydown({
                ctrlKey: true,
                isComposing: true,
                key: "=",
                code: "Equal",
            }).prevented
        ).toBe(false);
    });
});

describe("preview CSS headline scale isolation", () => {
    it("scales body text via --md-text-scale in markdown-preview.css and keeps h1-h6 on --md-base-font-size", () => {
        expect(MD_PREVIEW_CSS).toContain("--md-base-font-size: 18px;");
        expect(MD_PREVIEW_CSS).toMatch(
            /:not\(pre\) > code\s*\{[^}]*font-weight:\s*700;/
        );
        expect(MD_PREVIEW_CSS).toContain(
            "font-size: calc(var(--md-base-font-size) * var(--md-text-scale));"
        );
        for (const [tag, ratio] of [
            ["h1", "2.05"],
            ["h2", "1.48"],
            ["h3", "1.18"],
            ["h4", "1.02"],
            ["h5", "0.92"],
            ["h6", "0.85"],
        ]) {
            expect(MD_PREVIEW_CSS).toMatch(
                new RegExp(
                    `^${tag}\\s*\\{[^}]*font-size:\\s*calc\\(var\\(--md-base-font-size\\)\\s*\\*\\s*${ratio}\\);`,
                    "m"
                )
            );
        }
    });

    it("keeps todo-preview.css headings and sec-head fixed at --md-base-font-size", () => {
        expect(TODO_PREVIEW_CSS).toContain(
            "font-size: var(--md-base-font-size, 18px);"
        );
        for (const [tag, ratio] of [
            ["h1", "1.9"],
            ["h2", "1.32"],
            ["h3", "1.12"],
        ]) {
            expect(TODO_PREVIEW_CSS).toContain(
                `.todo-preview .sec-head > ${tag}`
            );
            expect(TODO_PREVIEW_CSS).toContain(
                `font-size: calc(var(--md-base-font-size, 18px) * ${ratio});`
            );
        }
    });

    it("scales body.todo-panel via --md-text-scale and keeps panel h1-h3 on --md-base-font-size", () => {
        expect(TODO_PANEL_CSS).toContain("--md-base-font-size: 18px;");
        expect(TODO_PANEL_CSS).toContain(
            "font-size: calc(var(--md-base-font-size) * var(--md-text-scale, 1));"
        );
        for (const ratio of ["1.45", "1.18", "1.05"]) {
            expect(TODO_PANEL_CSS).toContain(
                `font-size: calc(var(--md-base-font-size) * ${ratio});`
            );
        }
    });
});
