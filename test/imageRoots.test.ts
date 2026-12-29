import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveSymlinkedImageRoots } from "../src/todoPreview/imageRoots";

describe("resolveSymlinkedImageRoots", () => {
    let base: string;
    let workspace: string;
    let external: string;

    beforeEach(async () => {
        base = await realpath(await mkdtemp(path.join(tmpdir(), "image-roots-")));
        workspace = path.join(base, "workspace");
        external = path.join(base, "external");
        await mkdir(path.join(external, "assets"), { recursive: true });
        await mkdir(workspace);
        await writeFile(path.join(external, "assets", "a.jpg"), "x");
        await writeFile(path.join(workspace, "local.jpg"), "x");
        await symlink(external, path.join(workspace, "linked"));
    });

    afterEach(async () => {
        await rm(base, { recursive: true, force: true });
    });

    it("adds the real folder of an image behind a workspace symlink", async () => {
        const image = path.join(workspace, "linked", "assets", "a.jpg");
        expect(await resolveSymlinkedImageRoots([image, image], [workspace])).toEqual([
            path.join(external, "assets"),
        ]);
    });

    it("adds nothing for regular, missing, or out-of-root images", async () => {
        expect(
            await resolveSymlinkedImageRoots(
                [
                    path.join(workspace, "local.jpg"),
                    path.join(workspace, "missing.jpg"),
                    path.join(external, "assets", "a.jpg"),
                ],
                [workspace]
            )
        ).toEqual([]);
    });
});
