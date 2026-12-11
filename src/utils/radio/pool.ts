import { EventEmitter } from "node:events";
import config from "../config/configUtils";
import { KiwiSdrClient } from "./kiwisdr";
import { OpenWebRxClient } from "./openwebrx";

/**
 * Receiver connections shared between servers, so the bot is gentle with volunteers' receivers:
 *
 * - servers listening to the same frequency (and mode, and decoder) on the same receiver share one connection
 * - the bot opens at most `radio.maxSlotsPerReceiver` connections per receiver (default 1)
 * - and at most `radio.maxReceiverConnections` connections in all (default 150)
 *
 * Each user of a connection holds a Lease, which looks like a client to the tuner. The connection closes when the last
 * lease is let go.
 */

const EVENTS = ["audio", "signal", "profile", "ready", "capabilities", "metadata", "decoded"];

export type Tuning = {
    frequency: number;
    mode: import("./bands").Mode;
    profiles?: import("./openwebrx").OwrxProfile[];
    secondary?: { mod: string, offset: number } | null;
};
export type Connection = {
    key: string;
    url: string;
    client: KiwiSdrClient | OpenWebRxClient;
    leases: Set<Lease>;
    started: boolean;
};


/** @type key -> connection */
const connections: Map<string, Connection> = new Map();

function limits() {
    const radio = config.get("radio") ?? {};
    return { perReceiver: radio.maxSlotsPerReceiver ?? 1, total: radio.maxReceiverConnections ?? 150 };
}

/**
 * @param url
 * @param tuning
 */
function keyOf(url: string, { frequency, mode, secondary }: Tuning): string {
    return `${url}|${Math.round(frequency)}|${mode}|${secondary ? `${secondary.mod}@${secondary.offset}` : ""}`;
}

/**
 * @param url
 * @returns Connections open to a receiver
 */
function openTo(url: string): number {
    let count = 0;
    for (const connection of connections.values()) if (connection.url === url) count++;
    return count;
}

/**
 * Whether there's already a connection to share for this.
 * @param url
 * @param tuning
 */
function shareable(url: string, tuning: Tuning): boolean {
    const connection = connections.get(keyOf(url, tuning));
    return Boolean(connection && !connection.client.closed);
}

/**
 * Why the bot can't use a receiver for this right now, or null if it can.
 * @param url
 * @param tuning
 */
function refusal(url: string, tuning: Tuning): string | null {
    if (shareable(url, tuning)) return null;
    const { perReceiver, total } = limits();
    if (openTo(url) >= perReceiver) return "the bot already uses this receiver for another frequency";
    if (connections.size >= total) return "the bot is using as many receivers as it allows itself right now";
    return null;
}

/**
 * A connection for this tuning: the shared one if it exists, else a new one. Call refusal() first.
 * @param receiver
 * @param tuning
 */
function acquire(receiver: { url: string, type: "kiwisdr" | "openwebrx" }, tuning: Tuning): Lease {
    const key = keyOf(receiver.url, tuning);
    let connection = connections.get(key);
    if (!connection || connection.client.closed) {
        const client = receiver.type === "kiwisdr" ? new KiwiSdrClient(receiver.url, tuning) : new OpenWebRxClient(receiver.url, tuning);
        connection = { key, url: receiver.url, client, leases: new Set(), started: false };
        connections.set(key, connection);
        const opened = connection;
        for (const event of EVENTS) client.on(event, (...args) => { for (const lease of opened.leases) lease.emit(event, ...args); });
        client.on("close", (reason) => {
            if (connections.get(opened.key) === opened) connections.delete(opened.key);
            for (const lease of [...opened.leases]) lease.detach(reason);
        });
    }
    const lease = new Lease(connection, receiver.type);
    connection.leases.add(lease);
    return lease;
}

/**
 * Drops every connection to receivers matching a test (a receiver was blocked): their listeners move on to other receivers.
 * @param matches Receiver URL -> whether to drop it
 * @param reason
 * @returns Connections dropped
 */
function closeMatching(matches: (url: string) => boolean, reason: string): number {
    let count = 0;
    for (const connection of [...connections.values()]) {
        if (!matches(connection.url)) continue;
        count++;
        for (const lease of [...connection.leases]) lease.finish(new Error(reason));
    }
    return count;
}

/** @returns */
function stats(): { connections: number, listeners: number, shared: number } {
    let listeners = 0;
    let shared = 0;
    for (const connection of connections.values()) {
        listeners += connection.leases.size;
        if (connection.leases.size > 1) shared++;
    }
    return { connections: connections.size, listeners, shared };
}

/**
 * One user's handle on a (maybe shared) receiver connection. Same events and methods as a client; finish() and stop()
 * only let go of this handle.
 */
class Lease extends EventEmitter {
    declare connection: Connection;
    declare type: "kiwisdr" | "openwebrx";
    declare closed: boolean;

    /**
     * @param connection
     * @param type
     */
    constructor(connection: Connection, type: "kiwisdr" | "openwebrx") {
        super();
        this.connection = connection;
        this.type = type;
        this.closed = false;
    }

    /** @returns */
    get client(): KiwiSdrClient | OpenWebRxClient {
        return this.connection.client;
    }

    /** Whether another server uses this connection too. */
    get shared() {
        return this.connection.leases.size > 1;
    }

    get sampleRate() {
        return this.client.sampleRate;
    }

    get metadata() {
        return (this.client as any).metadata ?? {};
    }

    get audioServiceId() {
        return (this.client as any).audioServiceId ?? null;
    }

    start() {
        const connection = this.connection;
        if (!connection.started) {
            connection.started = true;
            connection.client.start();
            return;
        }
        // Joining a connection that's already up: repeat what the newcomer missed
        setImmediate(() => {
            if (this.closed) return;
            const client = (connection.client as any);
            if (client.supported) this.emit("capabilities", client.supported);
            if (client.ready) this.emit("ready");
        });
    }

    /**
     * The connection closed, for everyone.
     * @param reason
     */
    detach(reason: Error | null) {
        if (this.closed) return;
        this.closed = true;
        this.connection.leases.delete(this);
        this.emit("close", reason);
    }

    /**
     * Lets go of the connection (it closes if nobody else uses it).
     * @param reason Reported to this lease's listeners only
     */
    finish(reason: Error | null) {
        if (this.closed) return;
        this.closed = true;
        const connection = this.connection;
        connection.leases.delete(this);
        if (!connection.leases.size) {
            if (connections.get(connection.key) === connection) connections.delete(connection.key);
            connection.client.stop();
        }
        this.emit("close", reason);
    }

    stop() {
        this.finish(null);
    }

    /**
     * Retunes, only when nobody else shares the connection.
     * @param frequency
     */
    retune(frequency: number): boolean {
        if (this.closed || this.shared) return false;
        const connection = this.connection;
        if (!connection.client.retune(frequency)) return false;
        // Filed under its new frequency, so others can share it
        connections.delete(connection.key);
        connection.key = keyOf(connection.url, { frequency, mode: connection.client.mode, secondary: (connection.client as any).secondary ?? null });
        // Someone else already has that frequency on this receiver: keep counting this one, without sharing it
        if (connections.has(connection.key)) connection.key += `#${Date.now()}`;
        connections.set(connection.key, connection);
        return true;
    }

    /**
     * @param mode
     */
    coverage(mode: import("./bands").Mode): [number, number] | null {
        return this.client instanceof OpenWebRxClient ? this.client.coverage(mode) : null;
    }

    /**
     * DAB / HD Radio programme, only when nobody else shares the connection.
     * @param id
     */
    selectService(id: number): boolean {
        if (this.closed || this.shared || !(this.client instanceof OpenWebRxClient)) return false;
        this.client.selectService(id);
        return true;
    }

    /**
     * @param args See KiwiSdrClient / OpenWebRxClient captureWaterfall
     */
    captureWaterfall(...args: any[]): Promise<{ rows: Float32Array[], low: number, high: number }> {
        return (this.client as any).captureWaterfall(...args);
    }
}

export { acquire, refusal, shareable, openTo, closeMatching, stats, Lease };
