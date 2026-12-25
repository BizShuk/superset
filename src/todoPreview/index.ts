import type { MarkdownItExtension } from "../treePreview";
import { highlightPriorityTokens } from "./priorityBadge";
import { highlightTypeTokens } from "./typeIcon";
import {
    isTodoDoc,
    wrapSections,
    type TokenFactory,
    type TokenLike,
} from "./sectionWrap";

/**
 * Build the markdown-it extension that restructures a `README.todo`-style
 * document (first heading `# TODO`) for the built-in Markdown preview:
 * collapsible sections, priority badges (`[P0]`/`[P1]`/`[P2]`), task type
 * icons (`[feature]`/`[bug]`/`[ui]`/`[perf]`/`[refactor]`/`[docs]`/`[test]`/
 * `[chore]`), and a sticky filter bar to hide completed/archived items.
 *
 * Like `treePreview` this contributes nothing but a `extendMarkdownIt` hook —
 * no TreeView, no command, no disposable. The behaviour lives entirely in
 * styles/todo-preview.css (declared via `markdown.previewStyles`).
 */
export function createTodoPreviewExtension(): MarkdownItExtension {
    return {
        extendMarkdownIt(md: any) {
            md.core.ruler.push("todo_section_wrap", (state: any) => {
                const make: TokenFactory = (type, tag, nesting) =>
                    new state.Token(type, tag, nesting) as TokenLike;
                const tokens = state.tokens as TokenLike[];
                if (!isTodoDoc(tokens)) {
                    return true;
                }
                highlightPriorityTokens(tokens, make);
                highlightTypeTokens(tokens, make);
                state.tokens = wrapSections(tokens, make);
                return true;
            });
            return md;
        },
    };
}
