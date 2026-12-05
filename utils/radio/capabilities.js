const logger = require("@utils/log");
const { getDb } = require("@utils/db");

/**
 * Which modes each OpenWebRX receiver can decode (receiver_modes table of data/bot.db). A receiver only says so once
 * connected, so the bot learns it as it goes and skips receivers known to lack a decoder.
 */

// Receivers get updated: forget what they could do after this long
const MAX_AGE_MS = 14 * 24 * 3600 * 1000;

/** @type {Map<string, { modes: Set<string>, updatedAt: number }> | null} */
let cache = null;

/** @returns {Map<string, { modes: Set<string>, updatedAt: number }>} */
function load() {
    if (cache) return cache;
    cache = new Map();
    try {
        for (const row of getDb().prepare("SELECT url, modes, updated_at FROM receiver_modes").all())
            cache.set(row.url, { modes: new Set(JSON.parse(row.modes)), updatedAt: Number(row.updated_at) });
    } catch (error) {
        logger.warning(`Couldn't read the receiver modes: ${error.message}`);
    }
    return cache;
}

/**
 * Saves what a receiver said it can decode.
 * @param {string} url
 * @param {Iterable<string>} modes OpenWebRX modulation names ("dmr", "ft8", "packet"...)
 */
function remember(url, modes) {
    const entry = { modes: new Set(modes), updatedAt: Date.now() };
    load().set(url, entry);
    try {
        getDb().prepare("INSERT OR REPLACE INTO receiver_modes (url, modes, updated_at) VALUES (?, ?, ?)")
            .run(url, JSON.stringify([...entry.modes]), entry.updatedAt);
    } catch (error) {
        logger.warning(`Couldn't save the receiver modes: ${error.message}`);
    }
}

/**
 * @param {string} url
 * @param {string[]} modes
 * @returns {boolean | null} Whether the receiver decodes all of them, null if unknown
 */
function supports(url, modes) {
    const entry = load().get(url);
    if (!entry || Date.now() - entry.updatedAt > MAX_AGE_MS) return null;
    return modes.every((mode) => entry.modes.has(mode));
}

/**
 * How many known receivers decode a mode.
 * @param {string} mode
 * @returns {number}
 */
function count(mode) {
    let total = 0;
    for (const entry of load().values()) if (entry.modes.has(mode)) total++;
    return total;
}

module.exports = { remember, supports, count };
