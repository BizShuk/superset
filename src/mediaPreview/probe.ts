import { execFile } from "node:child_process";

export const FFPROBE_TIMEOUT_MS = 5_000;

export type ProbeExecFn = (
    file: string,
    args: readonly string[],
    options: { timeout: number; signal?: AbortSignal }
) => Promise<{ stdout: string }>;

export interface MediaProbeResult {
    readonly videoCodec?: string;
    readonly audioCodec?: string;
    readonly hasAudio: boolean;
}

export type Mp4PlaybackPlan =
    | "direct"
    | "audio-only"
    | "full"
    | "unknown";

const COMPATIBLE_VIDEO_CODECS = new Set([
    "h264",
    "av1",
    "vp9",
    "vp8",
]);

const COMPATIBLE_AUDIO_CODECS = new Set([
    "mp3",
    "opus",
    "vorbis",
    "flac",
]);

const defaultProbeExec: ProbeExecFn = (file, args, options) =>
    new Promise((resolve, reject) => {
        execFile(
            file,
            [...args],
            {
                timeout: options.timeout,
                signal: options.signal,
                maxBuffer: 1024 * 1024,
            },
            (err, stdout) => {
                if (err) {
                    reject(err);
                    return;
                }
                resolve({ stdout });
            }
        );
    });

/**
 * Parses `ffprobe -of json` output into the first video/audio codec names.
 */
export function parseProbeJson(raw: string): MediaProbeResult | undefined {
    try {
        const parsed = JSON.parse(raw) as {
            streams?: Array<{ codec_type?: unknown; codec_name?: unknown }>;
        };
        if (!Array.isArray(parsed.streams)) {
            return undefined;
        }
        let videoCodec: string | undefined;
        let audioCodec: string | undefined;
        let hasAudio = false;
        for (const stream of parsed.streams) {
            if (!stream || typeof stream !== "object") {
                continue;
            }
            const type = stream.codec_type;
            const codec =
                typeof stream.codec_name === "string"
                    ? stream.codec_name.toLowerCase()
                    : undefined;
            if (type === "video" && !videoCodec && codec) {
                videoCodec = codec;
            } else if (type === "audio" && !hasAudio) {
                hasAudio = true;
                audioCodec = codec;
            }
        }
        return { videoCodec, audioCodec, hasAudio };
    } catch {
        return undefined;
    }
}

/**
 * Decides the lowest-cost playback path for an MP4 file based on its codecs.
 */
export function classifyMp4Playback(
    probe: MediaProbeResult | undefined
): Mp4PlaybackPlan {
    if (!probe || !probe.videoCodec) {
        return "unknown";
    }
    if (COMPATIBLE_VIDEO_CODECS.has(probe.videoCodec)) {
        if (
            !probe.hasAudio ||
            (probe.audioCodec && COMPATIBLE_AUDIO_CODECS.has(probe.audioCodec))
        ) {
            return "direct";
        }
        return "audio-only";
    }
    return "full";
}

export interface ProbeMediaOptions {
    readonly ffprobePath?: string;
    readonly timeoutMs?: number;
    readonly signal?: AbortSignal;
    readonly execFileFn?: ProbeExecFn;
}

/**
 * Fail-soft media probe via `ffprobe`; returns `undefined` when unavailable
 * or unreadable so callers can fall back to direct playback.
 */
export async function probeMedia(
    srcPath: string,
    options: ProbeMediaOptions = {}
): Promise<MediaProbeResult | undefined> {
    const ffprobePath = options.ffprobePath ?? "ffprobe";
    const timeoutMs = options.timeoutMs ?? FFPROBE_TIMEOUT_MS;
    const runExec = options.execFileFn ?? defaultProbeExec;

    try {
        const { stdout } = await runExec(
            ffprobePath,
            [
                "-v",
                "error",
                "-show_entries",
                "stream=codec_type,codec_name",
                "-of",
                "json",
                srcPath,
            ],
            { timeout: timeoutMs, signal: options.signal }
        );
        return parseProbeJson(stdout);
    } catch {
        return undefined;
    }
}
