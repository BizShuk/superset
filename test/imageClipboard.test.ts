import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    buildClipboardCommandPlan,
    copyImageDualToClipboard,
    resolveImageToLocalFile,
} from "../src/todoPreview/imageClipboard";

const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64"
);

describe("buildClipboardCommandPlan", () => {
    it("builds a macOS osascript JXA plan writing both public.png and public.file-url", () => {
        const imgPath = "/tmp/my test 圖片.png";
        const plan = buildClipboardCommandPlan("darwin", imgPath);
        expect(plan.command).toBe("osascript");
        expect(plan.args[0]).toBe("-l");
        expect(plan.args[1]).toBe("JavaScript");
        expect(plan.args[2]).toBe("-e");
        const script = plan.args[3]!;
        expect(script).toContain("NSPasteboardTypePNG");
        expect(script).toContain("NSPasteboardTypeFileURL");
        expect(script).toContain("writeObjects");
        expect(script).not.toContain(imgPath);
        expect(plan.args[4]).toBe(imgPath);
    });

    it("builds a Windows PowerShell STA plan writing both PNG and CF_HDROP FileDropList", () => {
        const imgPath = "C:\\temp\\demo image.png";
        const plan = buildClipboardCommandPlan("win32", imgPath);
        expect(plan.command).toBe("powershell.exe");
        expect(plan.args).toContain("-STA");
        const script = plan.args[plan.args.length - 1]!;
        expect(script).toContain("SetData('PNG'");
        expect(script).toContain("SetFileDropList");
        expect(script).toContain("SUPERSET_IMG_PATH");
        expect(plan.env?.SUPERSET_IMG_PATH).toBe(imgPath);
    });

    it("throws on unsupported platforms", () => {
        expect(() =>
            buildClipboardCommandPlan("freebsd" as NodeJS.Platform, "/tmp/a.png")
        ).toThrow(/not supported/i);
    });
});

describe("resolveImageToLocalFile", () => {
    let dir: string;
    let cacheTmp: string;

    beforeEach(async () => {
        dir = await mkdtemp(path.join(tmpdir(), "superset-img-src-"));
        cacheTmp = await mkdtemp(path.join(tmpdir(), "superset-img-cache-"));
    });

    afterEach(async () => {
        await rm(dir, { recursive: true, force: true });
        await rm(cacheTmp, { recursive: true, force: true });
    });

    it("resolves relative paths, absolute paths, and file:// URLs with spaces/Unicode", async () => {
        const localFile = path.join(dir, "my pic 圖片.png");
        await writeFile(localFile, TINY_PNG);

        expect(
            await resolveImageToLocalFile("my%20pic%20%E5%9C%96%E7%89%87.png#top", dir)
        ).toBe(localFile);
        expect(await resolveImageToLocalFile(localFile, dir)).toBe(localFile);
        expect(
            await resolveImageToLocalFile(
                `${pathToFileURL(localFile).href}#frag`,
                dir
            )
        ).toBe(localFile);
    });

    it("persists remote http(s) images to the temp cache directory", async () => {
        const fetchFn = vi.fn(
            async () =>
                new Response(TINY_PNG, {
                    status: 200,
                    headers: { "content-type": "image/png" },
                })
        ) as unknown as typeof fetch;

        const saved = await resolveImageToLocalFile(
            "https://example.com/images/avatar?size=large",
            dir,
            { tmpDir: cacheTmp, fetchFn }
        );
        expect(saved.startsWith(cacheTmp)).toBe(true);
        expect(saved.endsWith("-avatar.png")).toBe(true);
        expect(await readFile(saved)).toEqual(TINY_PNG);
    });

    it("persists data: URLs to the temp cache directory", async () => {
        const dataUrl = `data:image/png;base64,${TINY_PNG.toString("base64")}`;
        const saved = await resolveImageToLocalFile(dataUrl, dir, {
            tmpDir: cacheTmp,
        });
        expect(saved.startsWith(cacheTmp)).toBe(true);
        expect(saved.endsWith(".png")).toBe(true);
        expect(await readFile(saved)).toEqual(TINY_PNG);
    });

    it("rejects missing files and non-OK HTTP responses", async () => {
        await expect(
            resolveImageToLocalFile("missing.png", dir)
        ).rejects.toThrow();

        const fetchFn = vi.fn(
            async () => new Response("nope", { status: 404, statusText: "Not Found" })
        ) as unknown as typeof fetch;
        await expect(
            resolveImageToLocalFile("https://example.com/missing.png", dir, {
                tmpDir: cacheTmp,
                fetchFn,
            })
        ).rejects.toThrow(/404/);
    });
});

describe("copyImageDualToClipboard", () => {
    it("resolves the image and invokes the platform clipboard plan", async () => {
        const dir = await mkdtemp(path.join(tmpdir(), "superset-img-copy-"));
        try {
            const imgPath = path.join(dir, "pic.png");
            await writeFile(imgPath, TINY_PNG);
            const execPlan = vi.fn(async () => {});
            const result = await copyImageDualToClipboard("pic.png", dir, {
                platform: "darwin",
                execPlan,
            });
            expect(result).toBe(imgPath);
            expect(execPlan).toHaveBeenCalledTimes(1);
            const plan = execPlan.mock.calls[0]![0];
            expect(plan.command).toBe("osascript");
            expect(plan.args[4]).toBe(imgPath);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});
