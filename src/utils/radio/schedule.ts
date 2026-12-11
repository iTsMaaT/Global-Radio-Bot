import config from "../config/configUtils";
import logger from "../log";
import * as db from "../db";
import { request } from "./http";

/**
 * Shortwave/mediumwave broadcast schedules from EiBi (http://www.eibispace.de), stored in data/bot.db.
 * EiBi publishes one file per broadcasting season: A (last Sunday of March -> last Sunday of October) and B (the rest).
 */
export type ScheduleEntry = {
    khz: number;
    /** Minutes after 00:00 UTC */
    startMin: number;
    /** Minutes after 00:00 UTC (1440 = 24:00), smaller than startMin when it crosses midnight */
    endMin: number;
    /** EiBi days ("" = daily, "Mo-Fr", "Sa,Su", "1245", "irr"...) */
    days: string;
    /** Country of the station (ITU code) */
    itu: string;
    station: string;
    /** EiBi language code */
    language: string;
    /** Target area code */
    target: string;
    /** Transmitter site code */
    remarks: string;
    /** "ddmm" */
    validFrom: string | null;
    /** "ddmm" */
    validTo: string | null;
};


const DEFAULT_URL = "http://www.eibispace.de/dx/sked-{season}.csv";
const REFRESH_CHECK_MS = 6 * 3600 * 1000;

// The most common EiBi language codes
const LANGUAGES: Record<string, string> = {
    A: "Arabic", AF: "Afrikaans", AM: "Amharic", B: "Brazilian", BE: "Bengali", BR: "Burmese", BU: "Bulgarian", C: "Chinese", CA: "Cantonese",
    CR: "Creole", CZ: "Czech", D: "German", DR: "Dari", E: "English", F: "French", FS: "Farsi", GR: "Greek", HA: "Hausa", HB: "Hebrew",
    HI: "Hindi", HR: "Croatian", HU: "Hungarian", I: "Italian", IN: "Indonesian", J: "Japanese", K: "Korean", KH: "Khmer", KU: "Kurdish",
    L: "Latin", LA: "Lao", M: "Mandarin", MO: "Mongolian", ML: "Malay", NE: "Nepali", NL: "Dutch", NO: "Norwegian", OR: "Oromo",
    P: "Portuguese", PL: "Polish", PS: "Pashto", PJ: "Punjabi", R: "Russian", RO: "Romanian", S: "Spanish", SE: "Serbian", SO: "Somali",
    SWA: "Swahili", SWE: "Swedish", T: "Thai", TA: "Tamil", TB: "Tibetan", TG: "Tagalog", TI: "Tigrinya", TU: "Turkish", UI: "Uighur",
    UK: "Ukrainian", UR: "Urdu", UZ: "Uzbek", VN: "Vietnamese", Z: "Zulu",
    "-CW": "Morse code", "-HF": "HF data", "-TS": "time signal", "-TY": "teletype", "-MX": "music", "-EC": "empty carrier",
};

const DAY_NAMES: Record<string, number> = { Mo: 1, Tu: 2, We: 3, Th: 4, Fr: 5, Sa: 6, Su: 7 };
const MONTHS: Record<string, number> = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };


let entries: ScheduleEntry[] | null = null;

let refreshing: Promise<void> | null = null;

/**
 * Last Sunday of a month (UTC).
 * @param year
 * @param month 0-11
 * @returns ms
 */
function lastSunday(year: number, month: number): number {
    const last = new Date(Date.UTC(year, month + 1, 0));
    return last.getTime() - last.getUTCDay() * 86400000;
}

/**
 * EiBi season code for a date: "a26", "b26"...
 * @param date
 */
function seasonFor(date: Date): string {
    const year = date.getUTCFullYear();
    const time = date.getTime();
    const yy = (y: number) => String(y % 100).padStart(2, "0");
    if (time < lastSunday(year, 2)) return `b${yy(year - 1)}`;
    if (time < lastSunday(year, 9)) return `a${yy(year)}`;
    return `b${yy(year)}`;
}

/**
 * The season before.
 * @param season
 */
function previousSeason(season: string): string {
    const year = Number(season.slice(1));
    return season[0] === "b" ? `a${String(year).padStart(2, "0")}` : `b${String((year + 99) % 100).padStart(2, "0")}`;
}

/**
 * @param text EiBi CSV
 */
function parseCsv(text: string): ScheduleEntry[] {
    const result = [];
    for (const line of text.split(/\r?\n/).slice(1)) {
        const fields = line.split(";");
        if (fields.length < 8) continue;
        const khz = Number(fields[0]);
        const time = /^(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(fields[1].trim());
        if (!Number.isFinite(khz) || khz <= 0 || !time || !fields[4].trim()) continue;
        const date = (value: string | undefined) => /^\d{4}$/.test(value?.trim() ?? "") ? value!.trim() : null;
        result.push({
            khz,
            startMin: Number(time[1]) * 60 + Number(time[2]),
            endMin: Number(time[3]) * 60 + Number(time[4]),
            days: fields[2].trim(),
            itu: fields[3].trim(),
            station: fields[4].trim(),
            language: fields[5].trim(),
            target: fields[6].trim(),
            remarks: fields[7].trim(),
            validFrom: date(fields[9]),
            validTo: date(fields[10]),
        });
    }
    return result;
}

/**
 * Downloads the schedule of the current season (or the previous one if it isn't out yet) into the database.
 * @param [force]
 */
async function refresh(force: boolean = false) {
    const season = seasonFor(new Date());
    const refreshDays = config.get("radio")?.schedule?.refreshDays ?? 7;
    const storedSeason = db.getMeta("eibi_season");
    const updated = Number(db.getMeta("eibi_updated")) || 0;
    if (!force && storedSeason === season && Date.now() - updated < refreshDays * 86400000) return;

    const template = config.get("radio")?.schedule?.url ?? DEFAULT_URL;
    let lastError = null;
    for (const candidate of [season, previousSeason(season)]) {
        try {
            const response = await request(template.replace("{season}", candidate), { timeout: 60000 });
            // EiBi files are Latin-1
            const text = new TextDecoder("latin1").decode(await response.arrayBuffer());
            const parsed = parseCsv(text);
            if (parsed.length < 100) throw new Error(`only ${parsed.length} entries`);
            const database = db.getDb();
            db.transaction(() => {
                database.exec("DELETE FROM broadcast_schedule");
                const insert = database.prepare(`INSERT INTO broadcast_schedule
                    (khz, start_min, end_min, days, itu, station, language, target, remarks, valid_from, valid_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
                for (const entry of parsed)
                    insert.run(entry.khz, entry.startMin, entry.endMin, entry.days, entry.itu, entry.station, entry.language, entry.target, entry.remarks, entry.validFrom, entry.validTo);
                db.setMeta("eibi_season", season);
                db.setMeta("eibi_file", candidate);
                db.setMeta("eibi_updated", String(Date.now()));
            });
            entries = parsed;
            logger.radio(`Loaded ${parsed.length} broadcast schedule entries (EiBi ${candidate.toUpperCase()})`);
            return;
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError ?? new Error("no schedule");
}

/** Loads the schedule now if needed, then checks for a new one every few hours. */
function startAutoRefresh() {
    const run = () => {
        refreshing ??= refresh()
            .catch((error) => logger.warning(`Couldn't load the broadcast schedule: ${error.message}`))
            .finally(() => refreshing = null);
    };
    run();
    setInterval(run, REFRESH_CHECK_MS).unref();
}

/** @returns */
function all(): ScheduleEntry[] {
    if (entries) return entries;
    try {
        entries = (db.getDb().prepare("SELECT * FROM broadcast_schedule").all() as any[]).map((row): ScheduleEntry => ({
            khz: row.khz, startMin: row.start_min, endMin: row.end_min, days: row.days ?? "", itu: row.itu ?? "", station: row.station,
            language: row.language ?? "", target: row.target ?? "", remarks: row.remarks ?? "", validFrom: row.valid_from, validTo: row.valid_to,
        }));
    } catch (error) {
        logger.warning(`Couldn't read the broadcast schedule: ${error.message}`);
        return [];
    }
    return entries;
}

/** @returns */
function info(): { entries: number, file: string | null, updated: number } {
    return { entries: all().length, file: db.getMeta("eibi_file"), updated: Number(db.getMeta("eibi_updated")) || 0 };
}


const dayRules: Map<string, (date: Date) => boolean | "irregular"> = new Map();

/**
 * EiBi "days" field -> test for a UTC day.
 * @param days
 */
function dayRule(days: string): (date: Date) => boolean | "irregular" {
    const cached = dayRules.get(days);
    if (cached) return cached;
    const isoDay = (date: Date) => date.getUTCDay() || 7;
    let rule: (date: Date) => boolean | "irregular";

    if (!days) {
        rule = () => true;
    } else if (/^[1-7]+$/.test(days)) {
        rule = (date: Date) => days.includes(String(isoDay(date)));
    } else if (/^\d{1,2}[A-Z][a-z]{2}$/.test(days) && MONTHS[days.slice(-3)] !== undefined) {
        // "29Dec": that date only
        const day = Number(days.slice(0, -3));
        const month = MONTHS[days.slice(-3)];
        rule = (date: Date) => date.getUTCDate() === day && date.getUTCMonth() === month;
    } else if (/^[1-5]\.[A-Z][a-z]$/.test(days) && DAY_NAMES[days.slice(2)]) {
        // "2.Su": second Sunday of the month
        const nth = Number(days[0]);
        const weekday = DAY_NAMES[days.slice(2)];
        rule = (date: Date) => isoDay(date) === weekday && Math.ceil(date.getUTCDate() / 7) === nth;
    } else {
        // "Mo-Fr", "Tu,Fr", "SaSu", "We-Mo"
        const set = new Set<number>();
        let valid = true;
        for (const part of days.split(",")) {
            const range = /^([A-Z][a-z])-([A-Z][a-z])$/.exec(part);
            if (range && DAY_NAMES[range[1]] && DAY_NAMES[range[2]]) {
                for (let day = DAY_NAMES[range[1]], i = 0; i < 7; i++, day = (day % 7) + 1) {
                    set.add(day);
                    if (day === DAY_NAMES[range[2]]) break;
                }
            } else if (/^([A-Z][a-z])+$/.test(part) && part.match(/[A-Z][a-z]/g)!.every((name) => DAY_NAMES[name])) {
                for (const name of part.match(/[A-Z][a-z]/g)!) set.add(DAY_NAMES[name]);
            } else {
                valid = false;
            }
        }
        // irr, alt, Ram, holidays...: shown, but flagged
        rule = valid && set.size ? (date: Date) => set.has(isoDay(date)) : () => "irregular" as const;
    }
    dayRules.set(days, rule);
    return rule;
}

/**
 * "ddmm" -> the closest such date to now.
 * @param ddmm
 * @param now
 * @returns ms
 */
function nearestDate(ddmm: string, now: Date): number {
    const day = Number(ddmm.slice(0, 2));
    const month = Number(ddmm.slice(2)) - 1;
    const year = now.getUTCFullYear();
    return [year - 1, year, year + 1]
        .map((y) => Date.UTC(y, month, day))
        .sort((a, b) => Math.abs(a - now.getTime()) - Math.abs(b - now.getTime()))[0];
}

/**
 * Whether an entry is on the air at a moment.
 * @param entry
 * @param [now]
 */
function onAir(entry: ScheduleEntry, now: Date = new Date()): boolean | "irregular" {
    const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
    const { startMin, endMin } = entry;
    let day = now;
    if (endMin > startMin) {
        if (minutes < startMin || minutes >= endMin) return false;
    } else if (endMin < startMin) {
        // Crosses midnight: after midnight, the days rule is about yesterday
        if (minutes >= startMin) day = now;
        else if (minutes < endMin) day = new Date(now.getTime() - 86400000);
        else return false;
    }

    if (entry.validFrom && now.getTime() < nearestDate(entry.validFrom, now)) return false;
    if (entry.validTo && now.getTime() >= nearestDate(entry.validTo, now) + 86400000) return false;
    return dayRule(entry.days)(day);
}

/**
 * Everything scheduled on a frequency, by start time.
 * @param hz
 * @param [toleranceKhz]
 */
function onFrequency(hz: number, toleranceKhz: number = 1): ScheduleEntry[] {
    const khz = hz / 1000;
    return all().filter((entry) => Math.abs(entry.khz - khz) <= toleranceKhz).sort((a, b) => a.startMin - b.startMin || a.khz - b.khz);
}

/**
 * What's on the air now, by frequency.
 * @param [filters]
 * @param [filters.lowKhz]
 * @param [filters.highKhz]
 * @param [filters.language] Language code or name ("E", "english")
 * @param [filters.query] Station name contains...
 * @param [date]
 */
function onAirNow({ lowKhz = 0, highKhz = Infinity, language, query }: { lowKhz?: number; highKhz?: number; language?: string; query?: string } = {}, date: Date = new Date()): (ScheduleEntry & { irregular: boolean })[] {
    const languageNeedle = language?.trim().toLowerCase();
    const queryNeedle = query?.trim().toLowerCase();
    const result = [];
    for (const entry of all()) {
        if (entry.khz < lowKhz || entry.khz > highKhz) continue;
        if (queryNeedle && !entry.station.toLowerCase().includes(queryNeedle)) continue;
        if (languageNeedle) {
            const codes = entry.language.split(",").map((code) => code.trim());
            if (!codes.some((code) => code.toLowerCase() === languageNeedle || languageName(code).toLowerCase().startsWith(languageNeedle))) continue;
        }
        const status = onAir(entry, date);
        if (status) result.push({ ...entry, irregular: status === "irregular" });
    }
    return result.sort((a, b) => a.khz - b.khz);
}

/**
 * @param code EiBi language code
 */
function languageName(code: string): string {
    return LANGUAGES[code] ?? code;
}

/**
 * @param minutes
 * @returns "0930"
 */
function hhmm(minutes: number): string {
    return `${String(Math.floor(minutes / 60)).padStart(2, "0")}${String(minutes % 60).padStart(2, "0")}`;
}

/**
 * "CFRX Toronto · English → NAm (CAN) · 0000-2400 UTC daily"
 * @param entry
 * @param [options]
 */
function describe(entry: ScheduleEntry, { time = true }: { time?: boolean } = {}): string {
    const languages = entry.language ? entry.language.split(",").map((code) => languageName(code.trim())).join("/") : null;
    const parts = [
        `**${entry.station}**`,
        [languages, entry.target ? `→ ${entry.target}` : null].filter(Boolean).join(" ") || null,
        entry.itu ? `(${entry.itu})` : null,
    ].filter(Boolean);
    const when = time ? ` · ${hhmm(entry.startMin)}-${hhmm(entry.endMin)} UTC${entry.days ? ` ${entry.days}` : ""}` : "";
    return `${parts.join(" ")}${when}`;
}

export { refresh, startAutoRefresh, all, info, onAir, onAirNow, onFrequency, describe, languageName, seasonFor, parseCsv, dayRule, hhmm };
