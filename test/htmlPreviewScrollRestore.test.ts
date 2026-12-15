import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SCRIPT = readFileSync("pkg/resources/htmlPreview/index.js", "utf8");
const SOURCE = "file:///repo/stock-overview.html";

interface Harness {
    readonly scrolls: Array<[number, number]>;
    readonly states: unknown[];
    fire(type: string, event?: unknown): void;
    setScrollY(y: number): void;
}

function load(saved: unknown, settings: Record<string, unknown>): Harness {
    const listeners = new Map<string, Array<(event?: unknown) => void>>();
    const scrolls: Array<[number, number]> = [];
    const states: unknown[] = [];
    const win = {
        scrollX: 0,
        scrollY: 0,
        scroll: (x: number, y: number) => scrolls.push([x, y]),
        addEventListener: (type: string, fn: (event?: unknown) => void) =>
            listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    };
    const meta = {
        getAttribute: (attr: string) =>
            attr === "data-settings" ? JSON.stringify(settings) : null,
    };
    const document = {
        readyState: "complete",
        getElementById: () => meta,
        getElementsByClassName: () => [],
        addEventListener: () => undefined,
    };
    runInNewContext(SCRIPT, {
        window: win,
        document,
        setTimeout,
        acquireVsCodeApi: () => ({
            getState: () => saved,
            setState: (s: unknown) => states.push(JSON.parse(JSON.stringify(s))),
            postMessage: () => undefined,
        }),
    });
    return {
        scrolls,
        states,
        fire: (type, event) => (listeners.get(type) ?? []).forEach((fn) => fn(event)),
        setScrollY: (y) => {
            win.scrollY = y;
        },
    };
}

describe("HTML preview scroll restore", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("restores the saved offset when no source editor line is known", () => {
        const h = load({ source: SOURCE, scrollY: 420 }, { source: SOURCE });
        vi.runAllTimers();
        expect(h.scrolls).toEqual([[0, 420]]);
    });

    it("ignores an offset saved for a different document", () => {
        const h = load({ source: "file:///other.html", scrollY: 420 }, { source: SOURCE });
        vi.runAllTimers();
        expect(h.scrolls).toEqual([]);
    });

    it("persists the scroll offset into webview state", () => {
        const h = load(undefined, { source: SOURCE });
        h.setScrollY(1234);
        h.fire("scroll");
        vi.runAllTimers();
        expect(h.states.at(-1)).toEqual({ source: SOURCE, scrollY: 1234, checklistOpen: false });
    });

    it("keeps the checklist overlay open across re-render of the same document", () => {
        const h = load({ source: SOURCE, checklistOpen: true }, { source: SOURCE });
        expect(h.states.at(-1)).toMatchObject({ checklistOpen: true });
        const other = load({ source: "file:///other.html", checklistOpen: true }, { source: SOURCE });
        expect(other.states.at(-1)).toMatchObject({ checklistOpen: false });
    });

    it("flips the checklist overlay on a toggleChecklist message", () => {
        const h = load(undefined, { source: SOURCE });
        h.fire("message", { data: { type: "toggleChecklist", source: SOURCE } });
        expect(h.states.at(-1)).toMatchObject({ checklistOpen: true });
        h.fire("message", { data: { type: "toggleChecklist", source: "file:///other.html" } });
        expect(h.states.at(-1)).toMatchObject({ checklistOpen: true });
        h.fire("message", { data: { type: "toggleChecklist", source: SOURCE } });
        expect(h.states.at(-1)).toMatchObject({ checklistOpen: false });
    });
});
