const { getDb } = require("@utils/db");
const logger = require("@utils/log");

/**
 * Per-user settings (saved location), in the users table of data/bot.db.
 *
 * @typedef {object} UserSettings
 * @property {import("./geo").Place} [location]
 */

/**
 * @param {string} userId
 * @returns {import("./geo").Place | null}
 */
function getLocation(userId) {
    const row = getDb().prepare("SELECT location FROM users WHERE user_id = ?").get(userId);
    if (!row?.location) return null;
    try {
        return JSON.parse(row.location);
    } catch (error) {
        logger.warning(`Bad saved location for ${userId}: ${error.message}`);
        return null;
    }
}

/**
 * @param {string} userId
 * @param {import("./geo").Place} place
 */
function setLocation(userId, place) {
    getDb()
        .prepare("INSERT INTO users (user_id, location) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET location = excluded.location")
        .run(userId, JSON.stringify(place));
}

/**
 * @param {string} userId
 * @returns {boolean} Whether there was one
 */
function clearLocation(userId) {
    const result = getDb().prepare("DELETE FROM users WHERE user_id = ? AND location IS NOT NULL").run(userId);
    return result.changes > 0;
}

module.exports = { getLocation, setLocation, clearLocation };
