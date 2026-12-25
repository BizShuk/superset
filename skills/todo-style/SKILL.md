---
name: todo-style
description: >
    Use when creating, editing, appending to, or formatting `README.todo` or any
    `.todo` file. Triggers on modifying `.todo` tasks, adding sections or
    notes, inserting tables, code/tree blocks, or GitHub Alerts in `README.todo`.
version: "1.1.0"
allowed-tools: Read, Edit, Write, Glob, Grep
user-invocable: true
disable-model-invocation: false
effort: low
metadata:
    source: https://github.com/BizShuk/superset
    type: reference
    platforms: [macos, linux]
---

# README.todo Style

## Overview

Author and edit `README.todo` (and other `.todo` files) so every entry parses cleanly in the Superset `TODO` Tree View and renders crisply in the redesigned Markdown / `TODO Preview` panel.

Scope guard: `.todo` files only. Do not apply these task-list grammar rules to `README.md` or general prose Markdown unless explicitly asked.

## When to Use

- Adding, editing, checking off, or rewriting items in `README.todo` or `*.todo`
- Adding explanatory notes, tables, code/tree blocks, links, or GitHub Alerts inside a `.todo` file
- Formatting existing `.todo` content to match Superset preview styling

When NOT to use:

- Full priority triage, domain re-grouping, archiving completed plans, or moving files to `docs/specs/` (use `todo-review` instead).

## Document Structure

Start every `README.todo` with a single top-level `# TODO` heading — Superset's `todoPreview` plugin uses `# TODO` as the gate to enable collapsible sections, the sticky filter bar, and priority badges.

```markdown
# TODO

## <Feature Domain>

- [ ] [P0] [feature] Short actionable title — see [plans/YYYY-MM-DD-topic.md](plans/YYYY-MM-DD-topic.md)

## Architecture

## Plans

- [YYYY-MM-DD-topic](plans/YYYY-MM-DD-topic.md)

## Archive
```

- Leave one blank line between headings and content blocks.
- Keep `## Archive` last so `Hide done` hides it cleanly when toggled on.
- Use heading levels strictly for hierarchy (Superset styles each level distinctly):
  - `h1`: Document title only (`# TODO`), full-width highlight band (includes fold chevron).
  - `h2`: Major feature/domain sections, full-width band starting at the heading text edge.
  - `h3`: Sub-sections inside a domain, text-width highlight band.
  - `h4`–`h6`: Minor grouping labels, foreground color only (no background fill).

## Task Line Format

Canonical grammar (machine-parsed by the `TODO` Tree View):

```markdown
- [ ] [P0] [feature] Concise description — see [plans/2026-08-06-refresh.md](plans/2026-08-06-refresh.md)
```

- Priority tag goes immediately after the checkbox (`- [ ] [P1] ...`). Only `P0`, `P1`, and `P2` render as color-coded badges (`P0` red, `P1` amber, `P2` blue). Do not place `[feature]` / `[chore]` / `[refactor]` before `[Px]`.
- Keep `[P0]`–`[P2]` outside inline backticks and outside Markdown link text so the preview badge rule highlights them.
- Indent nested sub-tasks cleanly (2 or 4 spaces consistently). Superset renders subtle vertical guide lines and pure-CSS fold chevrons on every item owning a nested `ul` / `ol`.
- Fully completed checkbox items (`[x]` with no unchecked child tasks) visually auto-sort to the bottom of their list while preserving source order within each group.
- Preserve existing `[ ]` / `[x]` state unless the user asked to toggle it.

## Prose, Punctuation & Inline Elements

- Prefer half-width punctuation (`.` `,` `;` `:` `?` `!` `"` `'` `()` `<>` `~` `-`). Superset's preview normalizes full-width CJK punctuation to half-width automatically in prose, leaving code blocks, inline `code`, HTML, and URLs untouched.
- Keep paragraphs concise and focused; line height (`1.72`) and reading measure (`min(860px, 72ch)`) handle mixed CJK + English spacing.
- Wrap identifiers, commands, paths, and config keys in inline backticks (e.g. `` `README.todo` ``, `` `superset.todo.maxDepth` ``).
- Wrap keyboard shortcuts in `<kbd>` tags (e.g. `<kbd>Cmd</kbd> + <kbd>Shift</kbd> + <kbd>V</kbd>`).
- External `http://` / `https://` links automatically get a subtle `↗` suffix; local relative links stay plain.
- Use local relative image paths (`.png`, `.jpg`, `.webp`, `.svg`) rather than `data:image/svg+xml` URIs — VS Code's Markdown sanitizer blocks SVG data URIs. Both the editor preview and the Secondary Side Bar `TODO Preview` panel resolve sibling image files.
- Place an italicized single-line caption immediately after an image paragraph to style it as a muted figure caption.
- Use `~~text~~` for softly muted strikethrough notes.
- Pure `>` blockquotes (without `[!TYPE]`) render with a soft grey background (nested quotes step lighter) without affecting GitHub Alerts.
- Wrap standalone callout/note cards in `<article>` (with optional `<header>` and `<footer>`) for rounded hairline framing.
- The sticky filter bar provides `Hide done`, `Fold all`, and a pure-CSS `Light` / `Dark` theme switch button on the right (keeps the active VS Code background color until toggled).

## GitHub Alerts

Use standard GitHub Alert syntax for callouts — Superset renders each type with a single colored CSS-mask icon, matching left border, and bold type-colored title while keeping body text normal weight and neutral color:

```markdown
> [!NOTE]
> Background context or helpful reminder.

> [!TIP]
> Shortcut or workflow suggestion.

> [!IMPORTANT]
> Required invariant or prerequisite.

> [!WARNING]
> Potential pitfall or contrast/compatibility caveat.

> [!CAUTION]
> Risky action with data loss or irreversible impact.
```

## Tables, Code & Tree Blocks

- Align numeric columns right (`---:`) so `tabular-nums` lines up cleanly.
- Keep table cells free of stray vertical box hacks; Superset wraps every table in a full-width rounded hairline container with a soft header fill, symmetric cell padding, clean `code` pills, and horizontal scrolling for wide tables.
- Always specify a language on fenced code blocks (e.g. `` ```ts ``, `` ```bash ``, `` ```json ``) so the bold blue language badge displays flush against the top-right corner border.
- Use `` ```tree `` fenced blocks for directory structures (trailing `/` highlights directories; `# comment` renders muted italic).

## Reference Sample

See [references/README.todo](references/README.todo) for a complete `README.todo` example covering `# TODO`, `h1`–`h6` highlight tiers, all 5 GitHub Alerts, pure `>` blockquotes, `[P0]`/`[P1]`/`[P2]` badges, 3-level foldable nested checklists, external links, rounded tables, code blocks with corner language badges, `tree` blocks, `.png`/`.svg` images with captions, non-example/edge cases, and `## Archive`.

## Editing Checklist

Before finishing any edit to a `.todo` file:

1. Confirm `# TODO` remains the first heading (if it already was).
2. Confirm every new or edited task line keeps `- [ ] [Px] ...` order (priority before type tag).
3. Confirm half-width punctuation in prose and untouched literals inside code/URLs.
4. Confirm existing items in `## Archive` were not altered or reordered.
5. Confirm fenced code blocks carry a language tag and numeric table columns use `---:`.
