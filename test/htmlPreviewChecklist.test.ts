import { describe, expect, it } from "vitest";
import {
    scanCheckboxes,
    setCheckedAttribute,
} from "../src/htmlPreview/checklist";

const pick = (html: string) =>
    scanCheckboxes(html).map(({ checked, disabled, label }) => ({
        checked,
        disabled,
        label,
    }));

describe("scanCheckboxes", () => {
    it("lists checkboxes in document order with state and label", () => {
        const html = [
            "<ul>",
            '<li><input type="checkbox" checked> Buy milk</li>',
            "<li><input TYPE='CHECKBOX'> Walk &amp; talk</li>",
            "<li><input type=checkbox disabled/> Locked</li>",
            "</ul>",
        ].join("\n");
        expect(pick(html)).toEqual([
            { checked: true, disabled: false, label: "Buy milk" },
            { checked: false, disabled: false, label: "Walk & talk" },
            { checked: false, disabled: true, label: "Locked" },
        ]);
    });

    it("ignores non-checkbox inputs and inert regions", () => {
        const html = [
            '<input type="text" value="x">',
            '<!-- <input type="checkbox"> -->',
            '<script>const s = \'<input type="checkbox">\';</script>',
            '<template><input type="checkbox"></template>',
            '<textarea><input type="checkbox"></textarea>',
            '<input type="radio" checked> r',
            '<input type="checkbox"> real',
        ].join("\n");
        expect(pick(html)).toEqual([
            { checked: false, disabled: false, label: "real" },
        ]);
    });

    it("prefers aria-label, then label[for], then following text, then #N", () => {
        const html = [
            '<input type="checkbox" aria-label="Aria">',
            '<label for="a">From label</label><input type="checkbox" id="a">',
            '<p><input type="checkbox"> <b>Bold</b> text</p>',
            '<div><input type="checkbox"></div>',
        ].join("\n");
        expect(pick(html).map((e) => e.label)).toEqual([
            "Aria",
            "From label",
            "Bold text",
            "#4",
        ]);
    });

    it("does not treat a quoted '>' or a checked-looking value as markup", () => {
        const html = '<input data-x="a>b" value="checked" type="checkbox"> X';
        const [entry] = scanCheckboxes(html);
        expect(html.slice(entry.start, entry.end)).toBe(
            '<input data-x="a>b" value="checked" type="checkbox">'
        );
        expect(entry.checked).toBe(false);
    });
});

describe("setCheckedAttribute", () => {
    it.each([
        ['<input type="checkbox">', '<input type="checkbox" checked>'],
        ['<input type="checkbox" />', '<input type="checkbox" checked />'],
        ["<input type=checkbox/>", "<input type=checkbox checked/>"],
    ])("adds checked to %s", (tag, expected) => {
        expect(setCheckedAttribute(tag, true)).toBe(expected);
    });

    it.each([
        ['<input type="checkbox" checked>', '<input type="checkbox">'],
        ['<input checked="checked" type="checkbox"/>', '<input type="checkbox"/>'],
        ['<input type="checkbox"\n  CHECKED\n  id="x">', '<input type="checkbox"\n  id="x">'],
    ])("removes checked from %s", (tag, expected) => {
        expect(setCheckedAttribute(tag, false)).toBe(expected);
    });

    it("leaves an already-matching tag untouched", () => {
        const tag = '<input type="checkbox" checked>';
        expect(setCheckedAttribute(tag, true)).toBe(tag);
        const plain = '<input type="checkbox">';
        expect(setCheckedAttribute(plain, false)).toBe(plain);
    });
});
