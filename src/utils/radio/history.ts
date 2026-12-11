import config from "../config/configUtils";
import logger from "../log";
import { getDb } from "../db";
import * as saved from "./saved";

/**
 * What each server played recently (history table of data/bot.db).
 */
export type HistoryEntry = {
    id: number;
    /** Who started it */
    userId: string;
    title: string;
    source: import("./saved").SavedSource;
    playedAt: number;
};

/** @returns */
function historySize(): number {
    return config.get("radio")?.historySize ?? 50;
}

/**
 * Adds an entry, unless it's the same as the last one, and drops the oldest past historySize.
 * @param guildId
 * @param userId
 * @param source
 */
function record(guildId: string, userId: string, source: import("./saved").SavedSource) {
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
 * @param guildId
 * @param [limit]
 * @returns Most recent first
 */
function recent(guildId: string, limit: number = 15): HistoryEntry[] {
    return getDb().prepare("SELECT * FROM history WHERE guild_id = ? ORDER BY id DESC LIMIT ?").all(guildId, limit)
        .map((row) => ({ id: Number(row.id), userId: row.user_id, title: row.title, source: saved.parse(row.source), playedAt: Number(row.played_at) }))
        .filter((entry): entry is HistoryEntry => entry.source !== null);
}

/**
 * @param guildId
 * @param id
 */
function get(guildId: string, id: number): HistoryEntry | null {
    const row = getDb().prepare("SELECT * FROM history WHERE guild_id = ? AND id = ?").get(guildId, id);
    const source = row ? saved.parse(row.source) : null;
    return source ? { id: Number(row.id), userId: row.user_id, title: row.title, source, playedAt: Number(row.played_at) } : null;
}

export { record, recent, get };
