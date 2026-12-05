const config = require("@utils/config/configUtils");
const { getDb } = require("@utils/db");
const saved = require("./saved");

/**
 * Per-user favorites (favorites table of data/bot.db).
 *
 * @typedef {object} Favorite
 * @property {number} id
 * @property {string} name
 * @property {import("./saved").SavedSource} source
 * @property {number} createdAt
 */

/** @returns {number} */
function maxFavorites() {
    return config.get("radio")?.maxFavorites ?? 50;
}

/**
 * @param {{ id: number, name: string, source: string, created_at: number }} row
 * @returns {Favorite | null}
 */
function toFavorite(row) {
    const source = saved.parse(row.source);
    return source ? { id: Number(row.id), name: row.name, source, createdAt: Number(row.created_at) } : null;
}

/**
 * @param {string} userId
 * @returns {Favorite[]} Oldest first
 */
function list(userId) {
    return getDb().prepare("SELECT * FROM favorites WHERE user_id = ? ORDER BY id").all(userId).map(toFavorite).filter(Boolean);
}

/**
 * Favorites whose name contains the query (for autocomplete).
 * @param {string} userId
 * @param {string} query
 * @param {(favorite: Favorite) => boolean} [filter]
 * @returns {Favorite[]}
 */
function search(userId, query, filter = () => true) {
    const needle = query.trim().toLowerCase();
    return list(userId).filter((favorite) => filter(favorite) && (!needle || favorite.name.toLowerCase().includes(needle)));
}

/**
 * A favorite from its id (as given to autocomplete) or its name.
 * @param {string} userId
 * @param {string} idOrName
 * @returns {Favorite | null}
 */
function find(userId, idOrName) {
    const database = getDb();
    const row = /^\d+$/.test(idOrName)
        ? database.prepare("SELECT * FROM favorites WHERE user_id = ? AND id = ?").get(userId, Number(idOrName))
        : null;
    const byName = row ?? database.prepare("SELECT * FROM favorites WHERE user_id = ? AND name = ?").get(userId, idOrName.trim());
    return byName ? toFavorite(byName) : null;
}

/**
 * @param {string} userId
 * @param {string} name
 * @param {import("./saved").SavedSource} source
 * @returns {{ favorite?: Favorite, error?: "full" | "duplicate", existing?: Favorite }}
 */
function add(userId, name, source) {
    const current = list(userId);
    const existing = current.find((favorite) => saved.same(favorite.source, source));
    if (existing) return { error: "duplicate", existing };
    if (current.length >= maxFavorites()) return { error: "full" };

    // Unique names: "Name", "Name (2)"...
    const taken = new Set(current.map((favorite) => favorite.name.toLowerCase()));
    const base = name.trim().slice(0, 90) || "Favorite";
    let unique = base;
    for (let i = 2; taken.has(unique.toLowerCase()); i++) unique = `${base} (${i})`;

    const result = getDb()
        .prepare("INSERT INTO favorites (user_id, name, source, created_at) VALUES (?, ?, ?, ?)")
        .run(userId, unique, JSON.stringify(source), Date.now());
    return { favorite: { id: Number(result.lastInsertRowid), name: unique, source, createdAt: Date.now() } };
}

/**
 * @param {string} userId
 * @param {number} id
 * @returns {boolean} Whether it existed
 */
function remove(userId, id) {
    return getDb().prepare("DELETE FROM favorites WHERE user_id = ? AND id = ?").run(userId, id).changes > 0;
}

module.exports = { list, search, find, add, remove, maxFavorites };
