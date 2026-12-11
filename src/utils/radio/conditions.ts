import logger from "../log";
import { getJson } from "./http";
import { solarElevation, nextSunEvents } from "./sun";

/**
 * Shortwave propagation outlook: space weather from NOAA SWPC plus the sun's position at the listener,
 * turned into a rough "which bands are open" estimate.
 * The model is deliberately simple: an F2 critical frequency from the solar flux and the time of day gives a MUF
 * (3000 km hop), D-layer absorption from the sun's elevation gives a LUF. Bands between the two are open.
 */
export type SpaceWeather = {
    /** 10.7 cm solar flux */
    sfi: number | null;
    /** Planetary K index (0-9) */
    kp: number | null;
    /** NOAA scales (radio blackout, radiation storm, geomagnetic storm) */
    scales: { r: number, s: number, g: number } | null;
    fetchedAt: number;
};
export type BandStatus = "good" | "fair" | "poor" | "local";

const SWPC = "https://services.swpc.noaa.gov";
const CACHE_MS = 15 * 60 * 1000;

/** Rows of the outlook: a representative frequency (MHz) for each group of bands */
const BAND_GROUPS = [
    { name: "Mediumwave (AM band)", mhz: 1.0, mediumwave: true },
    { name: "160 m", mhz: 1.9 },
    { name: "120 / 90 m tropical", mhz: 3.2 },
    { name: "80 / 75 m", mhz: 3.75 },
    { name: "60 / 49 m", mhz: 5.9 },
    { name: "41 / 40 m", mhz: 7.2 },
    { name: "31 / 30 m", mhz: 9.8 },
    { name: "25 m", mhz: 11.8 },
    { name: "22 / 20 m", mhz: 14.0 },
    { name: "19 / 17 / 16 m", mhz: 16.5 },
    { name: "15 / 13 m", mhz: 21.4 },
    { name: "12 / 11 m", mhz: 25.0 },
    { name: "10 m", mhz: 28.5 },
];


let cached: SpaceWeather | null = null;

let loading: Promise<SpaceWeather> | null = null;

async function fetchSpaceWeather(): Promise<SpaceWeather> {
    const [flux, kIndex, scales] = await Promise.allSettled([
        getJson(`${SWPC}/products/summary/10cm-flux.json`),
        getJson(`${SWPC}/products/noaa-planetary-k-index.json`),
        getJson(`${SWPC}/products/noaa-scales.json`),
    ]);
    const weather: SpaceWeather = { sfi: null, kp: null, scales: null, fetchedAt: Date.now() };

    if (flux.status === "fulfilled") {
        const value = Array.isArray(flux.value) ? flux.value[0]?.flux : flux.value?.Flux ?? flux.value?.flux;
        weather.sfi = Number(value) || null;
    }
    if (kIndex.status === "fulfilled" && Array.isArray(kIndex.value)) {
        // Objects ({ Kp }) on the current API, arrays with a header row on the old one
        const last = kIndex.value.at(-1);
        const header = Array.isArray(kIndex.value[0]) ? kIndex.value[0] : null;
        const value = Array.isArray(last) ? last[header?.indexOf("Kp") ?? 1] : last?.Kp ?? last?.kp_index;
        weather.kp = Number.isFinite(Number(value)) ? Number(value) : null;
    }
    if (scales.status === "fulfilled" && scales.value?.["0"]) {
        const now = scales.value["0"];
        weather.scales = { r: Number(now.R?.Scale) || 0, s: Number(now.S?.Scale) || 0, g: Number(now.G?.Scale) || 0 };
    }
    const failed = [flux, kIndex, scales].filter((result) => result.status === "rejected");
    if (failed.length) logger.warning(`Space weather: ${failed.length} NOAA request(s) failed (${failed[0].reason?.message})`);
    return weather;
}

/**
 * Current space weather (cached for 15 minutes).
 */
async function spaceWeather(): Promise<SpaceWeather> {
    if (cached && Date.now() - cached.fetchedAt < CACHE_MS) return cached;
    loading ??= fetchSpaceWeather()
        .then((weather) => cached = weather)
        .finally(() => loading = null);
    return loading;
}

/**
 * @param value
 * @param min
 * @param max
 */
function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

/**
 * Rough MUF and LUF for a place and time.
 * @param elevation Sun elevation (degrees)
 * @param weather
 * @returns MHz
 */
function usableRange(elevation: number, weather: SpaceWeather): { muf: number, luf: number } {
    const sfi = clamp(weather.sfi ?? 100, 60, 300);
    const kp = weather.kp ?? 2;
    // 0 at night (sun 6° below the horizon), 1 once the sun is 12° up
    const daylight = clamp((elevation + 6) / 18, 0, 1);
    const foF2Day = 4 + 0.045 * sfi;
    const foF2Night = 0.8 + 0.4 * foF2Day;
    let foF2 = foF2Night + (foF2Day - foF2Night) * daylight;
    // Geomagnetic storms depress the F2 layer
    if (kp > 4) foF2 *= 1 - 0.06 * (kp - 4);
    const muf = 3 * foF2;

    // D layer absorption grows with the sun's height and the solar flux, solar flares (R scale) add to it
    const sunHeight = Math.max(0, Math.sin((elevation * Math.PI) / 180));
    let luf = 1.5 + 7 * sunHeight ** 0.75 * (1 + (sfi - 70) / 300);
    if (elevation > 0 && weather.scales?.r) luf += 2 * weather.scales.r;
    return { muf, luf };
}

/**
 * @param group
 * @param elevation
 * @param range
 * @param weather
 */
function bandStatus(group: { mhz: number, mediumwave?: boolean }, elevation: number, { muf, luf }: { muf: number, luf: number }, weather: SpaceWeather): BandStatus {
    if (group.mediumwave) {
        if (elevation > 0) return "local";
        return elevation > -6 ? "fair" : "good";
    }
    let status: BandStatus = group.mhz > muf || group.mhz < luf ? "poor" : group.mhz <= muf * 0.85 && group.mhz >= luf * 1.25 ? "good" : "fair";
    // Strong storms: even "open" bands are noisy and fade
    if ((weather.kp ?? 0) >= 6 && status === "good") status = "fair";
    return status;
}

/**
 * The outlook for a place, now.
 * @param place
 * @param [date]
 */
async function outlook(place: { lat: number, lon: number }, date: Date = new Date()): Promise<{ weather: SpaceWeather, elevation: number, muf: number, luf: number, sun: ReturnType<typeof nextSunEvents>, bands: { name: string, mhz: number, status: BandStatus }[] }> {
    const weather = await spaceWeather().catch(() => ({ sfi: null, kp: null, scales: null, fetchedAt: Date.now() }));
    const elevation = solarElevation(date, place.lat, place.lon);
    const range = usableRange(elevation, weather);
    return {
        weather,
        elevation,
        ...range,
        sun: nextSunEvents(date, place.lat, place.lon),
        bands: BAND_GROUPS.map((group) => ({ name: group.name, mhz: group.mhz, status: bandStatus(group, elevation, range, weather) })),
    };
}

/**
 * "Quiet", "Minor storm (G1)"...
 * @param kp
 */
function describeKp(kp: number | null): string {
    if (kp === null) return "unknown";
    if (kp < 3) return "quiet";
    if (kp < 4) return "unsettled";
    if (kp < 5) return "active";
    return `storm (G${Math.min(5, Math.floor(kp) - 4)})`;
}

export { outlook, spaceWeather, usableRange, describeKp, BAND_GROUPS };
