import { transaction, getDb } from "./db";
import * as userStore from "./radio/userStore";
import * as favorites from "./radio/favorites";
import * as history from "./radio/history";

/**
 * Everything the bot stores about one user (for /mydata), and deleting it. Keep this in step with PRIVACY.md and
 * with the tables in db.ts that hold a user_id.
 */

export type UserDataSummary = {
    location: import("./radio/geo").Place | null;
    favorites: import("./radio/favorites").Favorite[];
    /** History entries this user started, on every server */
    historyEntries: number;
};

/**
 * @param userId
 */
function summary(userId: string): UserDataSummary {
    return {
        location: userStore.getLocation(userId),
        favorites: favorites.list(userId),
        historyEntries: history.countByUser(userId),
    };
}

/**
 * Deletes the user's saved location, favorites and the history entries they started, in one go.
 * @param userId
 * @returns What was deleted
 */
function deleteAll(userId: string): { location: boolean, favorites: number, historyEntries: number } {
    return transaction(() => {
        const database = getDb();
        return {
            location: database.prepare("DELETE FROM users WHERE user_id = ?").run(userId).changes > 0,
            favorites: Number(database.prepare("DELETE FROM favorites WHERE user_id = ?").run(userId).changes),
            historyEntries: history.forgetUser(userId),
        };
    });
}

export { summary, deleteAll };
