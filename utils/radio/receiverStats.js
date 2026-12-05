const logger = require("@utils/log");
const { getDb } = require("@utils/db");

/**
 * How each public receiver behaved for the bot (receiver_stats table of data/bot.db), used to rank receivers.
 *
 * - success: connected and sent audio
 * - failure: never sent audio (down, unreachable, password, bad band...)
 * - busy: full, or another listener had it on another band (not held against it)
 * - drop: played, then stopped by itself before the listener was done (time limits and skips don't count)
 *
 * @typedef {object} ReceiverStats
 * @property {string} url
 * @property {string | null} name
 * @property {number} successes
 * @property {number} failures
 * @property {number} busy
 * @property {number} drops
 * @property {number} listenSeconds
 * @property {number} signalSum Sum of the per-session average signal (dBm on KiwiSDR, dBFS on OpenWebRX)
 * @property {number} signalCount
 * @property {number | null} lastSuccess
 * @property {number | null} lastFailure
 * @property {string | null} lastError
 */

const BUSY = /full|busy|too many users|other listener|refused the connection|tuned to another band|someone switched/i;
const NORMAL_END = /time limit|skipped by a listener/i;
// Mid-session, only another listener retuning an OpenWebRX isn't the receiver's fault (a KiwiSDR saying "full" then is a kick)
const NOT_ITS_FAULT = /another band|someone switched/i;
// Prior: an unknown receiver counts as PRIOR_SUCCESSES successes and PRIOR_FAILURES failures
const PRIOR_SUCCESSES = 3;
const PRIOR_FAILURES = 1;

/** @type {Map<string, ReceiverStats> | null} */
let cache = null;

/** @returns {Map<string, ReceiverStats>} */
function load() {
    if (cache) return cache;
    cache = new Map();
    try {
        for (const row of getDb().prepare("SELECT * FROM receiver_stats").all()) {
            cache.set(row.url, {
                url: row.url,
                name: row.name,
                successes: Number(row.successes),
                failures: Number(row.failures),
                busy: Number(row.busy),
                drops: Number(row.drops),
                listenSeconds: Number(row.listen_seconds),
                signalSum: Number(row.signal_sum),
                signalCount: Number(row.signal_count),
                lastSuccess: row.last_success === null ? null : Number(row.last_success),
                lastFailure: row.last_failure === null ? null : Number(row.last_failure),
                lastError: row.last_error,
            });
        }
    } catch (error) {
        logger.warning(`Couldn't read the receiver stats: ${error.message}`);
    }
    return cache;
}

/**
 * @param {{ url: string, name?: string }} receiver
 * @returns {ReceiverStats}
 */
function entry(receiver) {
    const stats = load();
    let current = stats.get(receiver.url);
    if (!current) {
        current = {
            url: receiver.url, name: receiver.name ?? null, successes: 0, failures: 0, busy: 0, drops: 0, listenSeconds: 0,
            signalSum: 0, signalCount: 0, lastSuccess: null, lastFailure: null, lastError: null,
        };
        stats.set(receiver.url, current);
    }
    if (receiver.name) current.name = receiver.name;
    return current;
}

/** @param {ReceiverStats} stats */
function save(stats) {
    try {
        getDb().prepare(`
            INSERT INTO receiver_stats (url, name, successes, failures, busy, drops, listen_seconds, signal_sum, signal_count, last_success, last_failure, last_error)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(url) DO UPDATE SET
                name = excluded.name, successes = excluded.successes, failures = excluded.failures, busy = excluded.busy, drops = excluded.drops,
                listen_seconds = excluded.listen_seconds, signal_sum = excluded.signal_sum, signal_count = excluded.signal_count,
                last_success = excluded.last_success, last_failure = excluded.last_failure, last_error = excluded.last_error
        `).run(stats.url, stats.name, stats.successes, stats.failures, stats.busy, stats.drops, stats.listenSeconds, stats.signalSum,
            stats.signalCount, stats.lastSuccess, stats.lastFailure, stats.lastError);
    } catch (error) {
        logger.warning(`Couldn't save the receiver stats: ${error.message}`);
    }
}

/**
 * The receiver connected and sent audio.
 * @param {{ url: string, name?: string }} receiver
 */
function recordSuccess(receiver) {
    const stats = entry(receiver);
    stats.successes++;
    stats.lastSuccess = Date.now();
    save(stats);
}

/**
 * The receiver didn't send audio.
 * @param {{ url: string, name?: string }} receiver
 * @param {Error} reason
 */
function recordFailure(receiver, reason) {
    const stats = entry(receiver);
    if (BUSY.test(reason.message)) stats.busy++;
    else stats.failures++;
    stats.lastFailure = Date.now();
    stats.lastError = reason.message.slice(0, 300);
    save(stats);
}

/**
 * A listening session on this receiver ended.
 * @param {{ url: string, name?: string }} receiver
 * @param {object} session
 * @param {number} session.seconds
 * @param {number | null} session.signal Average signal
 * @param {Error | null} session.reason Why it ended (null: stopped by the bot)
 */
function recordSession(receiver, { seconds, signal, reason }) {
    const stats = entry(receiver);
    stats.listenSeconds += Math.max(0, seconds);
    if (signal !== null && Number.isFinite(signal)) {
        stats.signalSum += signal;
        stats.signalCount++;
    }
    if (reason && !NORMAL_END.test(reason.message) && !NOT_ITS_FAULT.test(reason.message)) {
        stats.drops++;
        stats.lastFailure = Date.now();
        stats.lastError = reason.message.slice(0, 300);
    }
    save(stats);
}

/**
 * Share of attempts that worked (0-1), smoothed so a receiver with few attempts stays close to the prior.
 * Drops count as half a failure.
 * @param {string} url
 * @returns {number}
 */
function reliability(url) {
    const stats = load().get(url);
    const successes = (stats?.successes ?? 0) + PRIOR_SUCCESSES;
    const failures = (stats?.failures ?? 0) + (stats?.drops ?? 0) / 2 + PRIOR_FAILURES;
    return successes / (successes + failures);
}

/** Reliability of a receiver the bot never used. */
const NEUTRAL_RELIABILITY = PRIOR_SUCCESSES / (PRIOR_SUCCESSES + PRIOR_FAILURES);

/**
 * @param {string} url
 * @returns {ReceiverStats | null}
 */
function get(url) {
    return load().get(url) ?? null;
}

/**
 * @param {string} url
 * @returns {number} Time of the last failure, 0 if none
 */
function lastFailure(url) {
    return load().get(url)?.lastFailure ?? 0;
}

/**
 * "✅ 92% of 25 · 3 h" for receiver lists, or null without data.
 * @param {string} url
 * @returns {string | null}
 */
function summary(url) {
    const stats = load().get(url);
    if (!stats) return null;
    const attempts = stats.successes + stats.failures;
    if (!attempts) return null;
    const percent = Math.round((stats.successes / attempts) * 100);
    const hours = stats.listenSeconds / 3600;
    const time = hours >= 1 ? ` · ${hours.toFixed(hours < 10 ? 1 : 0)} h` : stats.listenSeconds >= 60 ? ` · ${Math.round(stats.listenSeconds / 60)} min` : "";
    return `${percent >= 80 ? "✅" : percent >= 50 ? "🟡" : "❌"} ${percent}% of ${attempts}${time}`;
}

module.exports = { recordSuccess, recordFailure, recordSession, reliability, get, lastFailure, summary, NEUTRAL_RELIABILITY };
