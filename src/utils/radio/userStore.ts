import { getDb } from "../db";
import logger from "../log";

/**
 * Per-user settings (saved location), in the users table of data/bot.db.
 */
export type UserSettings = {
    location?: import("./geo").Place;
};

/**
 * @param userId
 */
function getLocation(userId: string): import("./geo").Place | null {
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
 * @param userId
 * @param place
 */
function setLocation(userId: string, place: import("./geo").Place) {
    getDb()
        .prepare("INSERT INTO users (user_id, location) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET location = excluded.location")
        .run(userId, JSON.stringify(place));
}

/**
 * @param userId
 * @returns Whether there was one
 */
function clearLocation(userId: string): boolean {
    const result = getDb().prepare("DELETE FROM users WHERE user_id = ? AND location IS NOT NULL").run(userId);
    return result.changes > 0;
}

export { getLocation, setLocation, clearLocation };
