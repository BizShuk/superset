import { describe, expect, it } from "vitest";
import { DONE_META, doneEdits, isDone } from "../src/htmlPreview/doneMark";

function apply(text: string, done: boolean): string {
    return doneEdits(text, done).reduce(
        (acc, e) => acc.slice(0, e.start) + e.text + acc.slice(e.end),
        text
    );
}

describe("doneMark", () => {
    it("detects the meta tag outside comments only", () => {
        expect(isDone('<head><meta name="superset-done"></head>')).toBe(true);
        expect(isDone("<head><META NAME='superset-done' /></head>")).toBe(true);
        expect(isDone('<!-- <meta name="superset-done"> --><head></head>')).toBe(false);
        expect(isDone('<meta name="superset-done-not">')).toBe(false);
    });

    it("inserts the meta right after <head>", () => {
        const html = '<!DOCTYPE html>\n<html>\n<head lang="x">\n<title>t</title>\n</head>';
        expect(apply(html, true)).toBe(
            `<!DOCTYPE html>\n<html>\n<head lang="x">\n${DONE_META}\n<title>t</title>\n</head>`
        );
    });

    it("inserts after the doctype, or at the start, when there is no <head>", () => {
        expect(apply("<!doctype html>\n<p>x</p>", true)).toBe(
            `<!doctype html>\n${DONE_META}\n<p>x</p>`
        );
        expect(apply("<p>x</p>", true)).toBe(`${DONE_META}\n<p>x</p>`);
    });

    it("round-trips: mark then unmark restores the original bytes", () => {
        const html = "<html>\n  <head>\n    <title>t</title>\n  </head>\n</html>";
        const marked = apply(html, true);
        expect(isDone(marked)).toBe(true);
        expect(apply(marked, false)).toBe(html);
    });

    it("removes every mark, and inline marks without eating neighbours", () => {
        const html = `<head>${DONE_META}<title>t</title>\n  ${DONE_META}\n</head>`;
        expect(apply(html, false)).toBe("<head><title>t</title>\n</head>");
    });

    it("is a no-op when the state already matches", () => {
        expect(doneEdits(`<head>${DONE_META}</head>`, true)).toEqual([]);
        expect(doneEdits("<head></head>", false)).toEqual([]);
    });
});
