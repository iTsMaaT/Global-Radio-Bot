import { EventEmitter } from "node:events";
import { ChannelType } from "discord.js";
import {
    joinVoiceChannel, createAudioPlayer, createAudioResource, entersState,
    AudioPlayerStatus, NoSubscriberBehavior, StreamType, VoiceConnectionStatus,
} from "@discordjs/voice";
import config from "../config/configUtils";
import logger from "../log";
import { PcmTranscoder, StreamDecoder } from "./audio";
import { StreamRefused } from "./streamSafety";
import { Tuner } from "./tuner";
import * as digital from "./digital";
import { formatFrequency, bandFor, channelGrid, nextChannel } from "./bands";

import type { Guild, GuildTextBasedChannel, VoiceBasedChannel } from "discord.js";
import type { AudioPlayer, VoiceConnection } from "@discordjs/voice";
// Time an internet stream gets to start playing
const STREAM_START_TIMEOUT_MS = 20000;
// Seek: the S-meter needs a moment after a retune, then it's averaged for a bit
const SEEK_SETTLE_MS = 350;
const SEEK_MEASURE_MS = 650;

export type SdrSource = {
    type: "sdr";
    frequency: number;
    mode: import("./bands").Mode;
    band: import("./bands").Band;
    candidates: import("./directory").Candidate[];
    /** Listener location */
    place: import("./geo").Place | null;
    /** Receivers were picked near this point (the transmitter) instead */
    near?: { lat: number, lon: number } | null;
    /** Preset / station name */
    label?: string;
};
export type StreamSource = {
    type: "stream";
    url: string;
    name: string;
    station?: import("./radioBrowser").Station;
    /** Why this stream (FM fallback...) */
    note?: string;
    /** FM frequency it stands in for */
    frequency?: number;
    /** Listener location it was found for (FM): lets the "Over the air" button find receivers */
    place?: import("./geo").Place | null;
};
export type Source = (SdrSource | StreamSource) & { requestedBy: string };


/** @type guild id -> session */
const sessions: Map<string, RadioSession> = new Map();

/**
 * One guild's radio: a voice connection, an audio player and whatever is tuned in.
 *
 * Events: "notice" (string): something listeners should know (receiver switched, stream lost...),
 * "scan" (number): the scan stopped on a frequency, "scanend" (string | null): the scan stopped (why), "destroyed",
 * "receiverlimit": a receiver session reached receiverSessionLimitMinutes (play.ts frees the receiver or asks).
 */
class RadioSession extends EventEmitter {
    declare guild: Guild;
    declare channel: VoiceBasedChannel;
    declare textChannel: GuildTextBasedChannel | null;
    declare volume: any;
    declare source: Source | null;
    declare tuner: Tuner | null;
    declare audio: PcmTranscoder | StreamDecoder | null;
    declare audioRate: number;
    declare resource: import("@discordjs/voice").AudioResource | null;
    declare signal: number | null;
    declare streamTitle: string | null;
    declare lastTalker: { text: string, at: number } | null;
    /** When the waterfall was last captured (they're rate-limited) */
    declare lastWaterfall?: number;
    declare startedAt: number;
    declare streamRetries: number;
    declare destroyed: boolean;
    declare aloneTimer: NodeJS.Timeout | null;
    declare generation: number;
    declare seekToken: number;
    declare seeking: boolean;
    declare scan: { token: number, direction: 1 | -1, dwellMs: number } | null;
    declare muted: boolean;
    declare player: AudioPlayer;
    declare connection: VoiceConnection;
    /** Set once play.ts forwards this session's notices to the text channel */
    declare noticesHooked?: boolean;
    /** Fires "receiverlimit" when a receiver session has run for receiverSessionLimitMinutes */
    declare receiverLimitTimer: NodeJS.Timeout | null;
    /** Pending "Still listening?" question: stops the session when it runs out */
    declare checkin: { message: import("discord.js").Message | null, timer: NodeJS.Timeout } | null;

    /**
     * @param channel
     * @param textChannel Where notices go
     */
    constructor(channel: import("discord.js").VoiceBasedChannel, textChannel: import("discord.js").GuildTextBasedChannel | null) {
        super();
        this.guild = channel.guild;
        this.channel = channel;
        this.textChannel = textChannel;
        this.volume = config.get("radio")?.defaultVolume ?? 100;
        
        this.source = null;
        
        this.tuner = null;
        /** @type What feeds the audio player */
        this.audio = null;
        this.audioRate = 0;
        
        this.resource = null;
        
        this.signal = null;
        /** @type ICY title of an internet stream */
        this.streamTitle = null;
        /** @type Last digital voice talker */
        this.lastTalker = null;
        this.startedAt = 0;
        this.streamRetries = 0;
        this.destroyed = false;
        this.aloneTimer = null;
        this.generation = 0;
        // Bumped to abort a running seek / scan
        this.seekToken = 0;
        this.seeking = false;
        
        this.scan = null;
        this.muted = false;
        this.receiverLimitTimer = null;
        this.checkin = null;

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
     * @param channel
     * @param textChannel
     */
    static async join(channel: import("discord.js").VoiceBasedChannel, textChannel: import("discord.js").GuildTextBasedChannel | null): Promise<RadioSession> {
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
     * @param guildId
     */
    static get(guildId: string): RadioSession | undefined {
        return sessions.get(guildId);
    }

    /** @returns */
    static all(): RadioSession[] {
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
        this.clearReceiverLimit();
        const tuner = this.tuner;
        this.tuner = null;
        tuner?.removeAllListeners();
        tuner?.stop();
        this.stopAudio();
        this.player.stop(true);
    }

    stopAudio() {
        const audio = this.audio;
        this.audio = null;
        this.audioRate = 0;
        this.resource = null;
        audio?.removeAllListeners();
        audio?.close();
    }

    /**
     * @param audio
     */
    playAudio(audio: PcmTranscoder | StreamDecoder) {
        this.audio = audio;
        audio.on("error", (error) => logger.warning(`[${this.guild.name}] Audio conversion failed: ${error.message}`));
        this.resource = createAudioResource(audio.output, { inputType: StreamType.Raw, inlineVolume: true });
        this.resource.volume?.setVolume(this.muted ? 0 : this.volume / 100);
        this.player.play(this.resource);
    }

    /**
     * Tunes a frequency through public receivers. Resolves once a receiver plays, rejects when none does.
     * @param source
     */
    playSdr(source: SdrSource & { requestedBy: string }): Promise<import("./directory").Candidate> {
        this.stopSource();
        const generation = this.generation;
        this.source = source;
        this.startedAt = Date.now();
        const tuner = new Tuner({ frequency: source.frequency, mode: source.mode, candidates: source.candidates });
        this.tuner = tuner;
        this.armReceiverLimit();
        const filter = config.get("radio")?.sdrAudioFilter || undefined;

        tuner.on("audio", (pcm, rate) => {
            if (generation !== this.generation) return;
            if (!(this.audio instanceof PcmTranscoder) || this.audioRate !== rate || this.audio.closed) {
                this.stopAudio();
                this.audioRate = rate;
                this.playAudio(new PcmTranscoder(rate, filter));
            }
            (this.audio as PcmTranscoder).write(pcm);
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

    /**
     * (Re)starts the countdown of receiverSessionLimitMinutes, after which "receiverlimit" fires. Someone in an idle
     * channel shouldn't hold a volunteer's receiver for days.
     */
    armReceiverLimit() {
        this.clearReceiverLimit();
        const minutes = config.get("radio")?.receiverSessionLimitMinutes ?? 120;
        if (!(minutes > 0)) return;
        this.receiverLimitTimer = setTimeout(() => {
            this.receiverLimitTimer = null;
            if (this.source?.type === "sdr" && !this.destroyed) this.emit("receiverlimit");
        }, minutes * 60000);
    }

    /** Cancels the receiver session countdown and any pending "Still listening?" question. */
    clearReceiverLimit() {
        clearTimeout(this.receiverLimitTimer ?? undefined);
        this.receiverLimitTimer = null;
        const checkin = this.checkin;
        this.checkin = null;
        if (!checkin) return;
        clearTimeout(checkin.timer);
        checkin.message?.edit({ components: [] }).catch(() => null);
    }

    /** Drops the current receiver and moves on to the next one. */
    nextReceiver() {
        if (!this.tuner?.client) return false;
        this.tuner.client.finish(new Error("skipped by a listener"));
        return true;
    }

    /**
     * Plays an internet stream. Resolves once audio comes out, rejects if it doesn't start.
     * @param source
     */
    playStream(source: StreamSource & { requestedBy: string }): Promise<void> {
        this.stopSource();
        this.source = source;
        this.startedAt = Date.now();
        this.streamRetries = 0;
        return this.startStream(this.generation, true);
    }

    /**
     * @param generation
     * @param first
     */
    startStream(generation: number, first: boolean): Promise<void> {
        const source = (this.source as StreamSource);
        const audio = new StreamDecoder(source.url);
        audio.on("title", (title) => this.streamTitle = title);
        this.playAudio(audio);

        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => fail(new Error("the stream didn't start")), STREAM_START_TIMEOUT_MS);
            const fail = (error: Error) => {
                clearTimeout(timer);
                if (generation !== this.generation) return resolve();
                if (first) {
                    this.stopSource();
                    reject(error);
                }
            };
            audio.once("start", () => {
                clearTimeout(timer);
                this.streamRetries = 0;
                resolve();
            });
            audio.once("end", (error) => {
                const reason = error?.message?.replace(/^Failed to open input: /, "");
                if (error) logger.radio(`[${this.guild.name}] Stream ${source.url} failed: ${reason}`);
                // Only refusals are explained: other errors ("connection refused", "timed out"...) would tell whoever
                // typed the URL what answers at that address. The details are in the log
                fail(new Error(error instanceof StreamRefused ? error.message : error ? "the stream couldn't be played" : "the stream ended"));
            });
        });
    }

    /** The player ran out of audio: reconnect the internet stream, or respawn the transcoder for receivers. */
    onIdle() {
        if (this.destroyed || !this.source) return;
        if (this.source.type === "sdr") {
            // The next receiver audio starts a new transcoder
            this.stopAudio();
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
        this.stopAudio();
        const source = this.source as StreamSource;
        setTimeout(() => {
            if (generation !== this.generation || this.destroyed) return;
            logger.radio(`[${this.guild.name}] Reconnecting to ${source.name} (try ${this.streamRetries})`);
            this.startStream(generation, false).catch(() => null);
        }, 2000 * this.streamRetries);
    }

    /**
     * @param volume Percent
     */
    setVolume(volume: number) {
        this.volume = volume;
        if (!this.muted) this.resource?.volume?.setVolume(volume / 100);
    }

    /**
     * Silences the output without changing the volume setting (while seeking).
     * @param muted
     */
    setMuted(muted: boolean) {
        this.muted = muted;
        this.resource?.volume?.setVolume(muted ? 0 : this.volume / 100);
    }

    /**
     * Channel spacing around the current frequency.
     */
    grid(): { step: number, offset: number } | null {
        const source = this.source;
        if (source?.type !== "sdr") return null;
        const lon = source.place?.lon ?? this.tuner?.receiver?.lon ?? null;
        return channelGrid(source.frequency, source.mode, lon);
    }

    /**
     * Moves the current receiver to another frequency without reconnecting.
     * @param frequency Hz
     * @returns false if it can't (no receiver playing, or out of its range)
     */
    retuneInPlace(frequency: number): boolean {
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
     * @param token Seek token the measure belongs to
     */
    measureSignal(token: number): Promise<number | null> {
        return new Promise((resolve) => {
            const tuner = this.tuner;
            if (!tuner) return resolve(null);
            const levels: number[] = [];
            let measuring = false;
            const onSignal = (level: number) => measuring && Number.isFinite(level) && levels.push(level);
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
     * @param direction
     * @param [options]
     * @param [options.token] Reuse a token (scan)
     */
    async seek(direction: 1 | -1, { token }: { token?: number } = {}): Promise<{ found: boolean, frequency: number, level?: number, aborted?: boolean, reason?: string }> {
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
        // Not null: the source is a frequency
        const grid = this.grid()!;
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
     * @param direction
     * @param dwellMs
     */
    async startScan(direction: 1 | -1, dwellMs: number) {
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
     * @param reason Given to "scanend" listeners
     */
    stopSeeking(reason: string | null) {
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

export { RadioSession };
