// Pure markdown-it token transform that normalizes full-width CJK punctuation
// to half-width equivalents inside rendered prose (`text` tokens only).
// Code tokens (`code_inline`, `code_block`, `fence`), HTML tokens, and link
// URLs (`attrs`) are never touched.
//
// Kept free of any `vscode` import so it can be unit-tested directly (see
// test/halfWidthPunctuation.test.ts).

export interface TokenLike {
    type: string;
    content: string;
    children?: TokenLike[] | null;
}

const FULL_WIDTH_MAP: Record<string, string> = {
    "\u3002": ".", // 。
    "\uFF0C": ",", // ，
    "\u3001": ",", // 、
    "\uFF1B": ";", // ；
    "\uFF1A": ":", // ：
    "\uFF1F": "?", // ？
    "\uFF01": "!", // ！
    "\u300C": '"', // 「
    "\u300D": '"', // 」
    "\u300E": "'", // 『
    "\u300F": "'", // 』
    "\uFF08": "(", // （
    "\uFF09": ")", // ）
    "\u300A": "<", // 《
    "\u300B": ">", // 》
    "\uFF5E": "~", // ～
    "\uFF0E": ".", // ．
    "\u2027": "-", // ‧
};

const FULL_WIDTH_RE = /[\u3002\uFF0C\u3001\uFF1B\uFF1A\uFF1F\uFF01\u300C\u300D\u300E\u300F\uFF08\uFF09\u300A\u300B\uFF5E\uFF0E\u2027]/g;

export function toHalfWidthPunctuation(input: string): string {
    return input.replace(FULL_WIDTH_RE, (ch) => FULL_WIDTH_MAP[ch] ?? ch);
}

/**
 * Normalize text tokens inside `inline` containers in-place while skipping
 * code, fence, and raw HTML tokens.
 */
export function normalizePunctuationTokens(tokens: TokenLike[]): void {
    for (const token of tokens) {
        if (token.type !== "inline" || !token.children) {
            continue;
        }
        for (const child of token.children) {
            if (child.type === "text" && child.content) {
                child.content = toHalfWidthPunctuation(child.content);
            }
        }
    }
}
