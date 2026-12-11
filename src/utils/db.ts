import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import logger from "./log";

/**
 * The bot's persistent storage: data/bot.db (SQLite, through Node's built-in node:sqlite).
 *
 * Tables:
 * - users: per-user settings (saved location)
 * - openwebrx_receivers: probed OpenWebRX receiver cache, so restarts don't wait for probing
 * - meta: small key/value pairs (e.g. when the receiver cache was last refreshed)
 * - favorites: saved stations / frequencies per user
 * - history: what each server played recently
 * - receiver_stats: how each public receiver behaved (used to rank them)
 * - broadcast_schedule: EiBi shortwave schedule of the current season
 * - blocklist: users, servers, receivers and stream domains the bot owner blocked (/block)
 */

// Resolved from the project root: this file runs from the build output, not from src/
const DATA_DIR = path.resolve(process.cwd(), "data");
const FILE = process.env.DB_FILEPATH || path.join(DATA_DIR, "bot.db");


let db: DatabaseSync | null = null;

/** @returns */
function getDb(): DatabaseSync {
    if (db) return db;
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    db = new DatabaseSync(FILE);
    db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;

        CREATE TABLE IF NOT EXISTS users (
            user_id  TEXT PRIMARY KEY,
            location TEXT
        );

        CREATE TABLE IF NOT EXISTS openwebrx_receivers (
            url  TEXT PRIMARY KEY,
            data TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS meta (
            key   TEXT PRIMARY KEY,
            value TEXT
        );

        -- Saved stations/frequencies, per user. source = SavedSource JSON (see radio/saved.ts)
        CREATE TABLE IF NOT EXISTS favorites (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id    TEXT NOT NULL,
            name       TEXT NOT NULL COLLATE NOCASE,
            source     TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            UNIQUE (user_id, name)
        );

        -- What each server played recently
        CREATE TABLE IF NOT EXISTS history (
            id        INTEGER PRIMARY KEY AUTOINCREMENT,
            guild_id  TEXT NOT NULL,
            user_id   TEXT NOT NULL,
            title     TEXT NOT NULL,
            source    TEXT NOT NULL,
            played_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS history_guild ON history (guild_id, id DESC);

        -- How each public receiver behaved for the bot
        CREATE TABLE IF NOT EXISTS receiver_stats (
            url            TEXT PRIMARY KEY,
            name           TEXT,
            successes      INTEGER NOT NULL DEFAULT 0,
            failures       INTEGER NOT NULL DEFAULT 0,
            busy           INTEGER NOT NULL DEFAULT 0,
            drops          INTEGER NOT NULL DEFAULT 0,
            listen_seconds REAL NOT NULL DEFAULT 0,
            signal_sum     REAL NOT NULL DEFAULT 0,
            signal_count   INTEGER NOT NULL DEFAULT 0,
            last_success   INTEGER,
            last_failure   INTEGER,
            last_error     TEXT
        );

        -- Shortwave broadcast schedule (EiBi), replaced every season
        CREATE TABLE IF NOT EXISTS broadcast_schedule (
            khz        REAL NOT NULL,
            start_min  INTEGER NOT NULL,
            end_min    INTEGER NOT NULL,
            days       TEXT,
            itu        TEXT,
            station    TEXT NOT NULL,
            language   TEXT,
            target     TEXT,
            remarks    TEXT,
            valid_from TEXT,
            valid_to   TEXT
        );
        CREATE INDEX IF NOT EXISTS broadcast_schedule_khz ON broadcast_schedule (khz);

        -- Blocked by the bot owner with /block. kind: user | guild | receiver | stream. value: id, receiver host or stream domain
        CREATE TABLE IF NOT EXISTS blocklist (
            kind     TEXT NOT NULL,
            value    TEXT NOT NULL,
            reason   TEXT,
            added_at INTEGER NOT NULL,
            PRIMARY KEY (kind, value)
        );

        -- Decoders each OpenWebRX receiver has (digital voice, FT8, APRS...), learned when connecting
        CREATE TABLE IF NOT EXISTS receiver_modes (
            url        TEXT PRIMARY KEY,
            modes      TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        );
    `);
    migrateJsonFiles(db);
    return db;
}

/**
 * Runs fn inside a transaction.
 * @param fn
 */
function transaction<T>(fn: () => T): T {
    const database = getDb();
    database.exec("BEGIN");
    try {
        const result = fn();
        database.exec("COMMIT");
        return result;
    } catch (error) {
        database.exec("ROLLBACK");
        throw error;
    }
}

/**
 * @param key
 */
function getMeta(key: string): string | null {
    const row = getDb().prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
    return row?.value ?? null;
}

/**
 * @param key
 * @param value
 */
function setMeta(key: string, value: string) {
    getDb().prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

/**
 * One-time import of the old data/users.json and data/openwebrx.json files.
 * Imported files are renamed to *.json.migrated.
 * @param database
 */
function migrateJsonFiles(database: DatabaseSync) {
    const importFile = (name: string, importer: (content: any) => number) => {
        const file = path.join(DATA_DIR, name);
        if (!fs.existsSync(file)) return;
        try {
            const content = JSON.parse(fs.readFileSync(file, "utf8"));
            database.exec("BEGIN");
            try {
                const count = importer(content);
                database.exec("COMMIT");
                logger.info(`Imported ${count} entries from ${name} into bot.db`);
            } catch (error) {
                database.exec("ROLLBACK");
                throw error;
            }
            fs.renameSync(file, `${file}.migrated`);
        } catch (error) {
            logger.warning(`Couldn't import ${name} into bot.db: ${error.message}`);
        }
    };

    importFile("users.json", (users: Record<string, { location?: unknown }> | null) => {
        const insert = database.prepare("INSERT OR IGNORE INTO users (user_id, location) VALUES (?, ?)");
        let count = 0;
        for (const [userId, settings] of Object.entries(users ?? {})) {
            if (!settings?.location) continue;
            insert.run(userId, JSON.stringify(settings.location));
            count++;
        }
        return count;
    });

    importFile("openwebrx.json", (cache: { receivers?: { url: string }[], updated?: number } | null) => {
        if (!Array.isArray(cache?.receivers)) return 0;
        const insert = database.prepare("INSERT OR REPLACE INTO openwebrx_receivers (url, data) VALUES (?, ?)");
        for (const receiver of cache!.receivers) insert.run(receiver.url, JSON.stringify(receiver));
        database.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('openwebrx_updated', ?)").run(String(cache!.updated ?? 0));
        return cache!.receivers.length;
    });
}

/** Closes the database (called on shutdown). */
function close() {
    if (!db) return;
    try {
        db.close();
    } catch (error) {
        logger.error(`Couldn't close bot.db: ${error.message}`);
    }
    db = null;
}

export { getDb, transaction, getMeta, setMeta, close, FILE };
