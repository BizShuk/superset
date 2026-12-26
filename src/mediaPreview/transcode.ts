import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { ensureCacheDir, fileExistsNonEmpty } from "./cache";

export const SIPS_PATH = "/usr/bin/sips";
export const SIPS_TIMEOUT_MS = 15_000;
export const FFMPEG_IMAGE_TIMEOUT_MS = 30_000;
export const FFMPEG_VIDEO_TIMEOUT_MS = 120_000;
export const DEFAULT_MAX_CONCURRENCY = 2;

export type Mp4TranscodeMode = "audio-only" | "full";

export type ExecFileFn = (
    file: string,
    args: readonly string[],
    options: { timeout: number; signal?: AbortSignal }
) => Promise<{ stderr?: string }>;

export interface TranscodeOptions {
    readonly platform?: NodeJS.Platform;
    readonly sipsPath?: string;
    readonly ffmpegPath?: string;
    readonly sipsTimeoutMs?: number;
    readonly ffmpegTimeoutMs?: number;
    readonly signal?: AbortSignal;
    readonly execFileFn?: ExecFileFn;
}

export class MissingToolError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "MissingToolError";
    }
}

const defaultExecFile: ExecFileFn = (file, args, options) =>
    new Promise((resolve, reject) => {
        execFile(
            file,
            [...args],
            {
                timeout: options.timeout,
                signal: options.signal,
                maxBuffer: 2 * 1024 * 1024,
            },
            (err, _stdout, stderr) => {
                if (err) {
                    const enriched = err as Error & { stderr?: string };
                    enriched.stderr = stderr;
                    reject(enriched);
                    return;
                }
                resolve({ stderr });
            }
        );
    });

function isAbortError(err: unknown): boolean {
    if (!err || typeof err !== "object") {
        return false;
    }
    const candidate = err as { name?: string; code?: string };
    return (
        candidate.name === "AbortError" || candidate.code === "ABORT_ERR"
    );
}

function isMissingBinaryError(err: unknown): boolean {
    return (
        Boolean(err) &&
        typeof err === "object" &&
        (err as { code?: string }).code === "ENOENT"
    );
}

function stderrTail(err: unknown): string {
    const raw =
        err && typeof err === "object"
            ? (err as { stderr?: unknown; message?: unknown }).stderr ??
              (err as { message?: unknown }).message
            : err;
    if (typeof raw !== "string") {
        return String(raw ?? "Unknown conversion error");
    }
    const lines = raw
        .trim()
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    return lines.slice(-3).join(" | ") || "Conversion failed";
}

function makeAbortError(): Error {
    const err = new Error("Media conversion aborted");
    err.name = "AbortError";
    return err;
}

class ConcurrencyLimiter {
    private active = 0;
    private queue: Array<() => void> = [];

    constructor(private readonly max: number) {}

    async run<T>(task: () => Promise<T>): Promise<T> {
        if (this.active >= this.max) {
            await new Promise<void>((resolve) => {
                this.queue.push(resolve);
            });
        }
        this.active += 1;
        try {
            return await task();
        } finally {
            this.active -= 1;
            const next = this.queue.shift();
            if (next) {
                next();
            }
        }
    }
}

interface InFlightJob {
    readonly promise: Promise<void>;
    readonly controller: AbortController;
    subscribers: number;
}

interface CandidateAttempt {
    readonly file: string;
    readonly args: readonly string[];
    readonly timeout: number;
    readonly label: string;
    readonly missingMessage: string;
}

export class MediaTranscoder {
    private readonly inFlight = new Map<string, InFlightJob>();
    private readonly limiter: ConcurrencyLimiter;
    private tmpCounter = 0;

    constructor(maxConcurrency: number = DEFAULT_MAX_CONCURRENCY) {
        this.limiter = new ConcurrencyLimiter(Math.max(1, maxConcurrency));
    }

    /**
     * Converts `srcPath` (HEIC) to a JPEG file at `dstPath` atomically.
     */
    convertHeicToJpeg(
        srcPath: string,
        dstPath: string,
        options: TranscodeOptions = {}
    ): Promise<void> {
        const platform = options.platform ?? process.platform;
        const sipsPath = options.sipsPath ?? SIPS_PATH;
        const ffmpegPath = options.ffmpegPath ?? "ffmpeg";
        const sipsTimeoutMs = options.sipsTimeoutMs ?? SIPS_TIMEOUT_MS;
        const ffmpegTimeoutMs =
            options.ffmpegTimeoutMs ?? FFMPEG_IMAGE_TIMEOUT_MS;

        return this.enqueue(dstPath, ".jpg", options, (tmpPath) => {
            const attempts: CandidateAttempt[] = [];
            if (platform === "darwin") {
                attempts.push({
                    file: sipsPath,
                    args: [
                        "-s",
                        "format",
                        "jpeg",
                        "-s",
                        "formatOptions",
                        "85",
                        srcPath,
                        "--out",
                        tmpPath,
                    ],
                    timeout: sipsTimeoutMs,
                    label: "sips",
                    missingMessage: `sips not found at ${sipsPath}`,
                });
            }
            attempts.push({
                file: ffmpegPath,
                args: [
                    "-y",
                    "-loglevel",
                    "error",
                    "-nostdin",
                    "-i",
                    srcPath,
                    "-frames:v",
                    "1",
                    "-q:v",
                    "2",
                    tmpPath,
                ],
                timeout: ffmpegTimeoutMs,
                label: "ffmpeg",
                missingMessage:
                    platform === "darwin"
                        ? "macOS built-in sips failed and ffmpeg is not installed (brew install ffmpeg)."
                        : "ffmpeg is required to decode HEIC outside macOS (install ffmpeg and ensure it is on PATH).",
            });
            return attempts;
        });
    }

    /**
     * Transcodes `srcPath` (MP4) into a Webview-compatible MP4 (H.264 + MP3)
     * atomically. `audio-only` copies the video stream untouched.
     */
    transcodeMp4(
        srcPath: string,
        dstPath: string,
        mode: Mp4TranscodeMode,
        options: TranscodeOptions = {}
    ): Promise<void> {
        const platform = options.platform ?? process.platform;
        const ffmpegPath = options.ffmpegPath ?? "ffmpeg";
        const timeout = options.ffmpegTimeoutMs ?? FFMPEG_VIDEO_TIMEOUT_MS;
        const missingMessage =
            platform === "darwin"
                ? "ffmpeg is not installed (brew install ffmpeg)."
                : "ffmpeg is required to transcode MP4 (install ffmpeg and ensure it is on PATH).";

        return this.enqueue(dstPath, ".mp4", options, (tmpPath) => {
            if (mode === "audio-only") {
                return [
                    {
                        file: ffmpegPath,
                        args: [
                            "-y",
                            "-loglevel",
                            "error",
                            "-nostdin",
                            "-i",
                            srcPath,
                            "-c:v",
                            "copy",
                            "-c:a",
                            "libmp3lame",
                            "-q:a",
                            "4",
                            "-movflags",
                            "+faststart",
                            tmpPath,
                        ],
                        timeout,
                        label: "ffmpeg",
                        missingMessage,
                    },
                ];
            }

            const scaleFilter = "scale='min(1280,trunc(iw/2)*2)':-2";
            const attempts: CandidateAttempt[] = [];
            if (platform === "darwin") {
                attempts.push({
                    file: ffmpegPath,
                    args: [
                        "-y",
                        "-loglevel",
                        "error",
                        "-nostdin",
                        "-i",
                        srcPath,
                        "-vf",
                        scaleFilter,
                        "-c:v",
                        "h264_videotoolbox",
                        "-b:v",
                        "2500k",
                        "-pix_fmt",
                        "yuv420p",
                        "-c:a",
                        "libmp3lame",
                        "-q:a",
                        "4",
                        "-movflags",
                        "+faststart",
                        tmpPath,
                    ],
                    timeout,
                    label: "ffmpeg (videotoolbox)",
                    missingMessage,
                });
            }
            attempts.push({
                file: ffmpegPath,
                args: [
                    "-y",
                    "-loglevel",
                    "error",
                    "-nostdin",
                    "-i",
                    srcPath,
                    "-vf",
                    scaleFilter,
                    "-c:v",
                    "libx264",
                    "-preset",
                    "veryfast",
                    "-crf",
                    "23",
                    "-pix_fmt",
                    "yuv420p",
                    "-c:a",
                    "libmp3lame",
                    "-q:a",
                    "4",
                    "-movflags",
                    "+faststart",
                    tmpPath,
                ],
                timeout,
                label: "ffmpeg (libx264)",
                missingMessage,
            });
            return attempts;
        });
    }

    /**
     * Concurrent requests for the same `dstPath` share one in-flight job; the
     * underlying process only aborts once every subscriber cancels.
     */
    private async enqueue(
        dstPath: string,
        tmpExt: string,
        options: TranscodeOptions,
        buildAttempts: (tmpPath: string) => CandidateAttempt[]
    ): Promise<void> {
        if (options.signal?.aborted) {
            throw makeAbortError();
        }
        let job = this.inFlight.get(dstPath);
        if (!job) {
            const controller = new AbortController();
            const created: InFlightJob = {
                controller,
                subscribers: 0,
                promise: this.limiter
                    .run(() =>
                        this.runAttempts(
                            dstPath,
                            tmpExt,
                            controller.signal,
                            options.execFileFn ?? defaultExecFile,
                            buildAttempts
                        )
                    )
                    .finally(() => {
                        if (this.inFlight.get(dstPath) === created) {
                            this.inFlight.delete(dstPath);
                        }
                    }),
            };
            this.inFlight.set(dstPath, created);
            job = created;
        }

        const activeJob = job;
        activeJob.subscribers += 1;
        const signal = options.signal;
        if (!signal) {
            try {
                await activeJob.promise;
            } finally {
                activeJob.subscribers -= 1;
            }
            return;
        }

        return new Promise<void>((resolve, reject) => {
            let settled = false;
            const onAbort = () => {
                if (settled) {
                    return;
                }
                settled = true;
                activeJob.subscribers -= 1;
                if (activeJob.subscribers <= 0) {
                    activeJob.controller.abort();
                }
                reject(makeAbortError());
            };
            signal.addEventListener("abort", onAbort, { once: true });
            activeJob.promise.then(
                () => {
                    signal.removeEventListener("abort", onAbort);
                    if (settled) {
                        return;
                    }
                    settled = true;
                    activeJob.subscribers -= 1;
                    resolve();
                },
                (err) => {
                    signal.removeEventListener("abort", onAbort);
                    if (settled) {
                        return;
                    }
                    settled = true;
                    activeJob.subscribers -= 1;
                    reject(err);
                }
            );
        });
    }

    private async runAttempts(
        dstPath: string,
        tmpExt: string,
        signal: AbortSignal,
        runExec: ExecFileFn,
        buildAttempts: (tmpPath: string) => CandidateAttempt[]
    ): Promise<void> {
        await ensureCacheDir(path.dirname(dstPath));
        this.tmpCounter += 1;
        const tmpPath = `${dstPath}.tmp.${process.pid}.${this.tmpCounter}${tmpExt}`;

        const cleanupTmp = async () => {
            try {
                await fs.unlink(tmpPath);
            } catch {
                // Ignore if never created or already removed.
            }
        };

        const finalizeTmp = async () => {
            if (!(await fileExistsNonEmpty(tmpPath))) {
                throw new Error("Converter produced an empty output file");
            }
            await fs.rename(tmpPath, dstPath);
        };

        const attempts = buildAttempts(tmpPath);
        const errors: string[] = [];
        let missingCount = 0;

        try {
            for (const attempt of attempts) {
                try {
                    await runExec(attempt.file, attempt.args, {
                        timeout: attempt.timeout,
                        signal,
                    });
                    await finalizeTmp();
                    return;
                } catch (err) {
                    await cleanupTmp();
                    if (isAbortError(err) || signal.aborted) {
                        throw err;
                    }
                    if (isMissingBinaryError(err)) {
                        missingCount += 1;
                        errors.push(attempt.missingMessage);
                        // If the binary itself is missing, skip duplicate attempts on the same file.
                        if (attempt.label.startsWith("ffmpeg")) {
                            break;
                        }
                        continue;
                    }
                    errors.push(`${attempt.label}: ${stderrTail(err)}`);
                }
            }

            if (missingCount > 0 && missingCount === errors.length) {
                throw new MissingToolError(errors.join(" ; "));
            }
            throw new Error(errors.join(" ; "));
        } catch (err) {
            await cleanupTmp();
            throw err;
        }
    }
}
