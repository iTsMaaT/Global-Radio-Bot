import config from "../config/configUtils";
import { getDb } from "../db";
import * as saved from "./saved";

/**
 * Per-user favorites (favorites table of data/bot.db).
 */
export type Favorite = {
    id: number;
    name: string;
    source: import("./saved").SavedSource;
    createdAt: number;
};

/** @returns */
function maxFavorites(): number {
    return config.get("radio")?.maxFavorites ?? 50;
}

/**
 * @param row
 */
function toFavorite(row: { id: number, name: string, source: string, created_at: number }): Favorite | null {
    const source = saved.parse(row.source);
    return source ? { id: Number(row.id), name: row.name, source, createdAt: Number(row.created_at) } : null;
}

/**
 * @param userId
 * @returns Oldest first
 */
function list(userId: string): Favorite[] {
    return getDb().prepare("SELECT * FROM favorites WHERE user_id = ? ORDER BY id").all(userId).map(toFavorite).filter((favorite): favorite is Favorite => favorite !== null);
}

/**
 * Favorites whose name contains the query (for autocomplete).
 * @param userId
 * @param query
 * @param [filter]
 */
function search(userId: string, query: string, filter: (favorite: Favorite) => boolean = () => true): Favorite[] {
    const needle = query.trim().toLowerCase();
    return list(userId).filter((favorite) => filter(favorite) && (!needle || favorite.name.toLowerCase().includes(needle)));
}

/**
 * A favorite from its id (as given to autocomplete) or its name.
 * @param userId
 * @param idOrName
 */
function find(userId: string, idOrName: string): Favorite | null {
    const database = getDb();
    const row = /^\d+$/.test(idOrName)
        ? database.prepare("SELECT * FROM favorites WHERE user_id = ? AND id = ?").get(userId, Number(idOrName))
        : null;
    const byName = row ?? database.prepare("SELECT * FROM favorites WHERE user_id = ? AND name = ?").get(userId, idOrName.trim());
    return byName ? toFavorite(byName) : null;
}

/**
 * @param userId
 * @param name
 * @param source
 */
function add(userId: string, name: string, source: import("./saved").SavedSource): { favorite: Favorite, error?: undefined } | { error: "full" } | { error: "duplicate", existing: Favorite } {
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
 * @param userId
 * @param id
 * @returns Whether it existed
 */
function remove(userId: string, id: number): boolean {
    return getDb().prepare("DELETE FROM favorites WHERE user_id = ? AND id = ?").run(userId, id).changes > 0;
}

export { list, search, find, add, remove, maxFavorites };
