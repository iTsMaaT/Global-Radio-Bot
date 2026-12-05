const { EventEmitter } = require("node:events");
const { ChannelType } = require("discord.js");
const {
    joinVoiceChannel, createAudioPlayer, createAudioResource, entersState,
    AudioPlayerStatus, NoSubscriberBehavior, StreamType, VoiceConnectionStatus,
} = require("@discordjs/voice");
const config = require("@utils/config/configUtils");
const logger = require("@utils/log");
const { spawnPcmTranscoder, spawnStream } = require("./ffmpeg");
const { Tuner } = require("./tuner");
const digital = require("./digital");
const { formatFrequency, bandFor, channelGrid, nextChannel } = require("./bands");

// Input buffered for FFmpeg before receiver audio starts being dropped (the player is paused or stuck)
const MAX_PENDING_INPUT = 1024 * 1024;
// Time an internet stream gets to start playing
const STREAM_START_TIMEOUT_MS = 20000;
// Seek: the S-meter needs a moment after a retune, then it's averaged for a bit
const SEEK_SETTLE_MS = 350;
const SEEK_MEASURE_MS = 650;

/**
 * @typedef {object} SdrSource
 * @property {"sdr"} type
 * @property {number} frequency
 * @property {import("./bands").Mode} mode
 * @property {import("./bands").Band} band
 * @property {import("./directory").Candidate[]} candidates
 * @property {import("./geo").Place | null} place Listener location
 * @property {{ lat: number, lon: number } | null} [near] Receivers were picked near this point (the transmitter) instead
 * @property {string} [label] Preset / station name
 *
 * @typedef {object} StreamSource
 * @property {"stream"} type
 * @property {string} url
 * @property {string} name
 * @property {import("./radioBrowser").Station} [station]
 * @property {string} [note] Why this stream (FM fallback...)
 * @property {number} [frequency] FM frequency it stands in for
 *
 * @typedef {(SdrSource | StreamSource) & { requestedBy: string }} Source
 */

/** @type {Map<string, RadioSession>} guild id -> session */
const sessions = new Map();

/**
 * One guild's radio: a voice connection, an audio player and whatever is tuned in.
 *
 * Events: "notice" (string): something listeners should know (receiver switched, stream lost...),
 * "scan" (number): the scan stopped on a frequency, "scanend" (string | null): the scan stopped (why), "destroyed".
 */
class RadioSession extends EventEmitter {
    /**
     * @param {import("discord.js").VoiceBasedChannel} channel
     * @param {import("discord.js").GuildTextBasedChannel | null} textChannel Where notices go
     */
    constructor(channel, textChannel) {
        super();
        this.guild = channel.guild;
        this.channel = channel;
        this.textChannel = textChannel;
        this.volume = config.get("radio")?.defaultVolume ?? 100;
        /** @type {Source | null} */
        this.source = null;
        /** @type {Tuner | null} */
        this.tuner = null;
        /** @type {import("node:child_process").ChildProcessWithoutNullStreams | null} */
        this.ffmpeg = null;
        this.ffmpegRate = 0;
        /** @type {import("@discordjs/voice").AudioResource | null} */
        this.resource = null;
        /** @type {number | null} */
        this.signal = null;
        /** @type {string | null} ICY title of an internet stream */
        this.streamTitle = null;
        /** @type {{ text: string, at: number } | null} Last digital voice talker */
        this.lastTalker = null;
        this.startedAt = 0;
        this.streamRetries = 0;
        this.destroyed = false;
        this.aloneTimer = null;
        this.generation = 0;
        // Bumped to abort a running seek / scan
        this.seekToken = 0;
        this.seeking = false;
        /** @type {{ token: number, direction: 1 | -1, dwellMs: number } | null} */
        this.scan = null;
        this.muted = false;

        const stallSeconds = config.get("radio")?.stallTimeoutSeconds ?? 20;
        this.player = createAudioPlayer({
            behaviors: { noSubscriber: NoSubscriberBehavior.Play, maxMissedFrames: Math.round(stallSeconds * 50) },
        });
        this.player.on("error", (error) => logger.warning(`[${this.guild.name}] Audio player error: ${error.message}`));
        this.player.on(AudioPlayerStatus.Idle, () => this.onIdle());

        this.connection = joinVoiceChannel({
            channelId: channel.id,
            guildId: channel.guild.id,
            adapterCreator: channel.guild.voiceAdapterCreator,
            selfDeaf: true,
        });
        this.connection.subscribe(this.player);
        this.connection.on(VoiceConnectionStatus.Disconnected, async () => {
            try {
                // Moved to another channel, or a network hiccup: Discord reconnects on its own
                await Promise.race([
                    entersState(this.connection, VoiceConnectionStatus.Signalling, 5000),
                    entersState(this.connection, VoiceConnectionStatus.Connecting, 5000),
                ]);
            } catch {
                this.destroy();
            }
        });
        this.connection.on(VoiceConnectionStatus.Destroyed, () => this.destroy());
        this.connection.on("error", (error) => logger.warning(`[${this.guild.name}] Voice connection error: ${error.message}`));
        sessions.set(this.guild.id, this);
    }

    /**
     * Joins (or moves to) a voice channel and waits until the connection is ready.
     * @param {import("discord.js").VoiceBasedChannel} channel
     * @param {import("discord.js").GuildTextBasedChannel | null} textChannel
     * @returns {Promise<RadioSession>}
     */
    static async join(channel, textChannel) {
        let session = sessions.get(channel.guild.id);
        if (session && session.channel.id !== channel.id) {
            session.channel = channel;
            session.connection.rejoin({ channelId: channel.id, selfDeaf: true, selfMute: false });
        }
        session ??= new RadioSession(channel, textChannel);
        if (textChannel) session.textChannel = textChannel;
        try {
            await entersState(session.connection, VoiceConnectionStatus.Ready, 20000);
        } catch (error) {
            session.destroy();
            throw new Error("couldn't connect to the voice channel", { cause: error });
        }
        // Stage channels: ask to become a speaker
        if (channel.type === ChannelType.GuildStageVoice)
            await channel.guild.members.me?.voice.setSuppressed(false).catch(() => null);
        return session;
    }

    /**
     * @param {string} guildId
     * @returns {RadioSession | undefined}
     */
    static get(guildId) {
        return sessions.get(guildId);
    }

    /** @returns {RadioSession[]} */
    static all() {
        return [...sessions.values()];
    }

    /** Stops whatever is playing (stays in the channel). */
    stopSource() {
        this.generation++;
        this.stopSeeking("the radio was retuned");
        // Cleared first: stopping the player fires "idle", which must not reconnect anything
        this.source = null;
        this.signal = null;
        this.streamTitle = null;
        this.lastTalker = null;
        const tuner = this.tuner;
        this.tuner = null;
        tuner?.removeAllListeners();
        tuner?.stop();
        this.killFfmpeg();
        this.player.stop(true);
    }

    killFfmpeg() {
        const ffmpeg = this.ffmpeg;
        this.ffmpeg = null;
        this.ffmpegRate = 0;
        this.resource = null;
        if (!ffmpeg) return;
        ffmpeg.stdout.removeAllListeners("data");
        ffmpeg.stdin?.destroy();
        ffmpeg.kill("SIGKILL");
    }

    /**
     * @param {import("node:child_process").ChildProcessWithoutNullStreams} ffmpeg
     */
    playFfmpeg(ffmpeg) {
        this.ffmpeg = ffmpeg;
        ffmpeg.on("error", (error) => logger.warning(`[${this.guild.name}] FFmpeg failed: ${error.message}`));
        ffmpeg.stdin?.on("error", () => null);
        ffmpeg.stdout.on("error", () => null);
        this.resource = createAudioResource(ffmpeg.stdout, { inputType: StreamType.Raw, inlineVolume: true });
        this.resource.volume.setVolume(this.muted ? 0 : this.volume / 100);
        this.player.play(this.resource);
    }

    /**
     * Tunes a frequency through public receivers. Resolves once a receiver plays, rejects when none does.
     * @param {SdrSource & { requestedBy: string }} source
     * @returns {Promise<import("./directory").Candidate>}
     */
    playSdr(source) {
        this.stopSource();
        const generation = this.generation;
        this.source = source;
        this.startedAt = Date.now();
        const tuner = new Tuner({ frequency: source.frequency, mode: source.mode, candidates: source.candidates });
        this.tuner = tuner;
        const filter = config.get("radio")?.sdrAudioFilter || undefined;

        tuner.on("audio", (pcm, rate) => {
            if (generation !== this.generation) return;
            if (!this.ffmpeg || this.ffmpegRate !== rate || this.ffmpeg.exitCode !== null) {
                this.killFfmpeg();
                this.ffmpegRate = rate;
                this.playFfmpeg(spawnPcmTranscoder(rate, filter));
            }
            if (this.ffmpeg.stdin.writableLength < MAX_PENDING_INPUT) this.ffmpeg.stdin.write(pcm);
        });
        tuner.on("signal", (level) => this.signal = level);
        tuner.on("metadata", (meta) => {
            const text = digital.talker(meta);
            if (text) this.lastTalker = { text, at: Date.now() };
            // DAB plays nothing until a programme is picked: start with the first one
            const client = tuner.client;
            if (client && client.audioServiceId === null && meta.programmes) {
                const first = digital.programmes(client.metadata)[0];
                if (first) client.selectService(first.id);
            }
        });

        return new Promise((resolve, reject) => {
            let settled = false;
            tuner.on("receiver", (receiver) => {
                if (!settled) {
                    settled = true;
                    return resolve(receiver);
                }
                this.emit("notice", `📡 Switched to **${receiver.name}**${receiver.distance !== null ? ` (${Math.round(receiver.distance)} km away)` : ""}.`);
            });
            tuner.on("failover", (receiver, error) => {
                this.signal = null;
                this.emit("notice", `⚠️ Lost **${receiver.name}** (${error.message}), looking for another receiver...`);
            });
            tuner.on("end", (error) => {
                if (generation !== this.generation || !error) return;
                if (!settled) {
                    settled = true;
                    this.stopSource();
                    return reject(error);
                }
                this.emit("notice", `📴 Stopped ${formatFrequency(source.frequency)}: ${error.message}.`);
                this.stopSource();
            });
            tuner.start();
        });
    }

    /** Drops the current receiver and moves on to the next one. */
    nextReceiver() {
        if (!this.tuner?.client) return false;
        this.tuner.client.finish(new Error("skipped by a listener"));
        return true;
    }

    /**
     * Plays an internet stream. Resolves once audio comes out, rejects if it doesn't start.
     * @param {StreamSource & { requestedBy: string }} source
     * @returns {Promise<void>}
     */
    playStream(source) {
        this.stopSource();
        this.source = source;
        this.startedAt = Date.now();
        this.streamRetries = 0;
        return this.startStream(this.generation, true);
    }

    /**
     * @param {number} generation
     * @param {boolean} first
     * @returns {Promise<void>}
     */
    startStream(generation, first) {
        const source = /** @type {StreamSource} */ (this.source);
        const ffmpeg = spawnStream(source.url);
        let stderr = "";
        ffmpeg.stderr.setEncoding("utf8");
        ffmpeg.stderr.on("data", (chunk) => {
            stderr = (stderr + chunk).slice(-4000);
            for (const match of chunk.matchAll(/StreamTitle\s*:\s*(.*)/g)) {
                const title = match[1].trim().replace(/^'|';?$/g, "");
                if (title && title !== this.streamTitle) this.streamTitle = title;
            }
        });
        this.playFfmpeg(ffmpeg);

        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => fail(new Error("the stream didn't start")), STREAM_START_TIMEOUT_MS);
            const fail = (error) => {
                clearTimeout(timer);
                if (generation !== this.generation) return resolve();
                if (first) {
                    this.stopSource();
                    reject(error);
                }
            };
            ffmpeg.stdout.once("data", () => {
                clearTimeout(timer);
                this.streamRetries = 0;
                resolve();
            });
            ffmpeg.once("exit", (code) => {
                const reason = stderr.split("\n").map((line) => line.trim()).filter((line) => /error|failed|invalid|refused|not found|forbidden|\d{3}/i.test(line)).pop();
                if (code !== 0) logger.radio(`[${this.guild.name}] Stream ${source.url} exited (${code}): ${reason ?? "no details"}`);
                fail(new Error(reason ? `the stream failed (${reason.slice(0, 150)})` : "the stream ended"));
            });
        });
    }

    /** The player ran out of audio: reconnect the internet stream, or respawn the transcoder for receivers. */
    onIdle() {
        if (this.destroyed || !this.source) return;
        if (this.source.type === "sdr") {
            // The next receiver audio respawns FFmpeg
            this.killFfmpeg();
            return;
        }
        const maxRetries = config.get("radio")?.maxStreamRetries ?? 5;
        if (this.streamRetries >= maxRetries) {
            this.emit("notice", `📴 Lost **${this.source.name}** (the stream keeps failing).`);
            this.stopSource();
            return;
        }
        this.streamRetries++;
        const generation = this.generation;
        this.killFfmpeg();
        setTimeout(() => {
            if (generation !== this.generation || this.destroyed) return;
            logger.radio(`[${this.guild.name}] Reconnecting to ${this.source.name} (try ${this.streamRetries})`);
            this.startStream(generation, false).catch(() => null);
        }, 2000 * this.streamRetries);
    }

    /**
     * @param {number} volume Percent
     */
    setVolume(volume) {
        this.volume = volume;
        if (!this.muted) this.resource?.volume?.setVolume(volume / 100);
    }

    /**
     * Silences the output without changing the volume setting (while seeking).
     * @param {boolean} muted
     */
    setMuted(muted) {
        this.muted = muted;
        this.resource?.volume?.setVolume(muted ? 0 : this.volume / 100);
    }

    /**
     * Channel spacing around the current frequency.
     * @returns {{ step: number, offset: number } | null}
     */
    grid() {
        const source = this.source;
        if (source?.type !== "sdr") return null;
        const lon = source.place?.lon ?? this.tuner?.receiver?.lon ?? null;
        return channelGrid(source.frequency, source.mode, lon);
    }

    /**
     * Moves the current receiver to another frequency without reconnecting.
     * @param {number} frequency Hz
     * @returns {boolean} false if it can't (no receiver playing, or out of its range)
     */
    retuneInPlace(frequency) {
        const source = this.source;
        if (source?.type !== "sdr" || !this.tuner?.retune(frequency)) return false;
        source.frequency = frequency;
        source.band = bandFor(frequency);
        delete source.label;
        this.signal = null;
        return true;
    }

    /**
     * Average signal over the next moment (null if the receiver sent none).
     * @param {number} token Seek token the measure belongs to
     * @returns {Promise<number | null>}
     */
    measureSignal(token) {
        return new Promise((resolve) => {
            const tuner = this.tuner;
            if (!tuner) return resolve(null);
            const levels = [];
            let measuring = false;
            const onSignal = (level) => measuring && Number.isFinite(level) && levels.push(level);
            tuner.on("signal", onSignal);
            setTimeout(() => measuring = true, SEEK_SETTLE_MS);
            setTimeout(() => {
                tuner.off("signal", onSignal);
                if (token !== this.seekToken || !levels.length) return resolve(null);
                levels.sort((a, b) => a - b);
                resolve(levels[Math.floor(levels.length / 2)]);
            }, SEEK_SETTLE_MS + SEEK_MEASURE_MS);
        });
    }

    /**
     * Steps channel by channel until a signal clearly above the noise, like a radio's seek button.
     * Stays on the current receiver (and band profile), wraps around at the edges of the band.
     * @param {1 | -1} direction
     * @param {object} [options]
     * @param {number} [options.token] Reuse a token (scan)
     * @returns {Promise<{ found: boolean, frequency: number, level?: number, aborted?: boolean, reason?: string }>}
     */
    async seek(direction, { token } = {}) {
        const source = this.source;
        if (source?.type !== "sdr" || !this.tuner?.client) return { found: false, frequency: source?.frequency ?? 0, reason: "not listening through a receiver right now" };
        if (token === undefined) {
            this.stopSeeking(null);
            token = this.seekToken;
        }
        const settings = config.get("radio")?.seek ?? {};
        const thresholdDb = settings.thresholdDb ?? 10;
        const strongDbm = settings.strongDbm ?? -80;
        const maxSteps = settings.maxSteps ?? 150;

        // Retuning would move everyone listening through this connection
        if (this.tuner.client?.shared) return { found: false, frequency: source.frequency, reason: "another server is listening through this receiver, so it can't be retuned (◀️ ▶️ switch receivers instead)" };
        const grid = this.grid();
        const start = source.frequency;
        const band = bandFor(start);
        const coverage = this.tuner.coverage() ?? [band.low, band.high];
        const low = Math.max(band.low, coverage[0]);
        const high = Math.min(band.high, coverage[1]);
        const kiwi = this.tuner.receiver?.type === "kiwisdr";

        let frequency = start;
        let floor = Infinity;
        this.seeking = true;
        this.setMuted(true);
        try {
            for (let i = 0; i < maxSteps; i++) {
                frequency = nextChannel(frequency, direction, grid);
                if (frequency > high || frequency < low) frequency = direction > 0 ? nextChannel(low - 1, 1, grid) : nextChannel(high + 1, -1, grid);
                if (frequency === start || frequency > high || frequency < low) break;
                if (!this.retuneInPlace(frequency)) {
                    // The receiver dropped: the tuner is finding another one, on the frequency reached so far
                    if (!this.tuner?.client) return { found: false, frequency: source.frequency, reason: "the receiver dropped during the seek" };
                    break;
                }
                const level = await this.measureSignal(token);
                if (token !== this.seekToken || this.source !== source) return { found: false, frequency, aborted: true };
                if (level === null) continue;
                const aboveNoise = floor !== Infinity && level - floor >= thresholdDb;
                floor = Math.min(floor, level);
                if (aboveNoise || (kiwi && level >= strongDbm)) return { found: true, frequency, level };
            }
            // Nothing: back where it started
            if (this.source === source && source.frequency !== start) this.retuneInPlace(start);
            return { found: false, frequency: source.frequency, reason: "no signal found" };
        } finally {
            if (token === this.seekToken) {
                this.seeking = false;
                this.setMuted(false);
            }
        }
    }

    /**
     * Seeks, stays on what it finds for a while, seeks again... until stopped.
     * @param {1 | -1} direction
     * @param {number} dwellMs
     */
    async startScan(direction, dwellMs) {
        this.stopSeeking(null);
        const token = this.seekToken;
        this.scan = { token, direction, dwellMs };
        let misses = 0;
        while (this.scan?.token === token) {
            const result = await this.seek(direction, { token });
            if (result.aborted || this.scan?.token !== token) return;
            if (!result.found) {
                if (result.reason !== "no signal found" || ++misses >= 2) return this.stopSeeking(result.reason ?? "no signal found");
                continue;
            }
            misses = 0;
            this.emit("scan", result.frequency);
            await new Promise((resolve) => setTimeout(resolve, dwellMs));
        }
    }

    /**
     * Aborts a running seek and scan.
     * @param {string | null} reason Given to "scanend" listeners
     */
    stopSeeking(reason) {
        this.seekToken++;
        if (this.seeking) {
            this.seeking = false;
            this.setMuted(false);
        }
        if (this.scan) {
            this.scan = null;
            this.emit("scanend", reason);
        }
    }

    /** Starts or cancels the countdown to leave an empty channel. */
    checkAlone() {
        const listeners = this.channel.members.filter((member) => !member.user.bot).size;
        if (listeners > 0) {
            clearTimeout(this.aloneTimer);
            this.aloneTimer = null;
            return;
        }
        if (this.aloneTimer) return;
        this.aloneTimer = setTimeout(() => {
            this.emit("notice", "👋 Left the voice channel since nobody was listening.");
            this.destroy();
        }, config.get("radio")?.leaveWhenAloneAfter ?? 60000);
    }

    /** Stops everything and leaves. */
    destroy() {
        if (this.destroyed) return;
        this.destroyed = true;
        clearTimeout(this.aloneTimer);
        this.stopSeeking("left the channel");
        this.stopSource();
        this.player.stop(true);
        try {
            this.connection.destroy();
        } catch { /* already destroyed */ }
        sessions.delete(this.guild.id);
        this.emit("destroyed");
        this.removeAllListeners();
    }

    /** Leaves every voice channel (shutdown). */
    static destroyAll() {
        for (const session of sessions.values()) session.destroy();
    }
}

module.exports = { RadioSession };
