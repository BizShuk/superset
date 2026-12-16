import { describe, expect, it } from "vitest";
import {
    describeRunState,
    formatDuration,
    IDLE_STATE,
    reduceRunState,
} from "../src/npmScripts/runState";

describe("reduceRunState", () => {
    it("tracks launch -> executionStart -> executionEnd (success & failed)", () => {
        const s1 = reduceRunState(IDLE_STATE, { type: "launch", at: 1000 });
        expect(s1.phase).toBe("starting");

        const s2 = reduceRunState(s1, { type: "executionStart", at: 1500 });
        expect(s2.phase).toBe("running");

        const ok = reduceRunState(s2, {
            type: "executionEnd",
            at: 4500,
            exitCode: 0,
        });
        expect(ok.phase).toBe("success");
        expect(describeRunState(ok, 5000)).toBe("exit 0 · 3s");

        const fail = reduceRunState(s2, {
            type: "executionEnd",
            at: 4500,
            exitCode: 2,
        });
        expect(fail.phase).toBe("failed");
        expect(describeRunState(fail, 5000)).toBe("exit 2 · 3s");
    });

    it("marks stopped when execution ends after stopRequested", () => {
        let s = reduceRunState(IDLE_STATE, { type: "launch", at: 0 });
        s = reduceRunState(s, { type: "executionStart", at: 100 });
        s = reduceRunState(s, { type: "stopRequested" });
        s = reduceRunState(s, {
            type: "executionEnd",
            at: 2100,
            exitCode: 130,
        });
        expect(s.phase).toBe("stopped");
        expect(describeRunState(s, 3000)).toBe("stopped · 2s");
    });

    it("transitions starting -> unknown on timeout, and recovers on late executionStart", () => {
        let s = reduceRunState(IDLE_STATE, { type: "launch", at: 100 });
        s = reduceRunState(s, { type: "startTimeout" });
        expect(s.phase).toBe("unknown");
        expect(describeRunState(s, 5000)).toBe("running?");

        s = reduceRunState(s, { type: "executionStart", at: 5500 });
        expect(s.phase).toBe("running");
    });

    it("transitions active states to stopped on terminalClosed, leaving finished states intact", () => {
        let running = reduceRunState(IDLE_STATE, { type: "launch", at: 0 });
        running = reduceRunState(running, { type: "executionStart", at: 100 });
        const closed = reduceRunState(running, {
            type: "terminalClosed",
            at: 3100,
        });
        expect(closed.phase).toBe("stopped");

        const finished = reduceRunState(running, {
            type: "executionEnd",
            at: 2100,
            exitCode: 0,
        });
        expect(
            reduceRunState(finished, { type: "terminalClosed", at: 5000 })
        ).toBe(finished);
    });
});

describe("formatDuration", () => {
    it("formats seconds, minutes, and hours", () => {
        expect(formatDuration(9_500)).toBe("9s");
        expect(formatDuration(125_000)).toBe("2m");
        expect(formatDuration(3_720_000)).toBe("1h2m");
    });
});
