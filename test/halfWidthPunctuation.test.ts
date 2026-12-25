import { describe, expect, it } from "vitest";
import {
    normalizePunctuationTokens,
    toHalfWidthPunctuation,
    type TokenLike,
} from "../src/halfWidthPunctuation/normalize";

describe("toHalfWidthPunctuation", () => {
    it("converts all supported full-width punctuation marks to half-width", () => {
        expect(
            toHalfWidthPunctuation("你好，世界。項目、清單；說明：確定？完成！「引號」『單引』（註解）《標題》～．‧")
        ).toBe("你好,世界.項目,清單;說明:確定?完成!\"引號\"'單引'(註解)<標題>~.-");
    });

    it("leaves ASCII punctuation and text untouched", () => {
        const plain = "Hello, world! (v1.2): a-b; c? 'd' \"e\" <f> ~g";
        expect(toHalfWidthPunctuation(plain)).toBe(plain);
    });
});

describe("normalizePunctuationTokens", () => {
    it("transforms prose text tokens and preserves code and html tokens", () => {
        const tokens: TokenLike[] = [
            {
                type: "inline",
                content: "說明：`const a = \"，。\"`、結果。",
                children: [
                    { type: "text", content: "說明：" },
                    { type: "code_inline", content: 'const a = "，。"' },
                    { type: "text", content: "、結果。" },
                    { type: "html_inline", content: '<span title="（原樣）">' },
                ],
            },
            {
                type: "fence",
                content: "// 註解，保留。",
            },
            {
                type: "code_block",
                content: "print('你好！')",
            },
        ];

        normalizePunctuationTokens(tokens);

        const children = tokens[0].children!;
        expect(children[0].content).toBe("說明:");
        expect(children[1].content).toBe('const a = "，。"');
        expect(children[2].content).toBe(",結果.");
        expect(children[3].content).toBe('<span title="（原樣）">');
        expect(tokens[1].content).toBe("// 註解，保留。");
        expect(tokens[2].content).toBe("print('你好！')");
    });
});
