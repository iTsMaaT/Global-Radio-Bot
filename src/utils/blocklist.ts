import { getDb } from "./db";

/**
 * Users, servers, receivers and stream domains the bot owner blocked with /block (blocklist table of data/bot.db).
 * Changes apply right away, without a restart. Kept in memory: it's checked on every command and stream.
 *
 * - user / guild: Discord id
 * - receiver: host of the receiver's URL ("kiwi.example.com:8073"), for owners who asked the bot to stay away
 * - stream: domain; also blocks its subdomains ("example.com" blocks "radio.example.com"; a leading "www." is dropped)
 */

export type BlockKind = "user" | "guild" | "receiver" | "stream";
export type BlockEntry = { kind: BlockKind, value: string, reason: string | null, addedAt: number };

const KINDS: BlockKind[] = ["user", "guild", "receiver", "stream"];

let cache: Map<BlockKind, Map<string, BlockEntry>> | null = null;

/** @returns */
function entries(): Map<BlockKind, Map<string, BlockEntry>> {
    if (cache) return cache;
    cache = new Map(KINDS.map((kind) => [kind, new Map()]));
    for (const row of getDb().prepare("SELECT kind, value, reason, added_at FROM blocklist").all() as { kind: BlockKind, value: string, reason: string | null, added_at: number }[])
        cache.get(row.kind)?.set(row.value, { kind: row.kind, value: row.value, reason: row.reason, addedAt: Number(row.added_at) });
    return cache;
}

/**
 * Turns what the owner typed (a mention, an id, a URL, a domain) into the stored value, or null if it can't be one.
 * @param kind
 * @param input
 */
function normalize(kind: BlockKind, input: string): string | null {
    const text = input.trim();
    if (kind === "user" || kind === "guild") {
        const id = text.match(/^<@!?(\d{17,20})>$/)?.[1] ?? text;
        return /^\d{17,20}$/.test(id) ? id : null;
    }
    let host: string;
    try {
        host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`)[kind === "receiver" ? "host" : "hostname"];
    } catch {
        return null;
    }
    host = host.toLowerCase().replace(/\.$/, "");
    // "www.example.com" blocks the whole domain
    if (kind === "stream") host = host.replace(/^(\*|www)\./, "");
    return host || null;
}

/**
 * @param kind
 * @param valueOrUrl An id, or for receivers and streams a URL
 * @returns The entry that blocks it, if any
 */
function blocked(kind: BlockKind, valueOrUrl: string | null | undefined): BlockEntry | null {
    if (!valueOrUrl) return null;
    const ofKind = entries().get(kind)!;
    if (!ofKind.size) return null;
    const value = normalize(kind, valueOrUrl);
    if (!value) return null;
    if (kind !== "stream") return ofKind.get(value) ?? null;
    // A domain blocks its subdomains
    for (let domain = value; domain; domain = domain.includes(".") ? domain.slice(domain.indexOf(".") + 1) : "") {
        const entry = ofKind.get(domain);
        if (entry) return entry;
    }
    return null;
}

/**
 * @param kind
 * @param input
 * @param reason
 * @returns The stored entry, or null if the input isn't valid for this kind
 */
function add(kind: BlockKind, input: string, reason: string | null = null): BlockEntry | null {
    const value = normalize(kind, input);
    if (!value) return null;
    const entry: BlockEntry = { kind, value, reason, addedAt: Date.now() };
    getDb().prepare("INSERT INTO blocklist (kind, value, reason, added_at) VALUES (?, ?, ?, ?) ON CONFLICT(kind, value) DO UPDATE SET reason = excluded.reason")
        .run(kind, value, reason, entry.addedAt);
    entries().get(kind)!.set(value, entry);
    return entry;
}

/**
 * @param kind
 * @param input
 * @returns Whether it was blocked
 */
function remove(kind: BlockKind, input: string): boolean {
    const value = normalize(kind, input);
    if (!value) return false;
    entries().get(kind)!.delete(value);
    return getDb().prepare("DELETE FROM blocklist WHERE kind = ? AND value = ?").run(kind, value).changes > 0;
}

/**
 * @param [kind]
 * @returns Newest first
 */
function list(kind?: BlockKind): BlockEntry[] {
    return [...entries().values()].flatMap((map) => [...map.values()])
        .filter((entry) => !kind || entry.kind === kind)
        .sort((a, b) => b.addedAt - a.addedAt);
}

export { KINDS, normalize, blocked, add, remove, list };
