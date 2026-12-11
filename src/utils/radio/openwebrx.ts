import { EventEmitter } from "node:events";
import config from "../config/configUtils";
import { MODES, isDigital } from "./bands";
import { ImaAdpcmDecoder } from "./adpcm";

import type { Mode } from "./bands";
const OUTPUT_RATE = 12000;
const HD_OUTPUT_RATE = 48000;
// How long to wait for the receiver's profile list and user count (some servers take a few seconds)
const INFO_WAIT_MS = 8000;
// How long a band profile switch may take
const SWITCH_TIMEOUT_MS = 8000;
// Compressed waterfall lines start with this many samples that only prime the decoder
const FFT_PAD = 10;
// Servers that never list their features: trust the mode list after this long
const FEATURES_WAIT_MS = 4000;

/**
 * An error saying the receiver lacks a decoder (not held against it).
 * @param what
 */
function unsupportedError(what: string): Error & { unsupported: true } {
    return Object.assign(new Error(`the receiver can't decode ${what}`), { unsupported: (true as const) });
}

/**
 * Band profile from the receiver's status.json
 */
export type OwrxProfile = {
    /** SDR name */
    sdr: string;
    /** Profile name */
    name: string;
    /** Center frequency (Hz) */
    center: number;
    /** Sample rate = bandwidth (Hz) */
    rate: number;
};


/**
 * Whether a frequency (with its passband) fits in a band profile.
 * @param profile
 * @param frequency
 * @param mode
 */
function profileCovers(profile: { center: number, rate: number }, frequency: number, mode: import("./bands").Mode): boolean {
    if (!profile?.rate) return false;
    const [low, high] = MODES[mode]?.passband ?? MODES.am.passband;
    const half = profile.rate / 2;
    const margin = Math.max(Math.abs(low), Math.abs(high), profile.rate * 0.04);
    return Math.abs(frequency - profile.center) <= half - margin;
}

/**
 * Receiver URL -> websocket URL ("https://x/y/" -> "wss://x/y/ws/").
 * @param url
 */
function websocketUrl(url: string): string {
    const parsed = new URL(url);
    parsed.protocol = parsed.protocol === "https:" ? "wss:" : "ws:";
    parsed.pathname = `${parsed.pathname.replace(/\/[^/]*\.[a-z]+$/i, "/").replace(/\/?$/, "/")}ws/`;
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
}

/**
 * Listens to one frequency on an OpenWebRX receiver, switching its band profile if needed (and allowed).
 *
 * Events: "audio" (Buffer: 16-bit LE mono PCM, number: sample rate), "signal" (dBFS), "profile" (name),
 * "ready" (tuned, with the decoders it needs), "capabilities" (Set of modes it can decode), "metadata" (object: digital
 * voice talker, DAB programme...), "decoded" (object or string from a secondary decoder: FT8, APRS, SSTV lines...),
 * "close" (Error | null: why it stopped; null when stopped with stop()).
 */
class OpenWebRxClient extends EventEmitter {
    declare url: string;
    declare frequency: number;
    declare mode: Mode;
    declare knownProfiles: OwrxProfile[];
    declare state: Record<string, any>;
    declare profiles: { id: string, name: string }[] | null;
    declare clients: number | null;
    declare modes: Set<string> | null;
    declare bandpasses: Record<string, [number, number]>;
    declare started: boolean;
    declare switching: boolean;
    declare switchedProfile: boolean;
    declare closed: boolean;
    declare decoders: { 2: ImaAdpcmDecoder; 4: ImaAdpcmDecoder; };
    declare sampleRate: number;
    declare waitTimer: NodeJS.Timeout | null;
    declare switchTimer: NodeJS.Timeout | null;
    declare waitingForInfo: boolean;
    declare fftCapture: { rows: Float32Array[], wanted: number, resolve: () => void } | null;
    declare fftDecoder: ImaAdpcmDecoder;
    declare secondary: { mod: string; offset: number; } | null;
    declare modeInfo: Map<string, { requirements: string[], ifRate?: number, type?: string }> | null;
    declare features: Record<string, boolean> | null;
    declare supported: Set<string> | null;
    declare ready: boolean;
    declare featuresTimer: any;
    declare metadata: Record<string, any>;
    declare audioServiceId: number | null;
    declare ws: WebSocket;

    /**
     * @param url Receiver URL
     * @param tuning
     * secondary: a decoder running on top of the audio (FT8, APRS, SSTV...), offset = its audio frequency (Hz)
     */
    constructor(url: string, { frequency, mode, profiles = [], secondary = null }: { frequency: number, mode: import("./bands").Mode, profiles?: OwrxProfile[], secondary?: { mod: string, offset: number } | null }) {
        super();
        this.url = url;
        this.frequency = frequency;
        this.mode = mode;
        this.knownProfiles = profiles;
        
        this.state = {};
        
        this.profiles = null;
        
        this.clients = null;
        
        this.modes = null;
        
        this.bandpasses = {};
        this.started = false;
        this.switching = false;
        this.switchedProfile = false;
        this.closed = false;
        this.decoders = { 2: new ImaAdpcmDecoder(), 4: new ImaAdpcmDecoder() };
        this.sampleRate = mode === "wfm" ? HD_OUTPUT_RATE : OUTPUT_RATE;
        this.waitTimer = null;
        this.switchTimer = null;
        this.waitingForInfo = false;
        
        this.fftCapture = null;
        this.fftDecoder = new ImaAdpcmDecoder();
        this.secondary = secondary;
        
        this.modeInfo = null;
        
        this.features = null;
        /** @type Modes the receiver can actually run */
        this.supported = null;
        this.ready = false;
        this.featuresTimer = null;
        /** @type Latest digital metadata (merged) */
        this.metadata = {};
        /** @type DAB / HD Radio programme */
        this.audioServiceId = null;
    }

    start() {
        const ws = new WebSocket(websocketUrl(this.url));
        ws.binaryType = "arraybuffer";
        this.ws = ws;

        ws.addEventListener("open", () => {
            this.ws.send("SERVER DE CLIENT client=openwebrx.js type=receiver");
            this.sendJson({ type: "connectionproperties", params: { output_rate: OUTPUT_RATE, hd_output_rate: HD_OUTPUT_RATE } });
        });
        ws.addEventListener("message", (event) => {
            if (typeof event.data === "string") this.onText(event.data);
            else this.onBinary(Buffer.from(event.data));
        });
        ws.addEventListener("error", (event) => this.finish(new Error(event.message || "connection failed")));
        ws.addEventListener("close", () => this.finish(new Error("the receiver closed the connection")));
    }

    /** @param message */
    sendJson(message: Record<string, any>) {
        if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message));
    }

    /** @param text */
    onText(text: string) {
        if (text.startsWith("CLIENT DE SERVER")) return;
        let message;
        try {
            message = JSON.parse(text);
        } catch {
            return;
        }

        switch (message.type) {
            case "config":
                Object.assign(this.state, message.value);
                // After a profile switch the new settings come in several messages: wait for the new center frequency
                if (this.switching && message.value.center_freq === undefined) break;
                this.switching = false;
                clearTimeout(this.switchTimer);
                this.tune();
                break;
            case "profiles":
                this.profiles = message.value;
                if (this.waitingForInfo) this.switchProfile();
                break;
            case "clients":
                this.clients = Number(message.value);
                if (this.waitingForInfo) this.switchProfile();
                break;
            case "modes":
                this.modes = new Set(message.value.map((mode: any) => mode.modulation));
                this.modeInfo = new Map(message.value.map((mode: any) => [mode.modulation, { requirements: mode.requirements ?? [], ifRate: mode.ifRate, type: mode.type }]));
                for (const mode of message.value)
                    if (mode.bandpass) this.bandpasses[mode.modulation] = [mode.bandpass.low_cut, mode.bandpass.high_cut];
                this.checkSupport();
                break;
            case "features":
                this.features = message.value ?? {};
                this.checkSupport();
                break;
            case "metadata":
                if (message.value && typeof message.value === "object") {
                    // A new DAB ensemble / HD station resets what was known
                    if (message.value.programmes || message.value.audio_services) this.metadata = {};
                    Object.assign(this.metadata, message.value);
                    this.emit("metadata", message.value);
                }
                break;
            case "secondary_demod":
                this.emit("decoded", message.value);
                break;
            case "smeter":
                if (message.value > 0) this.emit("signal", 10 * Math.log10(message.value));
                break;
            case "backoff":
                this.finish(new Error(`the receiver refused the connection (${message.reason ?? "too many users"})`));
                break;
            case "sdr_error":
                this.finish(new Error(`receiver error: ${message.value}`));
                break;
            case "demodulator_error":
                this.finish(new Error(`demodulator error: ${message.value}`));
                break;
        }
    }

    /** OpenWebRX modes this connection needs. */
    neededModes() {
        return [isDigital(this.mode) ? this.mode : null, this.secondary?.mod ?? null].filter((mode): mode is string => Boolean(mode));
    }

    /** Once the receiver listed its modes and features: gives up if a needed decoder is missing. */
    checkSupport() {
        if (this.closed || !this.modeInfo || this.supported) return;
        if (!this.features) {
            // Older servers don't send features: trust the mode list
            this.featuresTimer ??= setTimeout(() => {
                if (!this.features) {
                    this.features = {};
                    this.checkSupport();
                }
            }, FEATURES_WAIT_MS);
            return;
        }
        clearTimeout(this.featuresTimer);
        const features = this.features ?? {};
        const trust = !Object.keys(features).length;
        const supported = new Set([...(this.modeInfo ?? [])].filter(([, info]) => trust || info.requirements.every((requirement) => features[requirement])).map(([name]) => name));
        this.supported = supported;
        this.emit("capabilities", supported);
        const missing = this.neededModes().filter((mode) => !supported.has(mode));
        if (missing.length) return this.finish(unsupportedError(missing.map((mode) => mode.toUpperCase()).join(" / ")));
        this.markReady();
    }

    markReady() {
        if (this.ready || !this.started || this.closed || this.switching) return;
        if (this.neededModes().length && !this.supported) return;
        this.ready = true;
        this.emit("ready");
    }

    /**
     * Picks a DAB / HD Radio programme.
     * @param id
     */
    selectService(id: number) {
        this.audioServiceId = id;
        this.sendJson({ type: "dspcontrol", params: { audio_service_id: id } });
    }

    /**
     * Frequencies reachable without switching band profile, or null before the receiver said where it's tuned.
     * @param mode
     */
    coverage(mode: import("./bands").Mode): [number, number] | null {
        if (this.state.center_freq === undefined || !this.state.samp_rate) return null;
        const center = Number(this.state.center_freq);
        const rate = Number(this.state.samp_rate);
        const [low, high] = MODES[mode]?.passband ?? MODES.am.passband;
        const margin = Math.max(Math.abs(low), Math.abs(high), rate * 0.04);
        return [center - rate / 2 + margin, center + rate / 2 - margin];
    }

    /**
     * Moves to another frequency inside the current band profile (never switches profile: others may be listening).
     * @param frequency Hz
     */
    retune(frequency: number): boolean {
        if (this.closed || !this.started || this.switching) return false;
        const current = { center: Number(this.state.center_freq), rate: Number(this.state.samp_rate) };
        if (!profileCovers(current, frequency, this.mode)) return false;
        this.frequency = frequency;
        this.tune();
        return true;
    }

    /**
     * Collects waterfall (FFT) lines from the receiver.
     * @param rows
     * @param timeoutMs
     * @returns dB values, covering low-high Hz
     */
    captureWaterfall(rows: number, timeoutMs: number): Promise<{ rows: Float32Array[], low: number, high: number }> {
        if (this.fftCapture) return Promise.reject(new Error("already capturing"));
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => finish(), timeoutMs);
            const finish = () => {
                clearTimeout(timer);
                const capture = this.fftCapture;
                this.fftCapture = null;
                if (!capture?.rows.length) return reject(new Error("the receiver didn't send its waterfall"));
                const center = Number(this.state.center_freq);
                const rate = Number(this.state.samp_rate);
                resolve({ rows: capture.rows, low: center - rate / 2, high: center + rate / 2 });
            };
            this.fftCapture = { rows: [], wanted: rows, resolve: finish };
        });
    }

    /** @param data FFT line */
    onFft(data: Buffer) {
        const capture = this.fftCapture;
        if (!capture) return;
        let line;
        if (this.state.fft_compression === "adpcm") {
            this.fftDecoder.reset();
            const pcm = this.fftDecoder.decode(data);
            // The first samples only prime the decoder
            const count = Math.max(0, pcm.length / 2 - FFT_PAD);
            line = new Float32Array(count);
            for (let i = 0; i < count; i++) line[i] = pcm.readInt16LE((i + FFT_PAD) * 2) / 100;
        } else {
            const aligned = Buffer.from(data.subarray(0, data.length - (data.length % 4)));
            line = new Float32Array(aligned.buffer, aligned.byteOffset, aligned.length / 4).slice();
        }
        if (!line.length) return;
        capture.rows.push(line);
        if (capture.rows.length >= capture.wanted) capture.resolve();
    }

    /** Starts (or retunes) the demodulator once the current band profile covers the frequency. */
    tune() {
        if (this.closed || this.state.center_freq === undefined || !this.state.samp_rate) return;
        const current = { center: Number(this.state.center_freq), rate: Number(this.state.samp_rate) };

        if (!profileCovers(current, this.frequency, this.mode)) {
            if (this.started) return this.finish(new Error("someone switched the receiver to another band"));
            return this.switchProfile();
        }

        const modulation = this.modulation();
        const params: Record<string, string | number | boolean> = {
            mod: modulation,
            offset_freq: Math.round(this.frequency - current.center),
            squelch_level: -150,
            secondary_mod: this.secondary?.mod ?? false,
        };
        // Wideband modes (DAB) have no bandpass
        if (!this.modeInfo?.get(modulation)?.ifRate) {
            const secondaryBandpass = this.secondary ? this.bandpasses[this.secondary.mod] : null;
            [params.low_cut, params.high_cut] = secondaryBandpass ?? this.bandpasses[modulation] ?? MODES[this.mode]?.passband ?? MODES.am.passband;
        }
        if (this.secondary) params.secondary_offset_freq = this.secondary.offset;
        if (modulation === "dmr") params.dmr_filter = 3;
        if (this.audioServiceId !== null) params.audio_service_id = this.audioServiceId;
        if (!this.started) {
            this.started = true;
            this.sendJson({ type: "dspcontrol", action: "start" });
        }
        this.sendJson({ type: "dspcontrol", params });
        this.markReady();
    }

    /** @returns The receiver's name for this.mode */
    modulation(): string {
        if (isDigital(this.mode)) return this.mode;
        const wanted = ({ am: "am", sam: "sam", usb: "usb", lsb: "lsb", cw: "cw", nfm: "nfm", wfm: "wfm" } as Partial<Record<Mode, string>>)[this.mode] ?? "am";
        if (!this.modes || this.modes.has(wanted)) return wanted;
        if (wanted === "sam") return "am";
        return wanted;
    }

    /** Switches to a band profile that covers the frequency, if there is one and the policy allows it. */
    switchProfile() {
        if (this.switching) return;
        const policy = config.get("radio")?.openWebRx?.profileSwitch ?? "alone";
        if (policy === "never") return this.finish(new Error("the receiver is tuned to another band"));
        if (this.switchedProfile) return this.finish(new Error("the receiver's band profile doesn't cover this frequency"));

        // Wait for the user count and profile list
        if ((policy === "alone" && this.clients === null) || this.profiles === null) {
            this.waitingForInfo = true;
            this.waitTimer ??= setTimeout(() => {
                if (this.clients === null) this.clients = 1;
                if (this.profiles === null) this.profiles = [];
                this.switchProfile();
            }, INFO_WAIT_MS);
            return;
        }
        this.waitingForInfo = false;
        clearTimeout(this.waitTimer);
        if (policy === "alone" && this.clients! > 1)
            return this.finish(new Error(`the receiver is on another band and ${this.clients! - 1} other listener(s) are using it`));

        const target = this.knownProfiles.find((profile) => profileCovers(profile, this.frequency, this.mode));
        if (!target) return this.finish(new Error("no band profile of this receiver covers the frequency"));
        const id = this.profiles!.find((profile) => profile.name === `${target.sdr} ${target.name}`)?.id
            ?? this.profiles.find((profile) => profile.name.endsWith(` ${target.name}`) || profile.name === target.name)?.id;
        if (!id) return this.finish(new Error("couldn't find the band profile on the receiver"));

        this.switching = true;
        this.switchedProfile = true;
        this.switchTimer = setTimeout(() => this.finish(new Error("the receiver didn't switch band")), SWITCH_TIMEOUT_MS);
        this.emit("profile", target.name);
        this.sendJson({ type: "selectprofile", params: { profile: id } });
    }

    /** @param buffer */
    onBinary(buffer: Buffer) {
        const type = buffer[0];
        if (type === 1) return this.onFft(buffer.subarray(1));
        if (type !== 2 && type !== 4) return;
        const data = buffer.subarray(1);
        const pcm = this.state.audio_compression === "adpcm"
            ? this.decoders[type].decodeWithSync(data)
            : Buffer.from(data.subarray(0, data.length - (data.length % 2)));
        if (!pcm.length) return;
        this.sampleRate = type === 4 ? HD_OUTPUT_RATE : OUTPUT_RATE;
        this.emit("audio", pcm, this.sampleRate);
    }

    /** @param reason */
    finish(reason: Error | null) {
        if (this.closed) return;
        this.closed = true;
        clearTimeout(this.waitTimer);
        clearTimeout(this.switchTimer);
        clearTimeout(this.featuresTimer);
        this.fftCapture?.resolve();
        try {
            this.ws?.close();
        } catch { /* already closed */ }
        this.emit("close", reason);
    }

    stop() {
        this.finish(null);
    }
}

export { OpenWebRxClient, profileCovers, websocketUrl };
