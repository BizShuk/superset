---
name: todo-review
description: >
    Use when asked to review, sort, prioritize, triage, re-organize, create,
    edit, or style a `.todo` file such as README.todo. Combines Sort (P0–P4
    priority rubric, 8 canonical types, section taxonomy, Archive & docs/specs
    migration) and Style (document hierarchy, task grammar, GitHub Alerts,
    tables, code/tree blocks, and Superset TODO Preview conventions). Triggers
    only for files with the `.todo` extension.
version: "2.1.0"
allowed-tools: Read, Edit, Write, Glob, Grep, Bash
user-invocable: true
disable-model-invocation: true
effort: medium
context: fork
metadata:
    source: https://github.com/BizShuk/superset
    type: technique
    platforms: [macos, linux]
---

# TODO Review

## Overview

Unified guide for sorting and styling `.todo` files (conventionally `README.todo` at the repo root) across two sections:

- `Sort` — sort and organize tasks with feature detail (P0–P4 priority, 8 canonical types, domain grouping, Archive, and `docs/specs/` migration).
- `Style` — make every task clear and obvious to understand at a glance (document hierarchy, task line grammar, visual badges/icons, plan `Brief`, alerts, tables, and code/tree formatting).

Core principle: `a .todo file is a parsed format, not prose`. Format-correctness is non-negotiable.

Scope guard — `.todo` only. This skill operates exclusively on files whose name ends in `.todo`. If the target is a `.md`, `.markdown`, or any other extension, STOP and tell the user this skill only handles `.todo` files — do not touch it, even if it contains a checkbox/TODO list. A `README.md` is never in scope; `README.todo` is.

## When to Use

- Sort mode: "review / sort / triage / re-prioritize the todo list", "todo-review", "review README.todo", "organize README.todo", "what should I work on next", after a planning sweep added untagged items, or when sections are date-stamped sweeps (`### Iteration 4 …`).
- Style mode: adding, editing, checking off, or formatting tasks, notes, tables, code/tree blocks, images, or GitHub Alerts inside `README.todo` or `*.todo`.

Do NOT use for: any file that is not `.todo` (e.g. `README.md`, `*.markdown` — out of scope, leave untouched), or editing `plans/` specs directly.

## Sort

Sort and organize tasks with feature detail — reading linked `plans/` docs when a task is thin so priorities, types, and domain sections reflect real feature scope rather than guesswork.

### Workflow

0. `Check the extension first.` Confirm the target file ends in `.todo`. If not, stop — this skill does not apply (see Scope guard above).
1. `Read the whole file` — every item, in every section, including `## Archive` and `## Plans`. Sorting a subset produces wrong priorities (you can't rank what you didn't read).
2. `Open referenced plans when ambiguous.` Items link `— see [plans/…md]`. If a one-line item is too thin to score, read its plan before assigning priority. Don't invent value the plan contradicts.
3. `Score and classify each unchecked item`: assign BOTH a priority (`P0/P1/P2/P3/P4`, see Priority rubric) AND a canonical type (`[feature]`/`[bug]`/`[ui]`/`[perf]`/`[refactor]`/`[docs]`/`[test]`/`[chore]`) in that exact order (`[Px]` first, `[type]` second).
4. `Re-home unchecked items into feature-domain sections` (see Section taxonomy). Within each section order `P0 → P1 → P2 → P3 → P4`.
5. `Move completed items into ## Archive and migrate finished plans.`
   - Collect all completed `[x]` items outside `## Archive` and append them to `## Archive`. Existing entries inside `## Archive` remain untouched in their original order (never reorder, delete, edit, or re-prioritize existing archived items).
   - Inspect any implementation plans in `plans/` referenced by completed items (e.g. `— see [plans/YYYY-MM-DD-topic.md](plans/YYYY-MM-DD-topic.md)`). Check whether all tasks corresponding to that plan are completed.
   - For every fully completed plan:
     1. Move the plan file: `git mv plans/<file>.md docs/specs/<file>.md` (or `mv` if untracked), preserving the `YYYY-MM-DD-<topic>.md` filename.
     2. Update references in the `.todo` file from `plans/<file>.md` to `docs/specs/<file>.md` (in the archived item line and across `## Plans` or `## Archive`).
     3. Remove or transition links to finished plans out of `## Plans`.
6. `Apply changes to the working tree only — do not commit.` Write the sorted file directly with the edit tools and stage plan moves with `git mv`. Never run `git commit` / `git push`; leave all changes in the working tree / staging area for the user to review.
7. `Report the diff in prose`: what moved, what was completed and archived, what plans were migrated to `docs/specs/`, what was re-prioritized and the lens that drove it, and what you couldn't decide. Then, as a final list, surface any valuable item currently sitting in `## Archive` (see Archive surfacing) — list it, do not move it.

### Priority rubric

Rate each unchecked item on three lenses, then combine. Score the *item as written*, not the feature you wish it were.

| Lens | High signal | Low signal |
| --- | --- | --- |
| Business (B) | Gates a release; blocks adoption; correctness bug users hit | Cosmetic; internal-only nicety |
| UX (U) | Removes daily friction; improves discoverability of an existing surface | Edge-case convenience; power-user-only |
| System (S) | Foundation many other items depend on; stability/maintainability debt | Isolated; touches one file; no dependents |

Combine:

- `P0` — any lens `High` AND (blocks shipping, or is a correctness/lifecycle bug, or is a foundation ≥2 other items depend on). Unchecked bug-style items with no tag (e.g. a parsing error) default to `at least P1, usually P0`.
- `P1` — clear value, ≥1 lens High/Med, should land soon, though nothing is hard-blocked waiting on it.
- `P2` — solid planned work, balanced effort vs reach; default bucket for normal `[feature]` or domain enhancements.
- `P3` — low urgency polish or nice-to-have; most routine `[chore]` / `[refactor]` / `[docs]` / `[test]` improvements land here (unless they unblock a release — see the dependency override).
- `P4` — backlog / someday / speculative ideas with no current schedule.

Dependency override: if item A is a prerequisite for B/C/D, A inherits the `max` priority of its dependents. A `chore` that unblocks a release (CI, packaging) is business-High even though it's "just a chore".

When two items tie, the one with more dependents or a written plan ranks first.

### Section taxonomy

Derive the section names from the target codebase, never from a fixed list. Inspect the repo's feature directories — whatever the project uses as its unit of feature code (`src/<feature>/`, `cmd/<feature>/`, `plugins/<feature>/`, `internal/<domain>/`, a monorepo's `packages/<name>/`) — and name one section per domain that actually has items. A domain with no items gets no section.

The resulting shape is always:

```tree
<name>.todo
├── # TODO              # document title (gate for Superset TODO Preview)
├── ### Misc / Bugs     # standalone user-facing tasks/bugs too small for an h2 (omit when empty)
├── ## <Feature domain> # one section per feature directory with a full feature / multi-item scope
├── ## <Feature domain>
├── ## Architecture     # ALL non-functional work — chore, refactor, build/packaging, CI, deps, docs, tooling, tests, perf infra, baseline
├── ## Plans            # links to active plans/ implementation docs (completed plans moved to docs/specs/)
└── ## Archive          # completed [x] items & historical entries; existing entries preserved
```

Only `### Misc / Bugs`, `## Architecture`, `## Plans` and `## Archive` are fixed; every other `##` heading comes from the codebase in front of you. A section name must name a feature or concern, never a date or sweep number. Omit `### Misc / Bugs` when there are no standalone functional items.

Routing uses two axes — functional vs non-functional, then full feature vs standalone:

- Non-functional → `## Architecture`. Everything that is not a user-facing feature, regardless of size or which feature's code it touches: `[chore]`, `[refactor]`, `[docs]`, `[test]` (infrastructure/harness work), build/packaging, CI/CD, dependencies, version baselines, tooling, and structural work.
- Functional, standalone → `### Misc / Bugs` (between `# TODO` and the first `##`). Single user-facing tasks, `[bug]` runtime fixes, `[ui]` tweaks, or isolated `[perf]` fixes too small to warrant an `h2` feature section (typically without a `plans/` doc). Promote items into a `## <Feature domain>` section once several items share the same domain/theme or gain a `plans/` doc.
- Functional, full feature → `## <Feature domain>`. Complete features, multi-item domains, or items tied to an active `plans/` doc (`[feature]`, plus domain-scoped `[bug]`, `[ui]`, `[perf]`, or acceptance `[test]` items belonging to that feature). If a feature item fits two domains, file it under the one whose code it changes most.

Two-question test:

1. "Does completing this change what the user can do or observe?" No → `## Architecture`.
2. Yes → "Is it a full feature (multi-item domain or backed by a `plans/` doc)?" Yes → `## <Feature domain>` (`h2`); No → `### Misc / Bugs` (`h3`).

### Archive surfacing

`## Archive` stores completed tasks and historical backlog items. During a sort, newly completed items (`- [x]`) are appended to this section, while existing archived entries remain untouched. After rewriting the file, scan Archive once and surface — in the final response only, not in the file — any item that scores `P0`/`P1` under the Priority rubric (e.g. a `[feature]` with a written plan, or a still-unchecked `[ ]` parked there). For each, give: the item text, the lens that makes it valuable, and the priority it would earn if revived. Do not move or edit it; the user decides whether to pull it out.

### Common mistakes

| Mistake | Fix |
| --- | --- |
| Priority tag placed after `[feature]` | Tag goes first: `[P0] [feature]`, the parser won't read it otherwise |
| Leaving a task missing `[Px]` or `[type]` | Every actionable task requires `[Px]` first and one canonical `[type]` second |
| Sorting only the visible/top items | Read the entire file first; priorities are relative across all items |
| Keeping `### Iteration N (date sweep)` headings | Re-theme to feature domains |
| Filing a chore/CI/docs/refactor item under a feature section or `### Misc / Bugs` | All non-functional work → `## Architecture`; ask "does it change what the user can do?" first |
| Opening an `h2` for a single small task/bug (or putting it in `## Architecture`) | Standalone functional task/bug → `### Misc / Bugs` between `# TODO` and the first `h2` |
| Guessing priority from the title | Open the linked plan when the item is thin |
| Assigning P0 to everything urgent-sounding | P0 is reserved: High lens + blocking/bug/foundation |
| Leaving completed `[x]` items in active sections | Move completed `[x]` items to `## Archive` |
| Deleting or re-ordering existing `## Archive` items | Preserve existing archive entries as-is; only append newly completed items |
| Leaving completed plans in `plans/` | Move completed plan files to `docs/specs/` and update references in `.todo` to `docs/specs/` |
| Moving plans with pending items | Only move a plan to `docs/specs/` when all associated tasks are completed `[x]` |
| Committing the sorted file | Apply to the working tree only; never `git commit`/`push` |
| Dropping `— see [link]` references when moving | Move the whole line verbatim, links intact |

### Output language

Match the target repo's existing `.todo` and docs. When they are written in Traditional Chinese, write new section names and the change summary the same way, with the English term in round brackets where natural (e.g. `## 排程 (Scheduler)`); when they are in English, stay in English. Use `backtick` rather than bold for highlight. Item text itself is preserved as written.

## Style

Make every task clear and obvious to understand at a glance — combining crisp task grammar, color-coded priority badges, type icons, collapsible plan briefs, and clean visual hierarchy in Superset's Markdown and `TODO Preview` panels.

### Document structure

Start every `README.todo` with a single top-level `# TODO` heading — Superset's `todoPreview` plugin uses `# TODO` as the gate to enable collapsible sections, priority badges, type icons, and plan brief expansion.

```markdown
# TODO

### Misc / Bugs

- [ ] [P0] [bug] Standalone runtime fix or small UX tweak

## <Feature Domain>

- [ ] [P0] [feature] Short actionable title — see [plans/YYYY-MM-DD-topic.md](plans/YYYY-MM-DD-topic.md)

## Architecture

## Plans

- [plans/sample-plan.md](plans/sample-plan.md)

## Archive
```

- Leave one blank line between headings and content blocks.
- Keep `## Archive` last so `Hide done` hides it cleanly when toggled on.
- Place `### Misc / Bugs` between `# TODO` and the first `h2` for standalone user-facing tasks/bugs too small to warrant an `h2` (omit when empty). Non-functional work (`[chore]`, `[refactor]`, `[docs]`, `[test]` infra, CI, tooling, deps) always goes under `## Architecture` regardless of size.
- Use heading levels strictly for hierarchy (Superset styles each level distinctly; sub-headings align flush left and fold hierarchically with their parent):
  - `h1`: Document title only (`# TODO`), full-width highlight band (includes fold chevron).
  - `h2`: Complete feature/domain sections (plus fixed `## Architecture`, `## Plans`, `## Archive`), full-width band starting at the heading text edge.
  - `h3`: Either `### Misc / Bugs` between `# TODO` and the first `h2`, or sub-sections inside a domain; text-width highlight band.
  - `h4`–`h6`: Minor grouping labels, foreground color only (no background fill).

### Task line format

Canonical grammar:

```markdown
- [ ] [P0] [feature] Concise description — see [plans/2026-08-06-refresh.md](plans/2026-08-06-refresh.md)
```

- Every actionable task line MUST carry `[Px]` first and a canonical `[type]` tag second (`- [ ] [P1] [feature] ...`). Neither tag may be omitted, and `[type]` must never precede `[Px]`.
- Only `P0`, `P1`, `P2`, `P3`, and `P4` are valid priority tags (`P0` red, `P1` amber, `P2` blue, `P3` teal, `P4` slate). No `P5`, no bare numbers.
- Keep `[P0]`–`[P4]` and `[type]` tags outside inline backticks and outside Markdown link text so the preview transforms them.
- Preserve checkbox state (`[ ]` vs `[x]`) exactly unless the user asked to toggle it.
- Links pointing to local `**plans/*.md` files automatically display the plan's first `# H1` heading as the link text in `TODO Preview`, with the brief text between that H1 and the next heading rendered on the next line as a collapsed `<details>` sub-detail (`Brief`, `4px` top padding, no border) that can be unfolded. Standard `<details>` blocks keep their top/bottom borders and default padding.
- Canonical `[type]` tags (strictly lowercase; Superset preview replaces the bracketed text with a compact colored icon carrying the type name as `title` / `aria-label`):
  - `[feature]` — new user-facing capability
  - `[bug]` — runtime bug or defect fix
  - `[ui]` — visual, layout, CSS, or UX tweak
  - `[perf]` — performance, latency, or resource improvement
  - `[refactor]` — code structure change with behavior unchanged
  - `[docs]` — documentation, specs, README, or skills
  - `[test]` — unit, integration, or acceptance test coverage
  - `[chore]` — build, CI, packaging, dependencies, or config
- Indent nested sub-tasks cleanly (2 or 4 spaces consistently). Superset renders subtle vertical guide lines and pure-CSS fold chevrons on every item owning a nested `ul` / `ol`.
- Fully completed checkbox items (`[x]` with no unchecked child tasks) visually auto-sort to the bottom of their list while preserving source order within each group.

### Prose, punctuation & inline elements

- Prefer half-width punctuation (`.` `,` `;` `:` `?` `!` `"` `'` `()` `<>` `~` `-`). Superset's preview normalizes full-width CJK punctuation to half-width automatically in prose, leaving code blocks, inline `code`, HTML, and URLs untouched.
- Keep paragraphs concise and focused; line height (`1.72`) and reading measure (`min(860px, 72ch)`) handle mixed CJK + English spacing.
- Wrap identifiers, commands, paths, and config keys in inline backticks (e.g. `` `README.todo` ``, `` `superset.sessions.maxAgeDays` ``).
- Wrap keyboard shortcuts in `<kbd>` tags (e.g. `<kbd>Cmd</kbd> + <kbd>Shift</kbd> + <kbd>V</kbd>`).
- External `http://` / `https://` links automatically get a subtle `↗` suffix; local relative links stay plain.
- Use local relative image paths (`.png`, `.jpg`, `.webp`, `.svg`) rather than `data:image/svg+xml` URIs — VS Code's Markdown sanitizer blocks SVG data URIs. Both the editor preview and the Secondary Side Bar `TODO Preview` panel resolve sibling image files.
- Place an italicized single-line caption immediately after an image paragraph to style it as a muted figure caption.
- Use `~~text~~` for softly muted strikethrough notes.
- Pure `>` blockquotes (without `[!TYPE]`) render with a soft grey background (nested quotes step lighter) without affecting GitHub Alerts.
- Wrap standalone callout/note cards in `<article>` (with optional `<header>` and `<footer>`) for rounded hairline framing.
- The `TODO Preview` View Title provides `Hide done`, `Fold all`, `Switch Theme` (warm pale-yellow light paper theme vs dark), `No Wrap` / `Wrap`, and `Select File`.

### GitHub Alerts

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

### Tables, code & tree blocks

- Align numeric columns right (`---:`) so `tabular-nums` lines up cleanly.
- Keep table cells free of stray vertical box hacks; Superset wraps every table in a full-width rounded hairline container with a soft header fill, symmetric cell padding, clean `code` pills, and horizontal scrolling for wide tables.
- Always specify a language on fenced code blocks (e.g. `` ```ts ``, `` ```bash ``, `` ```json ``) so the bold blue language badge displays flush against the top-right corner border.
- Use `` ```tree `` fenced blocks for directory structures (trailing `/` highlights directories; `# comment` renders muted italic).

### Reference sample

See [references/README.todo](references/README.todo) (and [references/plans/sample-plan.md](references/plans/sample-plan.md)) for a complete `README.todo` example with an independent heading for every sample category: `Misc / Bugs`, `Manual Switch & Keyboard` (`s` / `p` / `t` / `d` / `Archive Done`), `Priorities & Types` (`P0`–`P4` and all 8 type icons), GitHub Alerts, blockquotes, 3-level nested checklists (including checked-parent-with-unchecked-child, strikethrough tasks, and local vs external links), ordered/mixed nested lists, inline formatting (`<mark>`, `<sup>`, `<sub>`, `---`), `<article>` card, tables, wide tables, code/tree blocks, `h4`–`h6` heading levels, standard `<details>`, local plan link `Brief`, `.png`/`.svg` images with captions, punctuation normalization, edge/non-examples, empty section, `Plans`, and `Archive`.

### Editing checklist

Before finishing any edit to a `.todo` file:

1. Confirm `# TODO` remains the first heading (if it already was).
2. Confirm every new or edited task line carries BOTH `[Px]` (`P0`–`P4`) first and a canonical `[type]` second (`- [ ] [Px] [type] ...`).
3. Confirm half-width punctuation in prose and untouched literals inside code/URLs.
4. Confirm existing items in `## Archive` were not altered or reordered.
5. Confirm fenced code blocks carry a language tag and numeric table columns use `---:`.
