import { EventEmitter } from "node:events";
import config from "../config/configUtils";
import { MODES } from "./bands";

import type { Mode } from "./bands";
const KEEPALIVE_MS = 5000;
const WF_BINS = 1024;
// Waterfall settings are sent once the receiver described itself, or after this long anyway
const WF_SETUP_MS = 1500;
// A connection that fails after this long without opening timed out (rather than being refused)
const UNREACHABLE_AFTER_MS = 5000;

/**
 * Receiver URL -> websocket URL. Without a port: 8073 for bare host names and proxy.kiwisdr.com, else the scheme's port.
 * Connections with the same timestamp share a receiver channel, and closing one closes the others.
 * @param input
 * @param [timestamp]
 * @param [stream]
 */
function websocketUrl(input: string, timestamp: number = Date.now(), stream: "SND" | "W/F" = "SND"): string {
    const hasScheme = /^[a-z]+:\/\//i.test(input);
    const url = new URL(hasScheme ? input : `http://${input}`);
    const secure = url.protocol === "https:";
    const port = url.port || (!hasScheme || url.hostname.endsWith(".proxy.kiwisdr.com") ? "8073" : secure ? "443" : "80");
    // "/kiwi/<timestamp>/SND" works on every firmware version (older ones also accepted "/<timestamp>/SND")
    return `${secure ? "wss" : "ws"}://${url.hostname}:${port}/kiwi/${timestamp}/${stream}`;
}

/**
 * Listens to one frequency on a KiwiSDR receiver (0-30 MHz).
 *
 * Events: "audio" (Buffer: 16-bit LE mono PCM, number: sample rate), "signal" (dBm),
 * "close" (Error | null: why it stopped; null when stopped with stop()).
 *
 * The waterfall, when asked for, comes through a second connection on the same receiver channel. It stays open
 * (paused) until the audio stops, since closing it would hang up the whole channel.
 */
class KiwiSdrClient extends EventEmitter {
    declare url: string;
    declare frequency: number;
    declare mode: Mode;
    declare sampleRate: number;
    declare closed: boolean;
    declare ws: WebSocket | null;
    declare keepalive: NodeJS.Timeout | null;
    declare tuned: boolean;
    declare timestamp: number;
    declare wf: { ws: WebSocket, bandwidth: number, zoomMax: number, ready: Promise<void>, keepalive: NodeJS.Timeout | null } | null;
    declare wfCapture: { rows: Float32Array[], wanted: number, zoom: number, start: number | null, done: (error?: Error) => void } | null;

    /**
     * @param url Receiver URL
     * @param tuning
     */
    constructor(url: string, { frequency, mode }: { frequency: number, mode: import("./bands").Mode }) {
        super();
        this.url = url;
        this.frequency = frequency;
        this.mode = mode;
        /** Hz, known once the receiver said so */
        this.sampleRate = 12000;
        this.closed = false;
        this.ws = null;
        this.keepalive = null;
        this.tuned = false;
        // Shared by the audio and waterfall connections: the receiver puts both on one channel
        this.timestamp = Date.now();
        
        this.wf = null;
        
        this.wfCapture = null;
    }

    start() {
        const ident = encodeURIComponent(config.get("radio")?.receiverIdent ?? "GlobalRadioBot");
        const ws = new WebSocket(websocketUrl(this.url, this.timestamp));
        ws.binaryType = "arraybuffer";
        this.ws = ws;
        const startedAt = Date.now();
        let opened = false;

        ws.addEventListener("open", () => {
            opened = true;
            this.send("SET auth t=kiwi p=");
            this.send(`SERVER DE CLIENT ${ident} SND`);
            this.send(`SET ident_user=${ident}`);
        });
        ws.addEventListener("message", (event) => this.onMessage(Buffer.from(event.data)));
        ws.addEventListener("error", (event) => {
            // No answer at all for seconds: the address itself is unreachable (down, or blocking the bot), not just
            // this receiver refusing (which a relay answers right away)
            const timedOut = !opened && Date.now() - startedAt >= UNREACHABLE_AFTER_MS;
            this.finish(new Error(timedOut ? "the receiver didn't answer (timed out)" : event.message || "connection failed"));
        });
        ws.addEventListener("close", () => this.finish(new Error("the receiver closed the connection")));
    }

    /** @param message */
    send(message: string) {
        if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(message);
    }

    /** @param buffer */
    onMessage(buffer: Buffer) {
        const tag = buffer.toString("ascii", 0, 3);
        if (tag === "MSG") return this.onText(buffer.toString("utf8", 4));
        if (tag !== "SND" || buffer.length < 10) return;

        // "SND" | flags(1) | seq(4, LE) | smeter(2, BE) | 16-bit big-endian PCM
        const smeter = buffer.readUInt16BE(8);
        this.emit("signal", 0.1 * smeter - 127);
        const audio = buffer.subarray(10);
        const pcm = Buffer.alloc(audio.length - (audio.length % 2));
        for (let i = 0; i < pcm.length; i += 2) {
            pcm[i] = audio[i + 1];
            pcm[i + 1] = audio[i];
        }
        this.emit("audio", pcm, this.sampleRate);
    }

    /** @param text */
    onText(text: string) {
        const params = Object.fromEntries(text.split(" ").map((pair) => {
            const i = pair.indexOf("=");
            if (i === -1) return [pair, ""];
            try {
                return [pair.slice(0, i), decodeURIComponent(pair.slice(i + 1))];
            } catch {
                return [pair.slice(0, i), pair.slice(i + 1)];
            }
        }));

        if (params.too_busy !== undefined) return this.finish(new Error("the receiver is full"));
        if (params.badp !== undefined && params.badp !== "0") return this.finish(new Error("the receiver requires a password"));
        if (params.down !== undefined) return this.finish(new Error("the receiver is down"));
        if (params.redirect) return this.finish(new Error("the receiver redirected elsewhere"));
        if (params.inactivity_timeout_msg !== undefined || params.kiwi_kicked !== undefined) return this.finish(new Error("the receiver ended the session (time limit)"));

        if (params.audio_rate) this.send(`SET AR OK in=${parseInt(params.audio_rate)} out=48000`);
        if (params.sample_rate) {
            this.sampleRate = parseFloat(params.sample_rate);
            this.send("SET squelch=0 max=0");
            this.send("SET genattn=0");
            this.send("SET gen=0 mix=-1");
            this.send("SET compression=0");
            this.sendTuning();
            this.tuned = true;
            this.send("SET agc=1 hang=0 thresh=-100 slope=6 decay=1000 manGain=50");
            this.send("SET keepalive");
            clearInterval(this.keepalive);
            this.keepalive = setInterval(() => this.send("SET keepalive"), KEEPALIVE_MS);
        }
    }

    sendTuning() {
        const [low, high] = MODES[this.mode]?.passband ?? MODES.am.passband;
        const kiwiMode = this.mode === "nfm" ? "nbfm" : this.mode === "wfm" ? "nbfm" : this.mode;
        this.send(`SET mod=${kiwiMode} low_cut=${low} high_cut=${high} freq=${(this.frequency / 1000).toFixed(3)}`);
    }

    /**
     * Moves to another frequency on the same connection.
     * @param frequency Hz
     */
    retune(frequency: number): boolean {
        if (this.closed) return false;
        this.frequency = frequency;
        if (this.tuned) this.sendTuning();
        return true;
    }

    /**
     * Opens the waterfall connection (once).
     * @returns Resolves when it's ready for settings
     */
    openWaterfall(): Promise<void> {
        if (this.wf) return this.wf.ready;
        const ident = encodeURIComponent(config.get("radio")?.receiverIdent ?? "GlobalRadioBot");
        const ws = new WebSocket(websocketUrl(this.url, this.timestamp, "W/F"));
        ws.binaryType = "arraybuffer";
        const wf: NonNullable<KiwiSdrClient["wf"]> = { ws, bandwidth: 30e6, zoomMax: 14, ready: Promise.resolve(), keepalive: null };
        this.wf = wf;
        const send = (message: string) => ws.readyState === WebSocket.OPEN && ws.send(message);

        wf.ready = new Promise<void>((resolve, reject) => {
            const timer = setTimeout(resolve, WF_SETUP_MS + 3000);
            ws.addEventListener("open", () => {
                send("SET auth t=kiwi p=");
                send(`SERVER DE CLIENT ${ident} W/F`);
                wf.keepalive = setInterval(() => send("SET keepalive"), KEEPALIVE_MS);
                setTimeout(resolve, WF_SETUP_MS);
            });
            ws.addEventListener("message", (event) => {
                const buffer = Buffer.from(event.data);
                const tag = buffer.toString("ascii", 0, 3);
                if (tag === "MSG") {
                    for (const pair of buffer.toString("utf8", 4).split(" ")) {
                        const [key, value] = pair.split("=");
                        switch (key) {
                            case "bandwidth":
                                wf.bandwidth = Number(value) || wf.bandwidth;
                                break;
                            case "zoom_max":
                                wf.zoomMax = Number(value) || wf.zoomMax;
                                clearTimeout(timer);
                                resolve();
                                break;
                            case "start":
                                if (this.wfCapture) this.wfCapture.start = Number(value);
                                break;
                            case "too_busy":
                            case "badp":
                                if (key === "too_busy" || value !== "0") this.wfCapture?.done(new Error("the receiver has no waterfall for this channel"));
                                break;
                        }
                    }
                    return;
                }
                const capture = this.wfCapture;
                if (tag !== "W/F" || !capture || buffer.length < WF_BINS + 16) return;
                // "W/F" | 1 byte | x_bin (u32) | flags & zoom (u32) | sequence (u32) | 1024 bytes: dB + 255
                if ((buffer.readUInt32LE(8) & 0xffff) !== capture.zoom) return;
                const bins = buffer.subarray(buffer.length - WF_BINS);
                const row = new Float32Array(WF_BINS);
                for (let i = 0; i < WF_BINS; i++) row[i] = bins[i] - 255;
                capture.rows.push(row);
                if (capture.rows.length >= capture.wanted) capture.done();
            });
            const fail = (error: Error) => {
                clearTimeout(timer);
                reject(error);
                this.wfCapture?.done(error);
            };
            ws.addEventListener("error", (event) => fail(new Error(event.message || "waterfall connection failed")));
            ws.addEventListener("close", () => {
                clearInterval(wf.keepalive);
                if (this.wf === wf) this.wf = null;
                fail(new Error("the receiver closed the waterfall"));
            });
        });
        return wf.ready;
    }

    /**
     * Collects waterfall lines around a frequency.
     * @param center Hz
     * @param span Hz
     * @param wanted Lines
     * @param timeoutMs
     * @returns dB values, covering low-high Hz
     */
    async captureWaterfall(center: number, span: number, wanted: number, timeoutMs: number): Promise<{ rows: Float32Array[], low: number, high: number }> {
        if (this.closed) throw new Error("the receiver isn't connected");
        if (this.wfCapture) throw new Error("already capturing");
        await this.openWaterfall();
        const wf = this.wf;
        if (!wf) throw new Error("the receiver closed the waterfall");
        const send = (message: string) => wf.ws.readyState === WebSocket.OPEN && wf.ws.send(message);
        const zoom = Math.max(0, Math.min(wf.zoomMax, Math.floor(Math.log2(wf.bandwidth / span))));

        const rows = await new Promise<NonNullable<KiwiSdrClient["wfCapture"]>>((resolve, reject) => {
            const timer = setTimeout(() => this.wfCapture?.done(), timeoutMs);
            this.wfCapture = {
                rows: [],
                wanted,
                zoom,
                start: null,
                done: (error) => {
                    clearTimeout(timer);
                    const capture = this.wfCapture;
                    this.wfCapture = null;
                    // Paused until next time: closing it would close the audio too
                    send("SET wf_speed=0");
                    if (capture && capture.rows.length >= 4) resolve(capture);
                    else reject(error ?? new Error("the receiver didn't send its waterfall"));
                },
            };
            send(`SET zoom=${zoom} cf=${(center / 1000).toFixed(3)}`);
            send("SET maxdb=-10 mindb=-110");
            send("SET wf_comp=0");
            send("SET wf_speed=4");
        });
        const width = wf.bandwidth / 2 ** zoom;
        const low = rows.start !== null ? (rows.start / (WF_BINS * 2 ** wf.zoomMax)) * wf.bandwidth : center - width / 2;
        return { rows: rows.rows, low, high: low + width };
    }

    /** @param reason */
    finish(reason: Error | null) {
        if (this.closed) return;
        this.closed = true;
        clearInterval(this.keepalive);
        if (this.wf) {
            clearInterval(this.wf.keepalive);
            try {
                this.wf.ws.close();
            } catch { /* already closed */ }
            this.wf = null;
        }
        try {
            this.ws?.close();
        } catch { /* already closed */ }
        this.emit("close", reason);
    }

    stop() {
        this.finish(null);
    }
}

export { KiwiSdrClient, websocketUrl };
