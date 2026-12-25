// Pure helper for cycling a Markdown task line's leading priority tag
// (`[P0]` -> `[P1]` -> `[P2]` -> `[P3]` -> `[P4]` -> `[P0]`).
// Ignores fenced code blocks so code examples never shift task indices.

export const PRIORITY_CYCLE = ["P0", "P1", "P2", "P3", "P4"] as const;
export type TodoPriority = (typeof PRIORITY_CYCLE)[number];

const FENCE_RE = /^```|^~~~/;
const PRIORITY_TASK_LINE_RE =
    /^(\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s+)\[(P[0-4])\]((?:\s|$).*)$/;

export function nextPriority(current: TodoPriority): TodoPriority {
    const idx = PRIORITY_CYCLE.indexOf(current);
    return PRIORITY_CYCLE[(idx + 1) % PRIORITY_CYCLE.length]!;
}

export interface CyclePriorityResult {
    readonly updated: string;
    readonly lineIndex: number;
    readonly startCol: number;
    readonly endCol: number;
    readonly prevPriority: TodoPriority;
    readonly nextPriority: TodoPriority;
}

/**
 * Locate the Nth priority-bearing task line (0-based, outside fenced code
 * blocks) and cycle its `[Px]` tag. When `expectedPriority` is supplied and
 * does not match the line on disk, returns `undefined` instead of editing the
 * wrong task.
 */
export function cycleTaskPriorityInMarkdown(
    markdown: string,
    taskIndex: number,
    expectedPriority?: string
): CyclePriorityResult | undefined {
    if (!Number.isInteger(taskIndex) || taskIndex < 0) {
        return undefined;
    }

    const eol = markdown.includes("\r\n") ? "\r\n" : "\n";
    const lines = markdown.split(/\r?\n/);
    let inFence = false;
    let seen = 0;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (FENCE_RE.test(line.trim())) {
            inFence = !inFence;
            continue;
        }
        if (inFence) continue;

        const match = line.match(PRIORITY_TASK_LINE_RE);
        if (!match) continue;

        if (seen !== taskIndex) {
            seen++;
            continue;
        }

        const prefix = match[1]!;
        const prev = match[2] as TodoPriority;
        const suffix = match[3]!;
        if (expectedPriority && prev !== expectedPriority) {
            return undefined;
        }
        const next = nextPriority(prev);
        lines[i] = `${prefix}[${next}]${suffix}`;
        return {
            updated: lines.join(eol),
            lineIndex: i,
            startCol: prefix.length,
            endCol: prefix.length + prev.length + 2,
            prevPriority: prev,
            nextPriority: next,
        };
    }

    return undefined;
}
