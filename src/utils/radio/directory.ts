import * as db from "../db";
import config from "../config/configUtils";
import logger from "../log";
import { getText, getJson } from "./http";
import { distanceKm } from "./geo";
import { bandFor, isDigital } from "./bands";
import { profileCovers } from "./openwebrx";
import * as receiverStats from "./receiverStats";
import * as capabilities from "./capabilities";
import * as pool from "./pool";
import * as blocklist from "../blocklist";

export type Receiver = {
    id: string;
    type: "kiwisdr" | "openwebrx";
    name: string;
    url: string;
    lat: number | null;
    lon: number | null;
    location?: string;
    users?: number;
    usersMax?: number;
    /** Covered ranges (Hz) */
    bands: [number, number][];
    /** OpenWebRX band profiles */
    profiles?: import("./openwebrx").OwrxProfile[];
    /** KiwiSDR HF signal to noise ratio (dB) */
    snr?: number;
    antenna?: string;
};
export type Candidate = Receiver & { distance: number | null };


const KIWI_MAX_HZ = 32e6;
// Receivers that just failed are tried last for this long
const FAILURE_PENALTY_MS = 30 * 60 * 1000;


let kiwis: Receiver[] = [];

let openWebRx: Receiver[] = [];
let kiwiUpdated = 0;
let openWebRxUpdated = 0;

let kiwiLoading: Promise<void> | null = null;

let openWebRxLoading: Promise<void> | null = null;
/** @type url -> time of the last failure */
const failures: Map<string, number> = new Map();

/** @returns */
function directoryConfig(): Record<string, any> {
    return config.get("radio")?.directory ?? {};
}

/**
 * "(45.5, -73.6)" -> [45.5, -73.6]
 * @param gps
 */
function parseGps(gps: string): [number | null, number | null] {
    const match = /\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/.exec(gps ?? "");
    return match ? [Number(match[1]), Number(match[2])] : [null, null];
}

/** @param text */
function cleanLabel(text: string) {
    return String(text ?? "").replace(/<[^>]*>/g, " ").replace(/&[a-z]+;/gi, " ").replace(/\s+/g, " ").trim();
}

/** Downloads the KiwiSDR list (with live user counts). */
async function loadKiwis() {
    const text = await getText(directoryConfig().kiwiListUrl ?? "http://rx.linkfanel.net/kiwisdr_com.js", { timeout: 30000 });
    // A JS file: "var kiwisdr_com = [ ... ];" with trailing commas
    const json = text.slice(text.indexOf("["), text.lastIndexOf("]") + 1).replace(/,\s*([\]}])/g, "$1");
    const list: any[] = JSON.parse(json);

    kiwis = list
        .filter((r) => r.offline === "no" && r.status === "active" && r.url)
        .map((r) => {
            const [lat, lon] = parseGps(r.gps);
            const [low, high] = (r.bands || "0-30000000").split("-").map(Number);
            const snr = Number(String(r.snr ?? "").split(",")[1] ?? r.snr) || 0;
            return {
                id: `kiwi:${r.id ?? r.url}`,
                type: "kiwisdr",
                name: cleanLabel(r.name) || r.url,
                url: r.url.replace(/\/+$/, ""),
                lat,
                lon,
                location: cleanLabel(r.loc),
                users: Number(r.users) || 0,
                // Preemptable slots are kept for their owner
                usersMax: Math.max(0, (Number(r.users_max) || 0) - (Number(r.preempt) || 0)),
                bands: [[low || 0, high || 30e6]],
                snr,
                antenna: cleanLabel(r.antenna),
            };
        });
    kiwiUpdated = Date.now();
    logger.radio(`Loaded ${kiwis.length} KiwiSDR receivers`);
}

/**
 * Lists OpenWebRX receivers from receiverbook.de, then asks each one for its band profiles (status.json).
 */
async function loadOpenWebRx() {
    const html = await getText(directoryConfig().receiverbookUrl ?? "https://www.receiverbook.de/map", { timeout: 30000 });
    const start = html.indexOf("receivers = ");
    if (start === -1) throw new Error("receiverbook.de map format changed");
    const end = html.indexOf("\n", start);
    const sites = JSON.parse(html.slice(start + "receivers = ".length, end).trim().replace(/;$/, ""));

    const listed: { url: string, label: string, site: string, lat: number | null, lon: number | null }[] = [];
    for (const site of sites) {
        const [lon, lat] = site.location?.coordinates ?? [null, null];
        for (const receiver of site.receivers ?? []) {
            if (receiver.type !== "OpenWebRX" || !receiver.url) continue;
            listed.push({ url: receiver.url.endsWith("/") ? receiver.url : `${receiver.url}/`, label: cleanLabel(receiver.label), site: cleanLabel(site.label), lat, lon });
        }
    }

    const results: Receiver[] = [];
    let index = 0;
    const worker = async () => {
        while (index < listed.length) {
            const entry = listed[index++];
            try {
                const status = await getJson(new URL("status.json", entry.url), { timeout: 8000 });
                const profiles: import("./openwebrx").OwrxProfile[] = (status.sdrs ?? []).flatMap((sdr: any) => (sdr.profiles ?? []).map((profile: any) => ({
                    sdr: sdr.name,
                    name: profile.name,
                    center: Number(profile.center_freq),
                    rate: Number(profile.sample_rate),
                }))).filter((profile: import("./openwebrx").OwrxProfile) => profile.center > 0 && profile.rate > 0);
                if (!profiles.length) continue;
                const gps = status.receiver?.gps;
                results.push({
                    id: `owrx:${entry.url}`,
                    type: "openwebrx",
                    name: cleanLabel(status.receiver?.name) || entry.label || entry.url,
                    url: entry.url,
                    lat: Number.isFinite(gps?.lat) ? gps.lat : entry.lat,
                    lon: Number.isFinite(gps?.lon) ? gps.lon : entry.lon,
                    location: cleanLabel(status.receiver?.location) || entry.site,
                    usersMax: Number(status.max_clients) || undefined,
                    bands: profiles.map((profile): [number, number] => [profile.center - profile.rate / 2, profile.center + profile.rate / 2]),
                    profiles,
                });
            } catch { /* offline */ }
        }
    };
    await Promise.all(Array.from({ length: directoryConfig().probeConcurrency ?? 30 }, worker));

    openWebRx = results;
    openWebRxUpdated = Date.now();
    logger.radio(`Loaded ${openWebRx.length} OpenWebRX receivers (${listed.length} listed)`);
    try {
        const database = db.getDb();
        db.transaction(() => {
            database.exec("DELETE FROM openwebrx_receivers");
            const insert = database.prepare("INSERT OR REPLACE INTO openwebrx_receivers (url, data) VALUES (?, ?)");
            for (const receiver of openWebRx) insert.run(receiver.url, JSON.stringify(receiver));
            db.setMeta("openwebrx_updated", String(openWebRxUpdated));
        });
    } catch (error) {
        logger.warning(`Couldn't cache the OpenWebRX list: ${error.message}`);
    }
}

/** Loads the cached OpenWebRX list from bot.db (probing every receiver takes a while). */
function loadOpenWebRxCache() {
    try {
        const rows = db.getDb().prepare("SELECT data FROM openwebrx_receivers").all() as { data: string }[];
        if (!rows.length) return;
        openWebRx = rows.map((row) => JSON.parse(row.data));
        openWebRxUpdated = Number(db.getMeta("openwebrx_updated")) || 0;
        logger.radio(`Loaded ${openWebRx.length} OpenWebRX receivers from cache`);
    } catch (error) {
        logger.warning(`Couldn't read the cached OpenWebRX list: ${error.message}`);
    }
}

/**
 * Refreshes whichever list is out of date. Resolves once both lists have something (or failed).
 * @param [force]
 */
async function refresh(force: boolean = false): Promise<void> {
    const settings = directoryConfig();
    const now = Date.now();
    if (!openWebRx.length && !openWebRxUpdated) loadOpenWebRxCache();

    if (!kiwiLoading && (force || now - kiwiUpdated > (settings.kiwiRefreshMinutes ?? 10) * 60000)) {
        kiwiLoading = loadKiwis()
            .catch((error) => logger.warning(`Couldn't load the KiwiSDR list: ${error.message}`))
            .finally(() => kiwiLoading = null);
    }
    if (!openWebRxLoading && (force || now - openWebRxUpdated > (settings.openWebRxRefreshMinutes ?? 360) * 60000)) {
        openWebRxLoading = loadOpenWebRx()
            .catch((error) => logger.warning(`Couldn't load the OpenWebRX list: ${error.message}`))
            .finally(() => openWebRxLoading = null);
    }

    const waits = [];
    if ((force || !kiwis.length) && kiwiLoading) waits.push(kiwiLoading);
    if ((force || !openWebRx.length) && openWebRxLoading) waits.push(openWebRxLoading);
    await Promise.all(waits);
}

/** Starts the periodic refresh. */
function startAutoRefresh() {
    refresh().catch(() => null);
    setInterval(() => refresh().catch(() => null), 60000).unref();
}

/**
 * Whether a receiver can listen to a frequency.
 * @param receiver
 * @param frequency
 * @param mode
 */
function covers(receiver: Receiver, frequency: number, mode: import("./bands").Mode): boolean {
    if (receiver.type === "openwebrx") return receiver.profiles?.some((profile) => profileCovers(profile, frequency, mode)) ?? false;
    // KiwiSDRs have no digital decoders the bot can use
    if (frequency > KIWI_MAX_HZ || mode === "wfm" || isDigital(mode)) return false;
    return receiver.bands.some(([low, high]) => frequency >= low && frequency <= high);
}

/**
 * Whether the bot may take a slot on a receiver. On KiwiSDRs it leaves keepFreeKiwiSlots free for people using the
 * receiver's own website (as of the last receiver list refresh). Receivers the bot is already connected to always
 * pass: the user count includes the bot, and sharing a connection costs no slot (pool.ts decides the rest).
 * @param receiver
 */
function hasFreeSlot(receiver: Receiver): boolean {
    if (receiver.type !== "kiwisdr") return true;
    if (pool.openTo(receiver.url) > 0) return true;
    const keepFree = Math.max(0, config.get("radio")?.keepFreeKiwiSlots ?? 1);
    return (receiver.usersMax ?? 0) > 0 && (receiver.users ?? 0) + keepFree < receiver.usersMax!;
}

/**
 * Receivers that can play a frequency, best first: nearest to the listener when a location is given,
 * otherwise best signal to noise ratio (with a bit of randomness to spread the load).
 * @param options
 * @param options.frequency Hz
 * @param options.mode
 * @param [options.location]
 * @param [options.requires] Decoders the receiver needs (OpenWebRX mode names): only OpenWebRX receivers
 * that have them or might have them, the ones known to have them first
 */
function findReceivers({ frequency, mode, location, requires = [] }: { frequency: number; mode: import("./bands").Mode; location?: { lat: number, lon: number } | null; requires?: string[] }): Candidate[] {
    const now = Date.now();
    const needs = [...new Set([...(isDigital(mode) ? [mode] : []), ...requires])];
    const usable = [...kiwis, ...openWebRx]
        .filter((receiver) => covers(receiver, frequency, mode) && hasFreeSlot(receiver) && !blocklist.blocked("receiver", receiver.url))
        .filter((receiver) => !needs.length || (receiver.type === "openwebrx" && capabilities.supports(receiver.url, needs) !== false))
        .map((receiver) => ({
            ...receiver,
            distance: location && receiver.lat !== null && receiver.lon !== null ? distanceKm(location, receiver as { lat: number, lon: number }) : null,
        }));

    const failedRecently = (receiver: Candidate) => now - Math.max(
        failures.get(receiver.url) ?? 0,
        failures.get(failureGroup(receiver.url)) ?? 0,
        // Survives restarts
        receiverStats.lastFailure(receiver.url),
    ) < FAILURE_PENALTY_MS;
    const reliabilityWeightKm = config.get("radio")?.reliabilityWeightKm ?? 400;
    const score = (receiver: Candidate) => {
        // Receivers that worked well before move up, flaky ones move down (an unknown one doesn't move)
        const trust = receiverStats.reliability(receiver.url) - receiverStats.NEUTRAL_RELIABILITY;
        // Receivers that may lack the decoder go after the ones known to have it (unless much closer)
        const unknown = needs.length && capabilities.supports(receiver.url, needs) === null ? 1 : 0;
        if (location) return (receiver.distance ?? 1e6) - trust * reliabilityWeightKm + unknown * 150;
        // Without a location: prefer clean receivers with room to spare
        const room = receiver.type === "kiwisdr" ? ((receiver.usersMax ?? 0) - (receiver.users ?? 0)) / Math.max(1, receiver.usersMax ?? 0) : 0.5;
        return -((receiver.snr ?? 20) + room * 10 + trust * 40 + Math.random() * 8 - unknown * 15);
    };
    return usable
        .map((receiver) => ({ receiver, score: score(receiver), failed: failedRecently(receiver) }))
        .sort((a, b) => (Number(a.failed) - Number(b.failed)) || (a.score - b.score))
        .map(({ receiver }) => receiver);
}

/**
 * The furthest a receiver may be from the listener for a band to count as "local" reception (FM, VHF/UHF), or null.
 * @param frequency
 * @returns km
 */
function localRange(frequency: number): number | null {
    const limits = config.get("radio")?.maxLocalDistanceKm ?? {};
    const kind = bandFor(frequency).kind;
    if (kind === "fm") return limits.fm ?? 120;
    if (kind === "vhf") return limits.vhf ?? 250;
    return null;
}

/**
 * Receivers sharing a relay (proxy.kiwisdr.com) go down together.
 * @param url
 */
function failureGroup(url: string): string {
    try {
        const host = new URL(url).hostname;
        return host.endsWith(".proxy.kiwisdr.com") ? "group:proxy.kiwisdr.com" : url;
    } catch {
        return url;
    }
}

/**
 * Tries this receiver last for a while. A connection failure (not a full or busy receiver) through a shared relay
 * puts every receiver behind that relay last.
 * @param url
 * @param [reason]
 */
function markFailed(url: string, reason?: Error) {
    failures.set(url, Date.now());
    if (reason && /network error|non-101|ECONN|ETIMEDOUT|ENOTFOUND|timed out/i.test(reason.message)) failures.set(failureGroup(url), Date.now());
}

/**
 * Receivers whose name, location or URL contains the query (for autocomplete).
 * @param query
 * @param [limit]
 */
function searchReceivers(query: string, limit: number = 25): Receiver[] {
    const needle = query.trim().toLowerCase();
    const all = [...kiwis, ...openWebRx].filter((receiver) => !blocklist.blocked("receiver", receiver.url));
    if (!needle) return all.slice(0, limit);
    return all.filter((receiver) => `${receiver.name} ${receiver.location ?? ""} ${receiver.url}`.toLowerCase().includes(needle)).slice(0, limit);
}

/**
 * A receiver from its URL, whether it's in the lists or not.
 * @param url
 */
function receiverByUrl(url: string): Receiver | null {
    const normalized = url.trim().replace(/\/+$/, "").toLowerCase();
    return [...kiwis, ...openWebRx].find((receiver) => receiver.url.replace(/\/+$/, "").toLowerCase() === normalized) ?? null;
}

/** @returns */
function stats(): { kiwisdr: number, openwebrx: number, kiwiUpdated: number, openWebRxUpdated: number } {
    return { kiwisdr: kiwis.length, openwebrx: openWebRx.length, kiwiUpdated, openWebRxUpdated };
}

export { refresh, startAutoRefresh, findReceivers, covers, localRange, markFailed, failureGroup, searchReceivers, receiverByUrl, stats };
