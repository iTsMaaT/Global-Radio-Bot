import logger from "../log";
import { getJson, request } from "./http";
import { distanceKm } from "./geo";

/**
 * SatNOGS (network.satnogs.org): volunteer ground stations record satellite passes and publish the audio, a
 * waterfall picture and whatever they decoded (Meteor weather pictures, ISS SSTV...). Everything here is a recording
 * of a pass that already happened, not live: /sat posts them in the chat.
 */

const API = "https://network.satnogs.org/api";
const SITE = "https://network.satnogs.org";
// Observation lists are cached this long: SatNOGS is run by volunteers, and passes are minutes apart anyway
const CACHE_MS = 5 * 60000;
// A closer ground station wins only among recordings this recent (else the newest wins)
const NEAR_WINDOW_MS = 24 * 3600000;

export type Satellite = {
    norad: number;
    name: string;
    /** Other names people type */
    aliases: string[];
    /** What can be heard / seen */
    about: string;
    /** Its passes come with decoded pictures */
    pictures?: boolean;
};

/** Satellites whose SatNOGS recordings are worth a listen (checked against the network in December 2026) */
const SATELLITES: Satellite[] = [
    { norad: 25544, name: "ISS", aliases: ["zarya", "international space station", "ariss"], about: "Voice repeater, APRS, SSTV events, school contacts with the crew", pictures: true },
    { norad: 27607, name: "SO-50 (SaudiSat 1C)", aliases: ["so50", "saudisat"], about: "FM voice repeater: hams talking through it" },
    { norad: 43017, name: "AO-91 (Fox-1B)", aliases: ["ao91", "fox-1b", "fox1b"], about: "FM voice repeater" },
    { norad: 40967, name: "AO-85 (Fox-1A)", aliases: ["ao85", "fox-1a", "fox1a"], about: "FM voice repeater" },
    { norad: 22825, name: "AO-27 (EyeSat A)", aliases: ["ao27", "eyesat"], about: "FM voice repeater and AFSK beacon" },
    { norad: 43678, name: "PO-101 (Diwata-2)", aliases: ["po101", "diwata"], about: "FM voice repeater" },
    { norad: 7530, name: "AO-7", aliases: ["ao7", "oscar 7"], about: "Launched in 1974 and still working: linear transponder, CW beacon" },
    { norad: 24278, name: "FO-29 (JAS-2)", aliases: ["fo29", "jas-2", "jas2"], about: "Linear transponder: SSB and CW contacts" },
    { norad: 39444, name: "AO-73 (FUNcube-1)", aliases: ["ao73", "funcube"], about: "Linear transponder and BPSK telemetry" },
    { norad: 57166, name: "Meteor-M N2-3", aliases: ["meteor", "meteor m2-3", "meteor-m2 3"], about: "Russian weather satellite: LRPT pictures of the clouds below it", pictures: true },
    { norad: 59051, name: "Meteor-M N2-4", aliases: ["meteor", "meteor m2-4", "meteor-m2 4"], about: "Russian weather satellite: LRPT pictures of the clouds below it", pictures: true },
];

export type Observation = {
    id: number;
    start: string;
    end: string;
    ground_station: number;
    norad_cat_id: number;
    /** Audio (.ogg) */
    payload: string | null;
    /** Waterfall picture (.png) */
    waterfall: string | null;
    demoddata: { payload_demod: string }[];
    station_name: string;
    station_lat: number | null;
    station_lng: number | null;
    max_altitude: number | null;
    transmitter_description: string | null;
    transmitter_mode: string | null;
    observation_frequency: number | null;
    /** "0 ISS (ZARYA)" */
    tle0: string | null;
};

const cache: Map<string, { at: number, value: Promise<Observation[]> }> = new Map();

/**
 * The latest good observations of a satellite, newest first (at most 25: one page).
 * @param norad
 * @param withSignal Only passes whose waterfall shows a signal (for listening)
 */
function observations(norad: number, withSignal: boolean): Promise<Observation[]> {
    const url = `${API}/observations/?format=json&status=good&norad_cat_id=${norad}${withSignal ? "&waterfall_status=1" : ""}`;
    const cached = cache.get(url);
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
    const value = getJson(url).then((list) => {
        if (!Array.isArray(list)) throw new Error("unexpected answer");
        return (list as Observation[]).filter((observation) => observation.norad_cat_id === norad);
    });
    // A failure isn't cached
    value.catch((error) => {
        cache.delete(url);
        logger.warning(`SatNOGS observations of ${norad} failed: ${error.message}`);
    });
    cache.set(url, { at: Date.now(), value });
    return value;
}

/**
 * Recordings to play, best first: the closest ground station among the last day's passes when the listener's
 * location is known, else the newest.
 * @param norad
 * @param place
 */
async function recordings(norad: number, place: { lat: number, lon: number } | null): Promise<Observation[]> {
    const list = (await observations(norad, true)).filter((observation) => observation.payload);
    if (!place || !list.length) return list;
    const newest = Date.parse(list[0].start);
    const distance = (observation: Observation) => stationDistance(observation, place) ?? Infinity;
    const recent = list.filter((observation) => newest - Date.parse(observation.start) < NEAR_WINDOW_MS).sort((a, b) => distance(a) - distance(b));
    return [...recent, ...list.filter((observation) => !recent.includes(observation))];
}

/**
 * The newest pass that came with decoded pictures, and those pictures (best first).
 * @param norad
 */
async function latestPictures(norad: number): Promise<{ observation: Observation, pictures: string[] } | null> {
    for (const observation of await observations(norad, false)) {
        const found = pictures(observation);
        if (found.length) return { observation, pictures: found };
    }
    return null;
}

/**
 * Decoded pictures of an observation, colour composites first, single channels (infrared...) last.
 * @param observation
 */
function pictures(observation: Observation): string[] {
    const score = (url: string) => {
        const name = url.slice(url.lastIndexOf("/") + 1).toLowerCase();
        let value = 0;
        if (/rgb|msa|colou?r|natural|221/.test(name)) value += 2;
        if (/map|projected/.test(name)) value += 1;
        if (/(^|[^a-z])(ir|infrared|thermal|ch\d|channel)/.test(name)) value -= 1;
        return value;
    };
    return observation.demoddata
        .map((data) => data.payload_demod)
        .filter((url) => typeof url === "string" && /^https:\/\/.+\.(png|jpe?g)$/i.test(url))
        .sort((a, b) => score(b) - score(a));
}

/**
 * @param observation
 * @param place
 */
function stationDistance(observation: Observation, place: { lat: number, lon: number } | null): number | null {
    if (!place || observation.station_lat === null || observation.station_lng === null) return null;
    return distanceKm(place, { lat: observation.station_lat, lon: observation.station_lng });
}

/**
 * Downloads a recording, or returns its size when it's bigger than maxBytes (without downloading the rest).
 * @param url
 * @param maxBytes
 */
async function download(url: string, maxBytes: number): Promise<{ data: Buffer } | { tooBig: number }> {
    const response = await request(url, { timeout: 60000 });
    const declared = Number(response.headers.get("content-length"));
    if (declared > maxBytes) {
        await response.body?.cancel().catch(() => null);
        return { tooBig: declared };
    }
    const parts: Buffer[] = [];
    let size = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.length;
        if (size > maxBytes) return { tooBig: size };
        parts.push(Buffer.from(chunk));
    }
    return { data: Buffer.concat(parts) };
}

/**
 * A known satellite, or a NORAD catalog number.
 * @param input Autocomplete value (NORAD number) or what the user typed
 */
function findSatellite(input: string): Satellite | null {
    const text = input.trim().toLowerCase();
    if (/^\d{1,6}$/.test(text)) {
        const norad = Number(text);
        return SATELLITES.find((satellite) => satellite.norad === norad) ?? { norad, name: `NORAD ${norad}`, aliases: [], about: "" };
    }
    return SATELLITES.find((satellite) => satellite.name.toLowerCase() === text || satellite.aliases.includes(text))
        ?? SATELLITES.find((satellite) => satellite.name.toLowerCase().includes(text) || satellite.aliases.some((alias) => alias.includes(text)))
        ?? null;
}

/**
 * Autocomplete: the known satellites matching what was typed.
 * @param query
 * @param [picturesOnly]
 */
function searchSatellites(query: string, picturesOnly = false): Satellite[] {
    const text = query.trim().toLowerCase();
    return SATELLITES.filter((satellite) => (!picturesOnly || satellite.pictures)
        && (!text || satellite.name.toLowerCase().includes(text) || satellite.aliases.some((alias) => alias.includes(text)) || String(satellite.norad) === text));
}

/**
 * The satellite's name from an observation's TLE when it isn't a known one ("0 ISS (ZARYA)" -> "ISS (ZARYA)").
 * @param satellite
 * @param observation
 */
function displayName(satellite: Satellite, observation: Observation): string {
    if (!satellite.name.startsWith("NORAD ")) return satellite.name;
    return observation.tle0?.replace(/^0\s+/, "").trim() || satellite.name;
}

/**
 * @param observation
 */
function observationUrl(observation: Observation): string {
    return `${SITE}/observations/${observation.id}/`;
}

/**
 * @param observation
 */
function stationUrl(observation: Observation): string {
    return `${SITE}/stations/${observation.ground_station}/`;
}

export {
    SATELLITES, observations, recordings, latestPictures, pictures, stationDistance, download, findSatellite, searchSatellites,
    displayName, observationUrl, stationUrl,
};
