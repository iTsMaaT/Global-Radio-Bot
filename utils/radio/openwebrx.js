const { EventEmitter } = require("node:events");
const config = require("@utils/config/configUtils");
const { MODES, isDigital } = require("./bands");
const { ImaAdpcmDecoder } = require("./adpcm");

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
 * @param {string} what
 * @returns {Error & { unsupported: true }}
 */
function unsupportedError(what) {
    return Object.assign(new Error(`the receiver can't decode ${what}`), { unsupported: /** @type {true} */ (true) });
}

/**
 * @typedef {object} OwrxProfile Band profile from the receiver's status.json
 * @property {string} sdr SDR name
 * @property {string} name Profile name
 * @property {number} center Center frequency (Hz)
 * @property {number} rate Sample rate = bandwidth (Hz)
 */

/**
 * Whether a frequency (with its passband) fits in a band profile.
 * @param {{ center: number, rate: number }} profile
 * @param {number} frequency
 * @param {import("./bands").Mode} mode
 * @returns {boolean}
 */
function profileCovers(profile, frequency, mode) {
    if (!profile?.rate) return false;
    const [low, high] = MODES[mode]?.passband ?? MODES.am.passband;
    const half = profile.rate / 2;
    const margin = Math.max(Math.abs(low), Math.abs(high), profile.rate * 0.04);
    return Math.abs(frequency - profile.center) <= half - margin;
}

/**
 * Receiver URL -> websocket URL ("https://x/y/" -> "wss://x/y/ws/").
 * @param {string} url
 * @returns {string}
 */
function websocketUrl(url) {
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
    /**
     * @param {string} url Receiver URL
     * @param {{ frequency: number, mode: import("./bands").Mode, profiles?: OwrxProfile[], secondary?: { mod: string, offset: number } | null }} tuning
     * secondary: a decoder running on top of the audio (FT8, APRS, SSTV...), offset = its audio frequency (Hz)
     */
    constructor(url, { frequency, mode, profiles = [], secondary = null }) {
        super();
        this.url = url;
        this.frequency = frequency;
        this.mode = mode;
        this.knownProfiles = profiles;
        /** @type {Record<string, any>} */
        this.state = {};
        /** @type {{ id: string, name: string }[] | null} */
        this.profiles = null;
        /** @type {number | null} */
        this.clients = null;
        /** @type {Set<string> | null} */
        this.modes = null;
        /** @type {Record<string, [number, number]>} */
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
        /** @type {{ rows: Float32Array[], wanted: number, resolve: Function } | null} */
        this.fftCapture = null;
        this.fftDecoder = new ImaAdpcmDecoder();
        this.secondary = secondary;
        /** @type {Map<string, { requirements: string[], ifRate?: number, type?: string }> | null} */
        this.modeInfo = null;
        /** @type {Record<string, boolean> | null} */
        this.features = null;
        /** @type {Set<string> | null} Modes the receiver can actually run */
        this.supported = null;
        this.ready = false;
        this.featuresTimer = null;
        /** @type {Record<string, any>} Latest digital metadata (merged) */
        this.metadata = {};
        /** @type {number | null} DAB / HD Radio programme */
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

    /** @param {object} message */
    sendJson(message) {
        if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message));
    }

    /** @param {string} text */
    onText(text) {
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
                this.modes = new Set(message.value.map((mode) => mode.modulation));
                this.modeInfo = new Map(message.value.map((mode) => [mode.modulation, { requirements: mode.requirements ?? [], ifRate: mode.ifRate, type: mode.type }]));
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
        return [isDigital(this.mode) ? this.mode : null, this.secondary?.mod ?? null].filter(Boolean);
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
        const trust = !Object.keys(this.features).length;
        this.supported = new Set([...this.modeInfo].filter(([, info]) => trust || info.requirements.every((requirement) => this.features[requirement])).map(([name]) => name));
        this.emit("capabilities", this.supported);
        const missing = this.neededModes().filter((mode) => !this.supported.has(mode));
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
     * @param {number} id
     */
    selectService(id) {
        this.audioServiceId = id;
        this.sendJson({ type: "dspcontrol", params: { audio_service_id: id } });
    }

    /**
     * Frequencies reachable without switching band profile, or null before the receiver said where it's tuned.
     * @param {import("./bands").Mode} mode
     * @returns {[number, number] | null}
     */
    coverage(mode) {
        if (this.state.center_freq === undefined || !this.state.samp_rate) return null;
        const center = Number(this.state.center_freq);
        const rate = Number(this.state.samp_rate);
        const [low, high] = MODES[mode]?.passband ?? MODES.am.passband;
        const margin = Math.max(Math.abs(low), Math.abs(high), rate * 0.04);
        return [center - rate / 2 + margin, center + rate / 2 - margin];
    }

    /**
     * Moves to another frequency inside the current band profile (never switches profile: others may be listening).
     * @param {number} frequency Hz
     * @returns {boolean}
     */
    retune(frequency) {
        if (this.closed || !this.started || this.switching) return false;
        const current = { center: Number(this.state.center_freq), rate: Number(this.state.samp_rate) };
        if (!profileCovers(current, frequency, this.mode)) return false;
        this.frequency = frequency;
        this.tune();
        return true;
    }

    /**
     * Collects waterfall (FFT) lines from the receiver.
     * @param {number} rows
     * @param {number} timeoutMs
     * @returns {Promise<{ rows: Float32Array[], low: number, high: number }>} dB values, covering low-high Hz
     */
    captureWaterfall(rows, timeoutMs) {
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

    /** @param {Buffer} data FFT line */
    onFft(data) {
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
        const params = {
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

    /** @returns {string} The receiver's name for this.mode */
    modulation() {
        if (isDigital(this.mode)) return this.mode;
        const wanted = { am: "am", sam: "sam", usb: "usb", lsb: "lsb", cw: "cw", nfm: "nfm", wfm: "wfm" }[this.mode] ?? "am";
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
        if (policy === "alone" && this.clients > 1)
            return this.finish(new Error(`the receiver is on another band and ${this.clients - 1} other listener(s) are using it`));

        const target = this.knownProfiles.find((profile) => profileCovers(profile, this.frequency, this.mode));
        if (!target) return this.finish(new Error("no band profile of this receiver covers the frequency"));
        const id = this.profiles.find((profile) => profile.name === `${target.sdr} ${target.name}`)?.id
            ?? this.profiles.find((profile) => profile.name.endsWith(` ${target.name}`) || profile.name === target.name)?.id;
        if (!id) return this.finish(new Error("couldn't find the band profile on the receiver"));

        this.switching = true;
        this.switchedProfile = true;
        this.switchTimer = setTimeout(() => this.finish(new Error("the receiver didn't switch band")), SWITCH_TIMEOUT_MS);
        this.emit("profile", target.name);
        this.sendJson({ type: "selectprofile", params: { profile: id } });
    }

    /** @param {Buffer} buffer */
    onBinary(buffer) {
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

    /** @param {Error | null} reason */
    finish(reason) {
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

module.exports = { OpenWebRxClient, profileCovers, websocketUrl };
