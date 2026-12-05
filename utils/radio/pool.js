const { EventEmitter } = require("node:events");
const config = require("@utils/config/configUtils");
const { KiwiSdrClient } = require("./kiwisdr");
const { OpenWebRxClient } = require("./openwebrx");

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

/**
 * @typedef {object} Tuning
 * @property {number} frequency
 * @property {import("./bands").Mode} mode
 * @property {import("./openwebrx").OwrxProfile[]} [profiles]
 * @property {{ mod: string, offset: number } | null} [secondary]
 *
 * @typedef {object} Connection
 * @property {string} key
 * @property {string} url
 * @property {KiwiSdrClient | OpenWebRxClient} client
 * @property {Set<Lease>} leases
 * @property {boolean} started
 */

/** @type {Map<string, Connection>} key -> connection */
const connections = new Map();

function limits() {
    const radio = config.get("radio") ?? {};
    return { perReceiver: radio.maxSlotsPerReceiver ?? 1, total: radio.maxReceiverConnections ?? 150 };
}

/**
 * @param {string} url
 * @param {Tuning} tuning
 * @returns {string}
 */
function keyOf(url, { frequency, mode, secondary }) {
    return `${url}|${Math.round(frequency)}|${mode}|${secondary ? `${secondary.mod}@${secondary.offset}` : ""}`;
}

/**
 * @param {string} url
 * @returns {number} Connections open to a receiver
 */
function openTo(url) {
    let count = 0;
    for (const connection of connections.values()) if (connection.url === url) count++;
    return count;
}

/**
 * Whether there's already a connection to share for this.
 * @param {string} url
 * @param {Tuning} tuning
 * @returns {boolean}
 */
function shareable(url, tuning) {
    const connection = connections.get(keyOf(url, tuning));
    return Boolean(connection && !connection.client.closed);
}

/**
 * Why the bot can't use a receiver for this right now, or null if it can.
 * @param {string} url
 * @param {Tuning} tuning
 * @returns {string | null}
 */
function refusal(url, tuning) {
    if (shareable(url, tuning)) return null;
    const { perReceiver, total } = limits();
    if (openTo(url) >= perReceiver) return "the bot already uses this receiver for another frequency";
    if (connections.size >= total) return "the bot is using as many receivers as it allows itself right now";
    return null;
}

/**
 * A connection for this tuning: the shared one if it exists, else a new one. Call refusal() first.
 * @param {{ url: string, type: "kiwisdr" | "openwebrx" }} receiver
 * @param {Tuning} tuning
 * @returns {Lease}
 */
function acquire(receiver, tuning) {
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

/** @returns {{ connections: number, listeners: number, shared: number }} */
function stats() {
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
    /**
     * @param {Connection} connection
     * @param {"kiwisdr" | "openwebrx"} type
     */
    constructor(connection, type) {
        super();
        this.connection = connection;
        this.type = type;
        this.closed = false;
    }

    /** @returns {KiwiSdrClient | OpenWebRxClient} */
    get client() {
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
        return /** @type {any} */ (this.client).metadata ?? {};
    }

    get audioServiceId() {
        return /** @type {any} */ (this.client).audioServiceId ?? null;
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
            const client = /** @type {any} */ (connection.client);
            if (client.supported) this.emit("capabilities", client.supported);
            if (client.ready) this.emit("ready");
        });
    }

    /**
     * The connection closed, for everyone.
     * @param {Error | null} reason
     */
    detach(reason) {
        if (this.closed) return;
        this.closed = true;
        this.connection.leases.delete(this);
        this.emit("close", reason);
    }

    /**
     * Lets go of the connection (it closes if nobody else uses it).
     * @param {Error | null} reason Reported to this lease's listeners only
     */
    finish(reason) {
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
     * @param {number} frequency
     * @returns {boolean}
     */
    retune(frequency) {
        if (this.closed || this.shared) return false;
        const connection = this.connection;
        if (!connection.client.retune(frequency)) return false;
        // Filed under its new frequency, so others can share it
        connections.delete(connection.key);
        connection.key = keyOf(connection.url, { frequency, mode: connection.client.mode, secondary: /** @type {any} */ (connection.client).secondary ?? null });
        // Someone else already has that frequency on this receiver: keep counting this one, without sharing it
        if (connections.has(connection.key)) connection.key += `#${Date.now()}`;
        connections.set(connection.key, connection);
        return true;
    }

    /**
     * @param {import("./bands").Mode} mode
     * @returns {[number, number] | null}
     */
    coverage(mode) {
        return this.client instanceof OpenWebRxClient ? this.client.coverage(mode) : null;
    }

    /**
     * DAB / HD Radio programme, only when nobody else shares the connection.
     * @param {number} id
     * @returns {boolean}
     */
    selectService(id) {
        if (this.closed || this.shared || !(this.client instanceof OpenWebRxClient)) return false;
        this.client.selectService(id);
        return true;
    }

    /**
     * @param {...any} args See KiwiSdrClient / OpenWebRxClient captureWaterfall
     * @returns {Promise<{ rows: Float32Array[], low: number, high: number }>}
     */
    captureWaterfall(...args) {
        return /** @type {any} */ (this.client).captureWaterfall(...args);
    }
}

module.exports = { acquire, refusal, shareable, stats, Lease };
