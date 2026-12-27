// Formatting helpers used by the Sessions Tree View rows and tooltips.
// Markdown rendering itself is delegated to `sessiond summarize <path>`.

export function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatStamp(iso: string): string {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return iso || "—";
    return new Date(ms).toISOString().replace("T", " ").slice(0, 16);
}

/** "2h ago" style relative age, used by both the tree row and tooltips. */
export function formatAge(fromMs: number, nowMs: number): string {
    const diff = Math.max(0, nowMs - fromMs);
    const min = Math.floor(diff / 60_000);
    if (min < 1) return "just now";
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    const day = Math.floor(hr / 24);
    return day === 1 ? "yesterday" : `${day}d ago`;
}
