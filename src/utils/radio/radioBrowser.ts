import config from "../config/configUtils";
import logger from "../log";
import { getJson, request } from "./http";
import { distanceKm } from "./geo";
import * as wikidata from "./wikidata";

/**
 * Radio Browser (https://www.radio-browser.info): community directory of ~50 000 internet radio stations.
 */
export type Station = {
    stationuuid: string;
    name: string;
    url: string;
    url_resolved: string;
    homepage: string;
    favicon: string;
    tags: string;
    country: string;
    countrycode: string;
    state: string;
    language: string;
    votes: number;
    clickcount: number;
    codec: string;
    bitrate: number;
    hls: number;
    lastcheckok: number;
    geo_lat: number | null;
    geo_long: number | null;
};


const FALLBACK_SERVERS = ["de1.api.radio-browser.info", "de2.api.radio-browser.info", "fi1.api.radio-browser.info", "nl1.api.radio-browser.info"];

let servers: string[] | null = null;

/** @returns Mirrors, the preferred one first */
async function getServers(): Promise<string[]> {
    const configured = config.get("radio")?.radioBrowserServer;
    if (configured) return [configured];
    if (servers) return servers;
    try {
        const list = await getJson("https://all.api.radio-browser.info/json/servers", { timeout: 8000 });
        servers = [...new Set((list as { name: string }[]).map((server) => server.name))].sort(() => Math.random() - 0.5);
    } catch {
        servers = [];
    }
    servers = [...new Set([...servers!, ...FALLBACK_SERVERS])];
    return servers;
}

/**
 * GET on the first mirror that answers.
 * @param path
 * @param [params]
 */
async function api(path: string, params: Record<string, string | number | boolean | undefined> = {}): Promise<any> {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params))
        if (value !== undefined && value !== null && value !== "") query.set(key, String(value));

    let lastError;
    for (const server of await getServers()) {
        try {
            return await getJson(`https://${server}${path}?${query}`, { timeout: 10000 });
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError ?? new Error("Radio Browser is unreachable");
}

/**
 * @param stations
 * @returns Without duplicates (same stream or same name + country)
 */
function dedupe(stations: Station[]): Station[] {
    const seen = new Set();
    return stations.filter((station) => {
        const keys = [station.url_resolved || station.url, `${station.name.trim().toLowerCase()}|${station.countrycode}`];
        if (keys.some((key) => seen.has(key))) return false;
        keys.forEach((key) => seen.add(key));
        return true;
    });
}

/**
 * Search by name, tag (genre), country and/or language, most popular first.
 * @param options
 * @param [options.name]
 * @param [options.tag]
 * @param [options.countrycode]
 * @param [options.language]
 * @param [options.limit]
 */
async function search({ name, tag, countrycode, language, limit = 25 }: { name?: string; tag?: string; countrycode?: string; language?: string; limit?: number }): Promise<Station[]> {
    const stations = await api("/json/stations/search", {
        name, tag, countrycode, language,
        hidebroken: true, order: "clickcount", reverse: true, limit: limit * 2,
    });
    return dedupe(stations).slice(0, limit);
}

/**
 * Stations around a place (only those with coordinates in the directory), most popular first.
 * @param location
 * @param [options]
 * @param [options.radiusKm]
 * @param [options.name]
 * @param [options.limit]
 */
async function nearby(location: { lat: number, lon: number }, { radiusKm, name, limit = 25 }: { radiusKm?: number; name?: string; limit?: number } = {}): Promise<(Station & { distance: number })[]> {
    const radius = radiusKm ?? config.get("radio")?.nearbyRadiusKm ?? 100;
    const stations = await api("/json/stations/search", {
        geo_lat: location.lat, geo_long: location.lon, geo_distance: Math.round(radius * 1000),
        name, hidebroken: true, order: "clickcount", reverse: true, limit: 300,
    });
    return dedupe(stations)
        .map((station) => ({ ...station, distance: station.geo_lat !== null && station.geo_long !== null ? distanceKm(location, { lat: station.geo_lat, lon: station.geo_long }) : radius }))
        .sort((a, b) => b.clickcount - a.clickcount || b.votes - a.votes)
        .slice(0, limit);
}

/**
 * Text forms of an FM frequency in station names: 101.1 -> "101.1", "101,1", "1011" ; 98.5 -> "98.5", "98,5", "985".
 * @param hz
 */
function frequencyPattern(hz: number): RegExp {
    const mhz = (hz / 1e6).toFixed(1).replace(/\.0$/, "");
    const [whole, decimal] = mhz.split(".");
    const forms = decimal ? [`${whole}[.,]${decimal}`, `${whole}${decimal}`] : [`${whole}(?:[.,]0)?`];
    return new RegExp(`(?:^|[^\\d.,])(?:${forms.join("|")})(?:\\s*(?:fm|mhz))?(?![\\d]|[.,]\\d)`, "i");
}

/**
 * Lowercase without accents, for comparing names and regions ("Québec" = "quebec").
 * @param text
 */
function fold(text: string): string {
    return String(text ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

/**
 * "https://www.985fm.ca/live" -> "985fm.ca"
 * @param url
 */
function domain(url: string | null | undefined): string | null {
    try {
        return new URL(url!).hostname.replace(/^(www\d?|m|live|player|radio)\./, "").toLowerCase();
    } catch {
        return null;
    }
}

/**
 * A station-like object for a bare stream URL (from Wikidata).
 * @param name
 * @param url
 * @param homepage
 */
function pseudoStation(name: string, url: string, homepage: string | null): Station {
    return {
        stationuuid: "", name, url, url_resolved: url, homepage: homepage ?? "", favicon: "", tags: "", country: "", countrycode: "",
        state: "", language: "", votes: 0, clickcount: 0, codec: "", bitrate: 0, hls: 0, lastcheckok: 1, geo_lat: null, geo_long: null,
    };
}

/**
 * Finds the internet stream of an FM (or AM) station from its frequency and the listener's location:
 * - Wikidata says which stations broadcast on that frequency nearby (name, website, sometimes the stream)
 * - Radio Browser stations are matched by website, call sign, or the frequency in their name + location/region
 * @param hz
 * @param place
 * @returns Best matches first. confident: matched through the official station's website or call sign, so it's
 * almost surely the station on that frequency (other matches may be another station mentioning the same number)
 */
async function findByFrequency(hz: number, place: import("./geo").Place): Promise<(Station & { distance: number | null, match: string, confident: boolean })[]> {
    const pattern = frequencyPattern(hz);
    const mentionsFrequency = (station: Station) => pattern.test(` ${station.name} `) || station.tags.split(",").some((tag) => pattern.test(` ${tag} `));
    const radius = Math.max(config.get("radio")?.maxLocalDistanceKm?.fm ?? 120, 60);
    const city = fold(place.label.split(",")[0]);
    const state = fold(place.state ?? "");
    const stationDistance = (station: Station) => station.geo_lat !== null && station.geo_long !== null
        ? distanceKm(place, { lat: station.geo_lat, lon: station.geo_long })
        : null;

    const mhz = (hz / 1e6).toFixed(1).replace(/\.0$/, "");
    const nameQueries = [...new Set([mhz, mhz.replace(".", ","), mhz.replace(".", "")])];
    const [local, byName, onAir] = await Promise.all([
        nearby(place, { radiusKm: radius, limit: 300 }).catch(() => []),
        place.countryCode
            ? Promise.all(nameQueries.map((name) => search({ name, countrycode: place.countryCode, limit: 60 }).catch(() => []))).then((lists) => lists.flat())
            : [],
        wikidata.stationsOnFrequency(hz, place, radius).catch((error) => {
            logger.debug(`Wikidata lookup failed: ${error.message}`);
            return [];
        }),
    ]);

    // Wikidata station names / call signs: look them up in Radio Browser too
    const callSigns = onAir.slice(0, 3).map((station) => station.name.replace(/[-\s](FM|AM|HD\d?)$/i, "").trim()).filter((name) => name.length >= 3);
    const byCallSign = (await Promise.all(callSigns.map((name) => search({ name, countrycode: place.countryCode, limit: 10 }).catch(() => [])))).flat();

    const officialDomains = new Map(onAir.filter((station) => station.website).map((station) => [domain(station.website), station]));
    
    const found: Map<string, Station & { distance: number | null, match: string, confident: boolean, score: number }> = new Map();
    const add = (station: Station, score: number, match: string, confident = false) => {
        const key = station.stationuuid || station.url;
        const existing = found.get(key);
        if (!existing || existing.score > score) found.set(key, { ...station, distance: stationDistance(station), match, confident, score });
    };

    for (const station of [...local, ...byName, ...byCallSign]) {
        const official = officialDomains.get(domain(station.homepage));
        if (official) {
            add(station, official.distance / 10, `${official.name}'s website`, true);
            continue;
        }
        if (callSigns.some((sign) => fold(station.name).includes(fold(sign)))) {
            add(station, 5, "call sign", true);
            continue;
        }
        if (!mentionsFrequency(station)) continue;
        const distance = stationDistance(station);
        if (distance !== null) {
            if (distance <= radius) add(station, 20 + distance, "frequency and location");
            continue;
        }
        // No coordinates: only trust it if it says it's from the same region or city
        const sameRegion = state && fold(station.state) === state;
        const sameCity = city && (fold(station.name).includes(city) || fold(station.tags).includes(city));
        if (sameCity) add(station, 30, "frequency and city");
        else if (sameRegion) add(station, 60, "frequency and region");
    }
    // Wikidata's own stream links, when nothing better matched them
    for (const station of onAir)
        if (station.stream && /^https?:\/\//.test(station.stream)) add(pseudoStation(station.name, station.stream, station.website), 50 + station.distance / 10, "Wikidata");

    return [...found.values()].sort((a, b) => a.score - b.score || b.clickcount - a.clickcount);
}

/**
 * One station by its id.
 * @param uuid
 */
async function byUuid(uuid: string): Promise<Station | null> {
    const stations = await api("/json/stations/byuuid", { uuids: uuid });
    return stations?.[0] ?? null;
}

/**
 * Tells Radio Browser the station was played (their popularity ranking is based on this).
 * @param uuid
 */
function countClick(uuid: string) {
    getServers()
        .then((list) => request(`https://${list[0]}/json/url/${encodeURIComponent(uuid)}`, { timeout: 5000 }))
        .catch((error) => logger.debug(`Radio Browser click not counted: ${error.message}`));
}

export { search, nearby, findByFrequency, byUuid, countClick, frequencyPattern, pseudoStation };
