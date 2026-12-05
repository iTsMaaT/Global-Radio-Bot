const config = require("@utils/config/configUtils");
const logger = require("@utils/log");
const { getDb } = require("@utils/db");
const saved = require("./saved");

/**
 * What each server played recently (history table of data/bot.db).
 *
 * @typedef {object} HistoryEntry
 * @property {number} id
 * @property {string} userId Who started it
 * @property {string} title
 * @property {import("./saved").SavedSource} source
 * @property {number} playedAt
 */

/** @returns {number} */
function historySize() {
    return config.get("radio")?.historySize ?? 50;
}

/**
 * Adds an entry, unless it's the same as the last one, and drops the oldest past historySize.
 * @param {string} guildId
 * @param {string} userId
 * @param {import("./saved").SavedSource} source
 */
function record(guildId, userId, source) {
    try {
        const database = getDb();
        const last = database.prepare("SELECT id, source FROM history WHERE guild_id = ? ORDER BY id DESC LIMIT 1").get(guildId);
        const lastSource = last ? saved.parse(last.source) : null;
        if (lastSource && saved.same(lastSource, source)) {
            database.prepare("UPDATE history SET played_at = ?, user_id = ?, source = ? WHERE id = ?").run(Date.now(), userId, JSON.stringify(source), last.id);
            return;
        }
        database.prepare("INSERT INTO history (guild_id, user_id, title, source, played_at) VALUES (?, ?, ?, ?, ?)")
            .run(guildId, userId, saved.title(source), JSON.stringify(source), Date.now());
        database.prepare("DELETE FROM history WHERE guild_id = ? AND id NOT IN (SELECT id FROM history WHERE guild_id = ? ORDER BY id DESC LIMIT ?)")
            .run(guildId, guildId, historySize());
    } catch (error) {
        logger.warning(`Couldn't save the history: ${error.message}`);
    }
}

/**
 * @param {string} guildId
 * @param {number} [limit]
 * @returns {HistoryEntry[]} Most recent first
 */
function recent(guildId, limit = 15) {
    return getDb().prepare("SELECT * FROM history WHERE guild_id = ? ORDER BY id DESC LIMIT ?").all(guildId, limit)
        .map((row) => ({ id: Number(row.id), userId: row.user_id, title: row.title, source: saved.parse(row.source), playedAt: Number(row.played_at) }))
        .filter((entry) => entry.source);
}

/**
 * @param {string} guildId
 * @param {number} id
 * @returns {HistoryEntry | null}
 */
function get(guildId, id) {
    const row = getDb().prepare("SELECT * FROM history WHERE guild_id = ? AND id = ?").get(guildId, id);
    const source = row ? saved.parse(row.source) : null;
    return source ? { id: Number(row.id), userId: row.user_id, title: row.title, source, playedAt: Number(row.played_at) } : null;
}

module.exports = { record, recent, get };
