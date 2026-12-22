// diskUsage/projectSize — recursive size that skips symbolic links.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    measureProjectSize,
    renderProjectSize,
    renderProjectSizeError,
} from "../src/diskUsage/projectSize";

let root: string;
let outside: string;

beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "superset-project-size-"));
    outside = await mkdtemp(join(tmpdir(), "superset-project-outside-"));
});

afterEach(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
});

describe("measureProjectSize", () => {
    it("sums nested regular files and ignores symbolic links", async () => {
        await writeFile(join(root, "a.txt"), "x".repeat(100));
        await mkdir(join(root, "sub", "deep"), { recursive: true });
        await writeFile(join(root, "sub", "b.txt"), "x".repeat(20));
        await writeFile(join(root, "sub", "deep", "c.txt"), "x".repeat(3));
        await writeFile(join(outside, "big.bin"), "x".repeat(10_000));
        await symlink(join(outside, "big.bin"), join(root, "file-link"));
        await symlink(outside, join(root, "dir-link"));
        await symlink(root, join(root, "sub", "loop"));

        expect(await measureProjectSize(root)).toEqual({
            bytes: 123,
            files: 3,
            skipped: 0,
        });
    });

    it("rejects when the root itself cannot be read", async () => {
        await expect(measureProjectSize(join(root, "missing"))).rejects.toThrow();
    });
});

describe("renderProjectSize", () => {
    it("renders compact text and a tooltip with the file count", () => {
        const render = renderProjectSize("/ws", { bytes: 2048, files: 1500, skipped: 2 });
        expect(render.text).toBe("$(folder) 2.00 KiB");
        expect(render.tooltip).toContain("Files: 1,500");
        expect(render.tooltip).toContain("Unreadable entries skipped: 2");
    });

    it("renders an error fallback", () => {
        expect(renderProjectSizeError("/ws", new Error("EACCES")).text).toBe("$(folder) —");
    });
});
