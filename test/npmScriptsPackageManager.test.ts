import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
    buildRunCommand,
    buildTerminalLine,
    collectLockfiles,
    detectPackageManager,
} from "../src/npmScripts/packageManager";

describe("detectPackageManager", () => {
    it("prefers packageManager field over lockfiles", () => {
        expect(
            detectPackageManager("pnpm@12.4.1", [new Set(["package-lock.json"])])
        ).toBe("pnpm");
    });

    it("falls back to nearest lockfile from packageDir up to root", () => {
        expect(
            detectPackageManager(undefined, [
                new Set(["yarn.lock"]),
                new Set(["pnpm-lock.yaml"]),
            ])
        ).toBe("yarn");
        expect(
            detectPackageManager(undefined, [
                new Set(),
                new Set(["pnpm-lock.yaml"]),
            ])
        ).toBe("pnpm");
    });

    it("defaults to npm when neither field nor lockfile is present", () => {
        expect(detectPackageManager(undefined, [new Set()])).toBe("npm");
    });
});

describe("collectLockfiles", () => {
    const tempDirs: string[] = [];

    afterEach(async () => {
        await Promise.all(
            tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
        );
    });

    it("collects lockfiles from packageDir up to workspace root", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "npm-scripts-pm-"));
        tempDirs.push(root);
        const sub = path.join(root, "apps", "web");
        await mkdir(sub, { recursive: true });
        await writeFile(path.join(root, "pnpm-lock.yaml"), "");
        await writeFile(path.join(sub, "yarn.lock"), "");

        const sets = await collectLockfiles(sub, root);
        expect(sets.map((s) => [...s])).toEqual([["yarn.lock"], [], ["pnpm-lock.yaml"]]);
    });
});

describe("command formatting", () => {
    it("builds run command and quotes script name and cwd", () => {
        expect(buildRunCommand("pnpm", "test:watch")).toBe("pnpm run 'test:watch'");
        expect(buildTerminalLine("/tmp/my 'app'", "npm", "dev")).toBe(
            "cd '/tmp/my '\\''app'\\''' && npm run 'dev'"
        );
    });
});
