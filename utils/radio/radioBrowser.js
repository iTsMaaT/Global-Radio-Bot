const config = require("@utils/config/configUtils");
const logger = require("@utils/log");
const { getJson, request } = require("./http");
const { distanceKm } = require("./geo");
const wikidata = require("./wikidata");

/**
 * Radio Browser (https://www.radio-browser.info): community directory of ~50 000 internet radio stations.
 *
 * @typedef {object} Station
 * @property {string} stationuuid
 * @property {string} name
 * @property {string} url
 * @property {string} url_resolved
 * @property {string} homepage
 * @property {string} favicon
 * @property {string} tags
 * @property {string} country
 * @property {string} countrycode
 * @property {string} state
 * @property {string} language
 * @property {number} votes
 * @property {number} clickcount
 * @property {string} codec
 * @property {number} bitrate
 * @property {number} hls
 * @property {number} lastcheckok
 * @property {number | null} geo_lat
 * @property {number | null} geo_long
 */

const FALLBACK_SERVERS = ["de1.api.radio-browser.info", "de2.api.radio-browser.info", "fi1.api.radio-browser.info", "nl1.api.radio-browser.info"];
/** @type {string[] | null} */
let servers = null;

/** @returns {Promise<string[]>} Mirrors, the preferred one first */
async function getServers() {
    const configured = config.get("radio")?.radioBrowserServer;
    if (configured) return [configured];
    if (servers) return servers;
    try {
        const list = await getJson("https://all.api.radio-browser.info/json/servers", { timeout: 8000 });
        servers = [...new Set(list.map((server) => server.name))].sort(() => Math.random() - 0.5);
    } catch {
        servers = [];
    }
    servers = [...new Set([...servers, ...FALLBACK_SERVERS])];
    return servers;
}

/**
 * GET on the first mirror that answers.
 * @param {string} path
 * @param {Record<string, string | number | boolean | undefined>} [params]
 * @returns {Promise<any>}
 */
async function api(path, params = {}) {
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
 * @param {Station[]} stations
 * @returns {Station[]} Without duplicates (same stream or same name + country)
 */
function dedupe(stations) {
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
 * @param {object} options
 * @param {string} [options.name]
 * @param {string} [options.tag]
 * @param {string} [options.countrycode]
 * @param {string} [options.language]
 * @param {number} [options.limit]
 * @returns {Promise<Station[]>}
 */
async function search({ name, tag, countrycode, language, limit = 25 }) {
    const stations = await api("/json/stations/search", {
        name, tag, countrycode, language,
        hidebroken: true, order: "clickcount", reverse: true, limit: limit * 2,
    });
    return dedupe(stations).slice(0, limit);
}

/**
 * Stations around a place (only those with coordinates in the directory), most popular first.
 * @param {{ lat: number, lon: number }} location
 * @param {object} [options]
 * @param {number} [options.radiusKm]
 * @param {string} [options.name]
 * @param {number} [options.limit]
 * @returns {Promise<(Station & { distance: number })[]>}
 */
async function nearby(location, { radiusKm, name, limit = 25 } = {}) {
    const radius = radiusKm ?? config.get("radio")?.nearbyRadiusKm ?? 100;
    const stations = await api("/json/stations/search", {
        geo_lat: location.lat, geo_long: location.lon, geo_distance: Math.round(radius * 1000),
        name, hidebroken: true, order: "clickcount", reverse: true, limit: 300,
    });
    return dedupe(stations)
        .map((station) => ({ ...station, distance: station.geo_lat !== null ? distanceKm(location, { lat: station.geo_lat, lon: station.geo_long }) : radius }))
        .sort((a, b) => b.clickcount - a.clickcount || b.votes - a.votes)
        .slice(0, limit);
}

/**
 * Text forms of an FM frequency in station names: 101.1 -> "101.1", "101,1", "1011" ; 98.5 -> "98.5", "98,5", "985".
 * @param {number} hz
 * @returns {RegExp}
 */
function frequencyPattern(hz) {
    const mhz = (hz / 1e6).toFixed(1).replace(/\.0$/, "");
    const [whole, decimal] = mhz.split(".");
    const forms = decimal ? [`${whole}[.,]${decimal}`, `${whole}${decimal}`] : [`${whole}(?:[.,]0)?`];
    return new RegExp(`(?:^|[^\\d.,])(?:${forms.join("|")})(?:\\s*(?:fm|mhz))?(?![\\d]|[.,]\\d)`, "i");
}

/**
 * Lowercase without accents, for comparing names and regions ("Québec" = "quebec").
 * @param {string} text
 * @returns {string}
 */
function fold(text) {
    return String(text ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

/**
 * "https://www.985fm.ca/live" -> "985fm.ca"
 * @param {string | null | undefined} url
 * @returns {string | null}
 */
function domain(url) {
    try {
        return new URL(url).hostname.replace(/^(www\d?|m|live|player|radio)\./, "").toLowerCase();
    } catch {
        return null;
    }
}

/**
 * A station-like object for a bare stream URL (from Wikidata).
 * @param {string} name
 * @param {string} url
 * @param {string | null} homepage
 * @returns {Station}
 */
function pseudoStation(name, url, homepage) {
    return {
        stationuuid: "", name, url, url_resolved: url, homepage: homepage ?? "", favicon: "", tags: "", country: "", countrycode: "",
        state: "", language: "", votes: 0, clickcount: 0, codec: "", bitrate: 0, hls: 0, lastcheckok: 1, geo_lat: null, geo_long: null,
    };
}

/**
 * Finds the internet stream of an FM (or AM) station from its frequency and the listener's location:
 * - Wikidata says which stations broadcast on that frequency nearby (name, website, sometimes the stream)
 * - Radio Browser stations are matched by website, call sign, or the frequency in their name + location/region
 * @param {number} hz
 * @param {import("./geo").Place} place
 * @returns {Promise<(Station & { distance: number | null, match: string })[]>} Best matches first
 */
async function findByFrequency(hz, place) {
    const pattern = frequencyPattern(hz);
    const mentionsFrequency = (station) => pattern.test(` ${station.name} `) || station.tags.split(",").some((tag) => pattern.test(` ${tag} `));
    const radius = Math.max(config.get("radio")?.maxLocalDistanceKm?.fm ?? 120, 60);
    const city = fold(place.label.split(",")[0]);
    const state = fold(place.state);
    const stationDistance = (station) => station.geo_lat !== null && station.geo_long !== null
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
    /** @type {Map<string, Station & { distance: number | null, match: string, score: number }>} */
    const found = new Map();
    const add = (station, score, match) => {
        const key = station.stationuuid || station.url;
        const existing = found.get(key);
        if (!existing || existing.score > score) found.set(key, { ...station, distance: stationDistance(station), match, score });
    };

    for (const station of [...local, ...byName, ...byCallSign]) {
        const official = officialDomains.get(domain(station.homepage));
        if (official) {
            add(station, official.distance / 10, `${official.name}'s website`);
            continue;
        }
        if (callSigns.some((sign) => fold(station.name).includes(fold(sign)))) {
            add(station, 5, "call sign");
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
 * @param {string} uuid
 * @returns {Promise<Station | null>}
 */
async function byUuid(uuid) {
    const stations = await api("/json/stations/byuuid", { uuids: uuid });
    return stations?.[0] ?? null;
}

/**
 * Tells Radio Browser the station was played (their popularity ranking is based on this).
 * @param {string} uuid
 */
function countClick(uuid) {
    getServers()
        .then((list) => request(`https://${list[0]}/json/url/${encodeURIComponent(uuid)}`, { timeout: 5000 }))
        .catch((error) => logger.debug(`Radio Browser click not counted: ${error.message}`));
}

module.exports = { search, nearby, findByFrequency, byUuid, countClick, frequencyPattern, pseudoStation };
