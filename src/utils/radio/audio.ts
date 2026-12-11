import { EventEmitter } from "node:events";
import { PassThrough, Readable } from "node:stream";
import {
    Decoder, Demuxer, FilterAPI, Frame, Log, ffmpegVersion,
    AV_CHANNEL_LAYOUT_MONO, AV_LOG_ERROR, AV_SAMPLE_FMT_S16, AVMEDIA_TYPE_AUDIO,
} from "node-av";
import logger from "../log";
import { userAgent } from "./http";
import { checkStreamUrl } from "./streamSafety";

// Everything ends up as Discord's raw format: 48 kHz, 16-bit, stereo
const OUTPUT_FILTER = "aresample=48000,aformat=sample_fmts=s16:channel_layouts=stereo";
const OUTPUT_BYTES_PER_SECOND = 48000 * 2 * 2;
// Receiver audio buffered for the player before it starts being dropped (the player is paused or stuck)
const MAX_PENDING_SECONDS = 5;
// Bytes of decoded stream audio kept ahead of the player
const STREAM_HIGH_WATER_MARK = OUTPUT_BYTES_PER_SECOND;
// How often the ICY title of a stream is checked
const TITLE_POLL_MS = 2000;

// FFmpeg's own messages go to the bot's logger instead of straight to stderr
Log.setLevel(AV_LOG_ERROR);
Log.setCallback((level, message) => {
    const text = message.trim();
    if (text) logger.debug(`[libav] ${text}`);
}, { maxLevel: AV_LOG_ERROR });

/**
 * @returns The FFmpeg libraries' version, null when node-av's native part can't load
 */
function libavVersion(): string | null {
    try {
        return ffmpegVersion();
    } catch {
        return null;
    }
}

/**
 * @param filter User filter to run before the output conversion
 */
function filterGraph(filter: string | undefined): string {
    return filter ? `${filter},${OUTPUT_FILTER}` : OUTPUT_FILTER;
}

/**
 * @param frame
 */
function takeBuffer(frame: Frame | null): Buffer | null {
    if (!(frame instanceof Frame)) return null;
    const buffer = frame.toBuffer();
    frame.free();
    return buffer;
}

/**
 * Turns receiver audio (16-bit mono PCM at any rate) into Discord's 48 kHz stereo PCM, in process.
 */
class PcmTranscoder extends EventEmitter {
    declare inputRate: number;
    declare filter: string | undefined;
    declare graph: FilterAPI;
    declare pts: bigint;
    declare closed: boolean;
    declare output: PassThrough;

    /**
     * @param inputRate
     * @param [filter] FFmpeg audio filter
     */
    constructor(inputRate: number, filter?: string) {
        super();
        this.inputRate = Math.round(inputRate);
        this.filter = filter;
        this.graph = FilterAPI.create(filterGraph(filter));
        this.pts = 0n;
        this.closed = false;
        /** Raw 48 kHz stereo PCM for the audio player */
        this.output = new PassThrough();
        this.output.on("error", () => null);
        this.output.on("close", () => this.close());
    }

    /**
     * Converts and queues a chunk; it's dropped when the player isn't keeping up.
     * @param pcm 16-bit little-endian mono samples
     */
    write(pcm: Buffer) {
        if (this.closed || pcm.length < 2) return;
        // Unread audio piles up on the writable side of the PassThrough once its readable side is full
        if (this.output.writableLength + this.output.readableLength > MAX_PENDING_SECONDS * OUTPUT_BYTES_PER_SECOND) return;
        const nbSamples = Math.floor(pcm.length / 2);
        const samples = pcm.subarray(0, nbSamples * 2);
        const pts = this.pts;
        this.pts += BigInt(nbSamples);
        try {
            this.convert(samples, nbSamples, pts);
        } catch (error) {
            if (!this.filter) {
                this.emit("error", error);
                return this.close();
            }
            // A broken radio.sdrAudioFilter shouldn't silence every receiver: carry on without it
            logger.warning(`radio.sdrAudioFilter "${this.filter}" doesn't work (${error.message}), playing without it`);
            this.graph.close();
            this.filter = undefined;
            this.graph = FilterAPI.create(OUTPUT_FILTER);
            try {
                this.convert(samples, nbSamples, pts);
            } catch (retryError) {
                this.emit("error", retryError);
                this.close();
            }
        }
    }

    /**
     * @param samples
     * @param nbSamples
     * @param pts
     */
    convert(samples: Buffer, nbSamples: number, pts: bigint) {
        const frame = Frame.fromAudioBuffer(samples, {
            nbSamples, format: AV_SAMPLE_FMT_S16, sampleRate: this.inputRate, channelLayout: AV_CHANNEL_LAYOUT_MONO,
            timeBase: { num: 1, den: this.inputRate }, pts,
        });
        try {
            for (const out of this.graph.processAllSync(frame)) {
                const buffer = takeBuffer(out);
                if (buffer?.length) this.output.write(buffer);
            }
        } finally {
            frame.free();
        }
    }

    close() {
        if (this.closed) return;
        this.closed = true;
        this.graph.close();
        this.output.end();
        this.emit("close");
    }
}

/**
 * Plays an internet stream (Icecast, Shoutcast, HLS, files over http) as Discord's 48 kHz stereo PCM, in process.
 * Events: "start" when the first audio is decoded, "title" (string) when the ICY title changes,
 * "end" (Error | null) when the stream stops by itself.
 */
class StreamDecoder extends EventEmitter {
    declare url: string;
    declare closed: boolean;
    declare title: string | null;
    declare abort: AbortController;
    declare output: Readable;

    /**
     * @param url
     */
    constructor(url: string) {
        super();
        this.url = url;
        this.closed = false;
        
        this.title = null;
        this.abort = new AbortController();
        /** Raw 48 kHz stereo PCM for the audio player, read on demand so a paused player doesn't download ahead */
        this.output = Readable.from(this.decode(), { objectMode: false, highWaterMark: STREAM_HIGH_WATER_MARK });
        this.output.on("error", () => null);
        this.output.on("close", () => this.close());
    }

    async *decode(): AsyncGenerator<Buffer> {
        let input = null, decoder = null, graph = null, titleTimer = null, error = null;
        try {
            // Public URLs only (throws a StreamRefused), after following redirects
            const url = await checkStreamUrl(this.url);
            if (this.closed) return;
            input = await Demuxer.open(url, {
                signal: this.abort.signal,
                options: {
                    rw_timeout: "15000000",
                    // No file:, pipe:, concat: and the like, even through an HLS playlist or a redirect
                    protocol_whitelist: "http,https,tcp,tls,crypto",
                    reconnect: "1", reconnect_streamed: "1", reconnect_on_network_error: "1", reconnect_delay_max: "5",
                    user_agent: userAgent(), icy: "1",
                },
            });
            const stream = input.streams.find((candidate) => candidate.codecpar.codecType === AVMEDIA_TYPE_AUDIO);
            if (!stream) throw new Error("no audio in the stream");
            decoder = await Decoder.create(stream);
            graph = FilterAPI.create(OUTPUT_FILTER);

            const demuxer = input;
            const checkTitle = () => {
                const title = demuxer.metadata?.StreamTitle?.trim();
                if (title && title !== this.title) {
                    this.title = title;
                    this.emit("title", title);
                }
            };
            checkTitle();
            titleTimer = setInterval(checkTitle, TITLE_POLL_MS);

            let started = false;
            for await (const frame of graph.frames(decoder.frames(input.packets(stream.index)))) {
                if (frame === null) break;
                const buffer = takeBuffer(frame);
                if (!buffer?.length) continue;
                if (!started) {
                    started = true;
                    this.emit("start");
                }
                yield buffer;
            }
        } catch (caught) {
            error = caught;
        } finally {
            clearInterval(titleTimer);
            decoder?.close();
            graph?.close();
            await input?.close().catch(() => null);
            // Closed on purpose: nothing to report
            if (!this.closed) {
                this.closed = true;
                this.emit("end", error);
            }
        }
    }

    close() {
        if (this.closed) return;
        this.closed = true;
        this.abort.abort();
        this.output.destroy();
    }
}

export { libavVersion, PcmTranscoder, StreamDecoder };
