import type { MarkdownItExtension } from "../treePreview";
import { transformFrontmatter } from "./frontmatter";
import { highlightPriorityTokens } from "./priorityBadge";
import { highlightDependencyTokens } from "./taskDependency";
import { highlightTypeTokens } from "./typeIcon";
import {
    DEFAULT_TODO_FILTERS,
    wrapSections,
    type TodoFilterState,
    type TokenFactory,
    type TokenLike,
} from "./sectionWrap";

let activeFilters: TodoFilterState = { ...DEFAULT_TODO_FILTERS };

export function getTodoPreviewFilters(): TodoFilterState {
    return activeFilters;
}

export function setTodoPreviewFilters(
    change: Partial<TodoFilterState>
): TodoFilterState {
    activeFilters = {
        hideDone: change.hideDone ?? activeFilters.hideDone,
        foldAll: change.foldAll ?? activeFilters.foldAll,
        themeAlt: change.themeAlt ?? activeFilters.themeAlt,
    };
    return activeFilters;
}

/**
 * Build the markdown-it extension that structures every Markdown document
 * purely by syntax: collapsible heading sections, priority badges
 * (`[P0]`–`[P4]`), task type icons (`[feature]`/`[bug]`/`[ui]`/`[perf]`/
 * `[refactor]`/`[docs]`/`[test]`/`[chore]`), task dependencies
 * (`[#id]` / `[dep:#id]`), and filter checkboxes.
 *
 * No `# TODO` title gate — README.todo and regular `.md` files use the exact
 * same markdown-it pipeline.
 */
export function createTodoPreviewExtension(): MarkdownItExtension {
    return {
        extendMarkdownIt(md: any) {
            md.core.ruler.push("todo_section_wrap", (state: any) => {
                const make: TokenFactory = (type, tag, nesting) =>
                    new state.Token(type, tag, nesting) as TokenLike;
                const tokens = transformFrontmatter(
                    state.tokens as TokenLike[],
                    make
                );
                highlightPriorityTokens(tokens, make);
                highlightTypeTokens(tokens, make);
                highlightDependencyTokens(tokens, make);
                state.tokens = wrapSections(tokens, make, getTodoPreviewFilters());
                return true;
            });
            return md;
        },
    };
}
