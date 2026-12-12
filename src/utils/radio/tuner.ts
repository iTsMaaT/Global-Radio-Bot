import { EventEmitter } from "node:events";
import config from "../config/configUtils";
import logger from "../log";
import * as directory from "./directory";
import * as receiverStats from "./receiverStats";
import * as capabilities from "./capabilities";
import { PUSH_TO_TALK } from "./bands";
import * as pool from "./pool";

import type { Mode } from "./bands";
// Time a receiver gets to send its first audio
const FIRST_AUDIO_TIMEOUT_MS = 20000;
// Receivers connected to at the same time while looking for one that works
const PARALLEL = 3;
// Once one receiver answers, how long the better ranked ones still have to answer too
const DECISION_GRACE_MS = 1200;
// Digital voice is silent between transmissions: silence is sent instead so the voice connection keeps playing
const SILENCE_TICK_MS = 100;
// Receivers behind a shared relay (proxy.kiwisdr.com): one tried at a time per tuner, and new connections through the
// relay at least this far apart across the whole bot. Its server bans addresses that connect too often.
const RELAY_GAP_MS = 2000;
const relayLastConnect: Map<string, number> = new Map();

/**
 * Plays a frequency from a list of receivers (best first): connects to the first few at once, keeps the best ranked
 * one that sends audio, and does it again with the next ones when it drops (full, kicked, time limit, silence...).
 *
 * Events:
 * - "receiver" (Candidate): now listening through this receiver
 * - "audio" (Buffer, sampleRate): 16-bit LE mono PCM
 * - "signal" (number): dBm (KiwiSDR) or dBFS (OpenWebRX)
 * - "metadata" (object): digital voice talker, DAB programme list... (OpenWebRX)
 * - "decoded" (object | string): output of the secondary decoder (OpenWebRX)
 * - "failover" (Candidate, Error): the receiver that was playing dropped, looking for another one
 * - "end" (Error | null): no receivers left (Error), or stopped (null)
 */
class Tuner extends EventEmitter {
    declare frequency: number;
    declare mode: Mode;
    declare secondary: { mod: string; offset: number; } | null;
    declare pushToTalk: boolean;
    declare silenceTimer: NodeJS.Timeout | null;
    declare candidates: { receiver: directory.Candidate; rank: number; }[];
    declare maxTries: any;
    declare tries: number;
    declare receiver: import("./directory").Candidate | null;
    declare client: import("./pool").Lease | null;
    declare pending: Map<import("./pool").Lease, { receiver: import("./directory").Candidate, rank: number, gotAudio: boolean, profile: string | null, timer: NodeJS.Timeout }>;
    declare decisionTimer: any;
    declare relayTimer: NodeJS.Timeout | null;
    declare stopped: boolean;
    declare lastAudio: number;
    declare profile: string | null;
    declare errors: { receiver: string, reason: string }[];
    declare stallTimer: NodeJS.Timeout | null;
    declare playingSince: number;
    declare signalSum: number;
    declare signalCount: number;

    /**
     * @param options
     * @param options.frequency Hz
     * @param options.mode
     * @param options.candidates Best first
     * @param [options.maxTries]
     * @param [options.secondary] Decoder to run on top of the audio (OpenWebRX)
     */
    constructor({ frequency, mode, candidates, maxTries, secondary = null }: { frequency: number; mode: import("./bands").Mode; candidates: import("./directory").Candidate[]; maxTries?: number; secondary?: { mod: string, offset: number } | null }) {
        super();
        this.frequency = frequency;
        this.mode = mode;
        this.secondary = secondary;
        // Digital voice: a receiver works once it's tuned, audio only comes when someone talks
        this.pushToTalk = PUSH_TO_TALK.has(mode);
        this.silenceTimer = null;
        // Receivers already playing this for another server come first: sharing costs no slot
        const tuning = { frequency, mode, secondary };
        const sharing = candidates.filter((receiver) => pool.shareable(receiver.url, tuning));
        this.candidates = [...sharing, ...candidates.filter((receiver) => !sharing.includes(receiver))].map((receiver, rank) => ({ receiver, rank }));
        this.maxTries = maxTries ?? config.get("radio")?.maxReceiverTries ?? 8;
        this.tries = 0;
        
        this.receiver = null;
        
        this.client = null;
        
        this.pending = new Map();
        this.decisionTimer = null;
        this.relayTimer = null;
        this.stopped = false;
        this.lastAudio = 0;
        /** @type Band profile the OpenWebRX receiver was switched to */
        this.profile = null;
        
        this.errors = [];
        this.stallTimer = null;
        // Current receiver: when it started playing, and its signal average
        this.playingSince = 0;
        this.signalSum = 0;
        this.signalCount = 0;
    }

    start() {
        this.launch();
        const stallSeconds = config.get("radio")?.stallTimeoutSeconds ?? 20;
        this.stallTimer = setInterval(() => {
            if (!this.pushToTalk && this.client && this.lastAudio && Date.now() - this.lastAudio > stallSeconds * 1000)
                this.client.finish(new Error(`no audio for ${stallSeconds} seconds`));
        }, 2000);
        if (this.pushToTalk) {
            this.silenceTimer = setInterval(() => {
                if (!this.client || Date.now() - this.lastAudio < 3 * SILENCE_TICK_MS) return;
                const rate = this.client.sampleRate || 12000;
                this.emit("audio", Buffer.alloc(Math.round((rate * SILENCE_TICK_MS) / 1000) * 2), rate);
            }, SILENCE_TICK_MS);
        }
    }

    /**
     * Connects to more receivers until PARALLEL are being tried, or gives up when there are none left.
     * Receivers behind a busy relay wait their turn: the ones after them go first.
     */
    launch() {
        clearTimeout(this.relayTimer);
        this.relayTimer = null;
        if (this.stopped || this.client) return;
        let retryIn = Infinity;
        for (let i = 0; this.pending.size < PARALLEL && i < this.candidates.length && this.tries < this.maxTries;) {
            const { receiver, rank } = this.candidates[i];
            // Retuned since the list was made: skip receivers that don't reach the new frequency
            if (!directory.covers(receiver, this.frequency, this.mode)) {
                this.candidates.splice(i, 1);
                continue;
            }
            const wait = this.relayWait(receiver);
            if (wait > 0) {
                retryIn = Math.min(retryIn, wait);
                i++;
                continue;
            }
            this.candidates.splice(i, 1);
            if (!this.connect(receiver, rank)) continue;
            this.tries++;
        }
        // Waiting for the relay's gap (a busy relay is retried when its receiver closes)
        if (retryIn !== Infinity && this.pending.size < PARALLEL) this.relayTimer = setTimeout(() => this.launch(), retryIn);
        if (!this.pending.size && !this.relayTimer) {
            const summary = this.errors.slice(-3).map((error) => `${error.receiver}: ${error.reason}`).join("; ");
            this.end(new Error(this.errors.length ? `no receiver worked (${summary})` : "no receiver covers this frequency right now"));
        }
    }

    /**
     * How long to wait before connecting to this receiver because of its relay: 0 (no relay, or free), Infinity (this
     * tuner is already trying a receiver behind it) or the rest of the gap since the bot's last connection through it.
     * @param receiver
     */
    relayWait(receiver: import("./directory").Candidate): number {
        const group = directory.failureGroup(receiver.url);
        if (group === receiver.url) return 0;
        // Joining a connection the bot already has opens nothing
        if (pool.shareable(receiver.url, { frequency: this.frequency, mode: this.mode, secondary: this.secondary })) return 0;
        if ([...this.pending.values()].some((entry) => directory.failureGroup(entry.receiver.url) === group)) return Infinity;
        return Math.max(0, (relayLastConnect.get(group) ?? 0) + RELAY_GAP_MS - Date.now());
    }

    /**
     * @param receiver
     * @param rank
     * @returns false if the bot keeps off this receiver for now (slot limits)
     */
    connect(receiver: import("./directory").Candidate, rank: number): boolean {
        const tuning = { frequency: this.frequency, mode: this.mode, profiles: receiver.profiles, secondary: this.secondary };
        const refused = pool.refusal(receiver.url, tuning);
        if (refused) {
            this.errors.push({ receiver: receiver.name, reason: refused });
            return false;
        }
        const group = directory.failureGroup(receiver.url);
        if (group !== receiver.url && !pool.shareable(receiver.url, tuning)) relayLastConnect.set(group, Date.now());
        const client = pool.acquire(receiver, tuning);
        const entry = { receiver, rank, gotAudio: false, profile: null as string | null, timer: setTimeout(() => client.finish(new Error("no audio received")), FIRST_AUDIO_TIMEOUT_MS) };
        this.pending.set(client, entry);

        const answered = () => {
            if (!this.pending.has(client) || entry.gotAudio) return;
            entry.gotAudio = true;
            clearTimeout(entry.timer);
            // The best ranked receiver still trying wins right away, others wait a bit for it
            const bestRank = Math.min(...[...this.pending.values()].map((other) => other.rank));
            if (rank === bestRank) this.decide();
            else this.decisionTimer ??= setTimeout(() => this.decide(), DECISION_GRACE_MS);
        };
        client.on("audio", (pcm, rate) => {
            if (client !== this.client) return answered();
            this.lastAudio = Date.now();
            this.emit("audio", pcm, rate);
        });
        if (this.pushToTalk) client.on("ready", answered);
        client.on("capabilities", (modes) => capabilities.remember(receiver.url, modes));
        client.on("metadata", (value) => client === this.client && this.emit("metadata", value));
        client.on("decoded", (value) => client === this.client && this.emit("decoded", value));
        client.on("signal", (level) => {
            if (client !== this.client) return;
            this.signalSum += level;
            this.signalCount++;
            this.emit("signal", level);
        });
        client.on("profile", (name) => entry.profile = name);
        client.on("close", (reason) => this.onClose(client, entry, reason));
        client.start();
        return true;
    }

    /** Keeps the best ranked receiver that sent audio and hangs up on the others. */
    decide() {
        clearTimeout(this.decisionTimer);
        this.decisionTimer = null;
        if (this.stopped || this.client) return;
        const ready = [...this.pending.entries()].filter(([, entry]) => entry.gotAudio).sort((a, b) => a[1].rank - b[1].rank);
        if (!ready.length) return;
        const [client, entry] = ready[0];

        for (const [other, otherEntry] of this.pending) {
            clearTimeout(otherEntry.timer);
            // The ones that also answered worked too
            if (otherEntry.gotAudio) receiverStats.recordSuccess(otherEntry.receiver);
            if (other !== client) other.stop();
        }
        this.pending.clear();
        this.client = client;
        this.receiver = entry.receiver;
        this.profile = entry.profile;
        this.lastAudio = Date.now();
        this.playingSince = Date.now();
        this.signalSum = 0;
        this.signalCount = 0;
        logger.radio(`Listening to ${entry.receiver.name} (${entry.receiver.url})`);
        this.emit("receiver", entry.receiver);
    }

    /**
     * @param client
     * @param entry
     * @param reason
     */
    onClose(client: import("./pool").Lease, entry: { receiver: import("./directory").Candidate, gotAudio: boolean, timer: NodeJS.Timeout }, reason: Error | null) {
        clearTimeout(entry.timer);
        if (this.stopped || !reason) return;
        const { receiver } = entry;
        logger.radio(`${receiver.name} (${receiver.url}) stopped: ${reason.message}`);
        // A missing decoder isn't a failure: the receiver is skipped for that mode from now on
        const unsupported = (reason as any).unsupported === true;
        if (!unsupported) directory.markFailed(receiver.url, reason);
        this.errors.push({ receiver: receiver.name, reason: reason.message });

        if (client === this.client) {
            // It played, then dropped: find another one (that doesn't count against the tries)
            this.recordPlaying(reason);
            this.client = null;
            this.receiver = null;
            this.tries = Math.max(0, this.tries - 1);
            this.emit("failover", receiver, reason);
            setTimeout(() => this.launch(), 500);
        } else if (this.pending.delete(client)) {
            if (!entry.gotAudio && !unsupported) receiverStats.recordFailure(receiver, reason);
            if ([...this.pending.values()].some((other) => other.gotAudio)) this.decide();
            else this.launch();
        }
    }

    /**
     * Saves how the current receiver did.
     * @param reason Why it stopped (null: stopped by the bot)
     */
    recordPlaying(reason: Error | null) {
        if (!this.receiver || !this.playingSince) return;
        receiverStats.recordSession(this.receiver, {
            seconds: (Date.now() - this.playingSince) / 1000,
            signal: this.signalCount ? this.signalSum / this.signalCount : null,
            reason,
        });
        this.playingSince = 0;
    }

    /**
     * Frequencies the current receiver can reach without reconnecting, or null.
     * @returns Hz
     */
    coverage(): [number, number] | null {
        if (!this.client || !this.receiver) return null;
        if (this.receiver.type === "openwebrx") return this.client.coverage(this.mode);
        const ranges = this.receiver.bands.filter(([low, high]) => this.frequency >= low && this.frequency <= high);
        return ranges.length ? [ranges[0][0], Math.min(ranges[0][1], 30e6)] : null;
    }

    /**
     * Moves the current receiver to another frequency (same mode), without reconnecting.
     * @param frequency Hz
     * @returns false if the receiver can't reach it (or there is none right now)
     */
    retune(frequency: number): boolean {
        if (!this.client || !this.receiver || this.stopped) return false;
        if (!directory.covers(this.receiver, frequency, this.mode)) return false;
        if (!this.client.retune(frequency)) return false;
        this.frequency = frequency;
        this.lastAudio = Date.now();
        return true;
    }

    /** @param reason */
    end(reason: Error | null) {
        if (this.stopped) return;
        this.stopped = true;
        clearInterval(this.stallTimer);
        clearInterval(this.silenceTimer);
        clearTimeout(this.decisionTimer);
        clearTimeout(this.relayTimer);
        this.emit("end", reason);
    }

    /** Disconnects for good. */
    stop() {
        if (this.stopped) return;
        this.recordPlaying(null);
        const clients = [this.client, ...this.pending.keys()].filter((client): client is import("./pool").Lease => client !== null);
        for (const entry of this.pending.values()) clearTimeout(entry.timer);
        this.pending.clear();
        this.client = null;
        this.end(null);
        for (const client of clients) client.stop();
    }
}

export { Tuner };
