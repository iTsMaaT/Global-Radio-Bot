import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import config from "#utils/config/configUtils.js";
import { userAgent } from "./http.js";

let resolvedPath = null;

/**
 * The FFmpeg binary: radio.ffmpegPath, else "ffmpeg" from the PATH, else the ffmpeg-static package.
 * @returns {string}
 */
function ffmpegPath() {
    if (resolvedPath) return resolvedPath;
    const configured = config.get("radio")?.ffmpegPath;
    if (configured) return resolvedPath = configured;
    const system = spawnSync("ffmpeg", ["-version"], { windowsHide: true });
    if (!system.error && system.status === 0) return resolvedPath = "ffmpeg";
    try {
        return resolvedPath = createRequire(import.meta.url)("ffmpeg-static");
    } catch {
        return resolvedPath = "ffmpeg";
    }
}

/**
 * @returns {Promise<string | null>} "ffmpeg version x.y" or null when it can't run
 */
async function checkFfmpeg() {
    const result = spawnSync(ffmpegPath(), ["-version"], { windowsHide: true, encoding: "utf8" });
    if (result.error || result.status !== 0) return null;
    return result.stdout.split("\n")[0].split(" Copyright")[0].trim();
}

const OUTPUT_ARGS = ["-f", "s16le", "-ar", "48000", "-ac", "2", "pipe:1"];

/**
 * FFmpeg turning receiver audio (16-bit mono PCM on stdin) into Discord's 48 kHz stereo PCM on stdout.
 * @param {number} inputRate
 * @param {string} [filter] FFmpeg audio filter
 * @returns {import("node:child_process").ChildProcessWithoutNullStreams}
 */
function spawnPcmTranscoder(inputRate, filter) {
    const args = [
        "-hide_banner", "-loglevel", "error", "-nostdin",
        "-f", "s16le", "-ar", String(Math.round(inputRate)), "-ac", "1", "-i", "pipe:0",
        ...(filter ? ["-af", filter] : []),
        ...OUTPUT_ARGS,
    ];
    return spawn(ffmpegPath(), args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
}

/**
 * FFmpeg playing an internet stream (Icecast, Shoutcast, HLS, plain files) as Discord's 48 kHz stereo PCM on stdout.
 * Logs at "info" level on stderr so ICY "StreamTitle" updates can be read.
 * @param {string} url
 * @returns {import("node:child_process").ChildProcessWithoutNullStreams}
 */
function spawnStream(url) {
    const isHttp = /^https?:/i.test(url);
    const args = [
        "-hide_banner", "-loglevel", "info", "-nostdin",
        ...(isHttp ? [
            "-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_on_network_error", "1", "-reconnect_delay_max", "5",
            "-user_agent", userAgent(), "-icy", "1",
        ] : []),
        "-rw_timeout", "15000000",
        "-i", url,
        "-vn",
        ...OUTPUT_ARGS,
    ];
    return spawn(ffmpegPath(), args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
}

export { ffmpegPath, checkFfmpeg, spawnPcmTranscoder, spawnStream };
