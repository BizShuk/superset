import { describe, expect, it, vi } from "vitest";
import {
    resolveSessiondBinary,
    summarizeSessionWithCli,
} from "../src/sessions/summarize";

describe("summarizeSessionWithCli", () => {
    it("invokes sessiond summarize with the session path", async () => {
        const execFileFn = vi.fn(async () => "# Title\n");
        const out = await summarizeSessionWithCli("/tmp/session.jsonl", {
            binary: "/usr/local/bin/sessiond",
            execFileFn,
        });
        expect(out).toBe("# Title\n");
        expect(execFileFn).toHaveBeenCalledWith(
            "/usr/local/bin/sessiond",
            ["summarize", "/tmp/session.jsonl"],
            expect.objectContaining({ encoding: "utf8" })
        );
    });

    it("falls back to ~/.local/bin/sessiond when not on PATH", () => {
        const resolved = resolveSessiondBinary(
            "/usr/bin:/bin",
            "/Users/demo",
            (p) => p === "/Users/demo/.local/bin/sessiond"
        );
        expect(resolved).toBe("/Users/demo/.local/bin/sessiond");
    });

    it("propagates CLI errors", async () => {
        const execFileFn = vi.fn(async () => {
            throw new Error("sessiond summarize failed: not found");
        });
        await expect(
            summarizeSessionWithCli("/missing", {
                binary: "sessiond",
                execFileFn,
            })
        ).rejects.toThrow("not found");
    });
});
