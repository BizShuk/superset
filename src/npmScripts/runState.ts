// Script 執行狀態機。純函式,不 import `vscode`。
//
// holding process (dev server、watch) 與一次性 script 走同一份狀態:沒結束就一直
// 是 `running`,結束時才依 exit code 判定。不分類 process 種類。

export type RunPhase =
    | "idle"
    | "starting"
    | "running"
    | "success"
    | "failed"
    | "stopped"
    | "unknown";

export interface RunState {
    readonly phase: RunPhase;
    readonly startedAt?: number;
    readonly endedAt?: number;
    readonly exitCode?: number;
    readonly stopRequested: boolean;
}

export type RunEvent =
    | { readonly type: "launch"; readonly at: number }
    | { readonly type: "executionStart"; readonly at: number }
    | {
          readonly type: "executionEnd";
          readonly at: number;
          readonly exitCode: number | undefined;
      }
    | { readonly type: "stopRequested" }
    | { readonly type: "startTimeout" }
    | { readonly type: "terminalClosed"; readonly at: number };

export const IDLE_STATE: RunState = { phase: "idle", stopRequested: false };

/** 正在執行 (含尚未確認) 的 phase:Run 只 reveal,Stop 可用。 */
export function isActive(phase: RunPhase): boolean {
    return phase === "starting" || phase === "running" || phase === "unknown";
}

export function reduceRunState(state: RunState, event: RunEvent): RunState {
    switch (event.type) {
        case "launch":
            return { phase: "starting", startedAt: event.at, stopRequested: false };
        case "executionStart":
            if (state.phase !== "starting" && state.phase !== "unknown") {
                return state;
            }
            return { ...state, phase: "running", startedAt: event.at };
        case "executionEnd": {
            if (!isActive(state.phase)) return state;
            const phase: RunPhase = state.stopRequested
                ? "stopped"
                : event.exitCode === 0
                  ? "success"
                  : "failed";
            return {
                ...state,
                phase,
                endedAt: event.at,
                exitCode: event.exitCode,
            };
        }
        case "stopRequested":
            return isActive(state.phase) ? { ...state, stopRequested: true } : state;
        case "startTimeout":
            return state.phase === "starting" ? { ...state, phase: "unknown" } : state;
        case "terminalClosed":
            return isActive(state.phase)
                ? { ...state, phase: "stopped", endedAt: event.at }
                : state;
    }
}

export function formatDuration(ms: number): string {
    const seconds = Math.max(0, Math.floor(ms / 1000));
    if (seconds < 60) return `${seconds}s`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    return `${hours}h${minutes % 60}m`;
}

/** Tree row description:狀態摘要,idle 時為空字串。 */
export function describeRunState(state: RunState, now: number): string {
    const elapsed = (end: number) =>
        state.startedAt === undefined ? "" : ` · ${formatDuration(end - state.startedAt)}`;
    switch (state.phase) {
        case "idle":
            return "";
        case "starting":
            return "starting";
        case "unknown":
            return "running?";
        case "running":
            return `running${elapsed(now)}`;
        case "success":
        case "failed":
            return `exit ${state.exitCode ?? "?"}${elapsed(state.endedAt ?? now)}`;
        case "stopped":
            return `stopped${elapsed(state.endedAt ?? now)}`;
    }
}
