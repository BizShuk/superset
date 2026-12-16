import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findPackageDirs, parsePackageJson, readPackage } from "../src/npmScripts/catalog";

describe("parsePackageJson", () => {
    it("parses name, packageManager, and string scripts", () => {
        const parsed = parsePackageJson(
            JSON.stringify({
                name: "superset",
                packageManager: "pnpm@12.4.1",
                scripts: {
                    dev: "tsc --watch",
                    test: "vitest run",
                    invalid: 123,
                },
            })
        );
        expect(parsed).toEqual({
            name: "superset",
            packageManager: "pnpm@12.4.1",
            scripts: [
                { name: "dev", body: "tsc --watch" },
                { name: "test", body: "vitest run" },
            ],
        });
    });

    it("returns undefined for malformed JSON or non-object root", () => {
        expect(parsePackageJson("{not-json")).toBeUndefined();
        expect(parsePackageJson("[]")).toBeUndefined();
        expect(parsePackageJson("null")).toBeUndefined();
    });
});

describe("findPackageDirs", () => {
    const tempDirs: string[] = [];

    afterEach(async () => {
        await Promise.all(
            tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
        );
    });

    it("finds root and nested packages while skipping node_modules, dot dirs, and out", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "npm-scripts-cat-"));
        tempDirs.push(root);

        await writeFile(path.join(root, "package.json"), "{}");
        await mkdir(path.join(root, "packages", "web"), { recursive: true });
        await writeFile(path.join(root, "packages", "web", "package.json"), "{}");
        await mkdir(path.join(root, "node_modules", "dep"), { recursive: true });
        await writeFile(path.join(root, "node_modules", "dep", "package.json"), "{}");
        await mkdir(path.join(root, ".git", "hooks"), { recursive: true });
        await writeFile(path.join(root, ".git", "package.json"), "{}");
        await mkdir(path.join(root, "out"), { recursive: true });
        await writeFile(path.join(root, "out", "package.json"), "{}");

        const dirs = await findPackageDirs(root);
        expect(dirs).toEqual([root, path.join(root, "packages", "web")]);
    });

    it("respects maxDepth", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "npm-scripts-depth-"));
        tempDirs.push(root);

        await mkdir(path.join(root, "a", "b", "c"), { recursive: true });
        await writeFile(path.join(root, "a", "b", "c", "package.json"), "{}");

        expect(await findPackageDirs(root, 2)).toEqual([]);
        expect(await findPackageDirs(root, 3)).toEqual([
            path.join(root, "a", "b", "c"),
        ]);
    });

    it("returns undefined from readPackage when missing", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "npm-scripts-missing-"));
        tempDirs.push(root);
        expect(await readPackage(root)).toBeUndefined();
    });
});
