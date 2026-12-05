const config = require("@utils/config/configUtils");
const { getJson } = require("./http");

/**
 * @typedef {object} Place
 * @property {number} lat
 * @property {number} lon
 * @property {string} label Human readable name ("Montréal, Québec, Canada")
 * @property {string} [countryCode] ISO 3166-1 alpha-2, uppercase
 * @property {string} [state]
 */

/**
 * Great-circle distance.
 * @param {{ lat: number, lon: number }} a
 * @param {{ lat: number, lon: number }} b
 * @returns {number} Kilometers
 */
function distanceKm(a, b) {
    const rad = (d) => (d * Math.PI) / 180;
    const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
        + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
    return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * "45.5, -73.6" / "45.5 -73.6" -> coordinates, or null.
 * @param {string} text
 * @returns {{ lat: number, lon: number } | null}
 */
function parseCoordinates(text) {
    const match = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,; ]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text);
    if (!match) return null;
    const lat = Number(match[1]);
    const lon = Number(match[2]);
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { lat, lon };
}

/**
 * Maidenhead grid locator ("FN25", "JO62qm") -> center coordinates, or null.
 * @param {string} text
 * @returns {{ lat: number, lon: number } | null}
 */
function parseLocator(text) {
    const loc = text.trim().toUpperCase();
    if (!/^[A-R]{2}\d{2}([A-X]{2})?$/.test(loc)) return null;
    let lon = (loc.charCodeAt(0) - 65) * 20 - 180 + Number(loc[2]) * 2;
    let lat = (loc.charCodeAt(1) - 65) * 10 - 90 + Number(loc[3]);
    if (loc.length === 6) {
        lon += (loc.charCodeAt(4) - 65) * (2 / 24) + 1 / 24;
        lat += (loc.charCodeAt(5) - 65) * (1 / 24) + 1 / 48;
    } else {
        lon += 1;
        lat += 0.5;
    }
    return { lat, lon };
}

// Nominatim allows 1 request per second: queue them
let lastRequest = 0;
let queue = Promise.resolve();
/** @type {Map<string, any>} */
const cache = new Map();

/**
 * @param {string} path
 * @param {Record<string, string>} params
 * @returns {Promise<any>}
 */
function nominatim(path, params) {
    const base = config.get("radio")?.nominatimUrl ?? "https://nominatim.openstreetmap.org";
    const url = new URL(path, base.endsWith("/") ? base : `${base}/`);
    for (const [key, value] of Object.entries({ format: "jsonv2", addressdetails: "1", "accept-language": "en", ...params }))
        url.searchParams.set(key, value);
    const key = url.toString();
    if (cache.has(key)) return Promise.resolve(cache.get(key));

    const run = queue.then(async () => {
        const wait = lastRequest + 1100 - Date.now();
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
        lastRequest = Date.now();
        const result = await getJson(url, { timeout: 10000 });
        if (cache.size > 2000) cache.delete(cache.keys().next().value);
        cache.set(key, result);
        return result;
    });
    queue = run.catch(() => null);
    return run;
}

/**
 * @param {any} address Nominatim address block
 * @returns {{ countryCode?: string, state?: string }}
 */
function addressParts(address = {}) {
    return { countryCode: address.country_code?.toUpperCase(), state: address.state ?? address.region ?? address.province };
}

/**
 * Place name, coordinates or grid locator -> place.
 * @param {string} query
 * @returns {Promise<Place | null>}
 */
async function resolvePlace(query) {
    const text = query.trim();
    if (!text) return null;
    const coordinates = parseCoordinates(text) ?? parseLocator(text);
    if (coordinates) {
        const reversed = await reverse(coordinates).catch(() => null);
        return reversed ?? { ...coordinates, label: `${coordinates.lat.toFixed(3)}, ${coordinates.lon.toFixed(3)}` };
    }

    const results = await nominatim("search", { q: text, limit: "1" });
    const hit = results?.[0];
    if (!hit) return null;
    return { lat: Number(hit.lat), lon: Number(hit.lon), label: hit.display_name, ...addressParts(hit.address) };
}

/**
 * Coordinates -> place with country and state.
 * @param {{ lat: number, lon: number }} coordinates
 * @returns {Promise<Place | null>}
 */
async function reverse({ lat, lon }) {
    const hit = await nominatim("reverse", { lat: String(lat), lon: String(lon), zoom: "10" });
    if (!hit || hit.error) return null;
    return { lat, lon, label: hit.display_name, ...addressParts(hit.address) };
}

/**
 * A short version of a place label ("Montréal, Québec, Canada" stays, long OSM labels are trimmed).
 * @param {string} label
 * @returns {string}
 */
function shortLabel(label) {
    const parts = label.split(",").map((part) => part.trim()).filter((part) => part && !/^\d[\d -]*$/.test(part));
    return parts.length > 3 ? [parts[0], ...parts.slice(-2)].join(", ") : parts.join(", ");
}

module.exports = { distanceKm, parseCoordinates, parseLocator, resolvePlace, reverse, shortLabel };
