const { escapeMarkdown } = require("discord.js");
const { parseLocator, distanceKm } = require("./geo");

/**
 * Data modes that OpenWebRX receivers decode for /decode: the bot only shows what the receiver sends back.
 *
 * - wsjt: FT8, FT4, WSPR, JS8 (one object per decoded message)
 * - packet: APRS, AIS (one object per packet)
 * - text: NAVTEX, RTTY, CW (a stream of characters)
 * - image: SSTV, weather fax (picture lines)
 *
 * "dial" decoders are tuned to the frequency as given (the convention for FT8, SSTV...), "center" ones are given the
 * signal's own frequency and listen to it at `offset` Hz in the audio (dial = frequency - offset).
 *
 * @typedef {object} Decoder
 * @property {string} id
 * @property {string} name
 * @property {string} emoji
 * @property {string} mod OpenWebRX secondary mode
 * @property {"wsjt" | "packet" | "text" | "image"} kind
 * @property {"dial" | "center"} reference
 * @property {number} offset Audio frequency of the signal (Hz)
 * @property {(frequency: number) => import("./bands").Mode} underlying
 * @property {((context: { day: boolean, americas: boolean }) => number) | null} frequency Default frequency (Hz), null: must be given
 * @property {string} description
 */

const usb = () => "usb";
const nfm = () => "nfm";

/** @type {Record<string, Decoder>} */
const DECODERS = {
    ft8: {
        id: "ft8", name: "FT8", emoji: "📶", mod: "ft8", kind: "wsjt", reference: "dial", offset: 1500, underlying: usb,
        frequency: ({ day }) => day ? 14074e3 : 7074e3,
        description: "Ham radio's most popular digital mode: short exchanges of call signs, grid squares and signal reports, every 15 seconds.",
    },
    ft4: {
        id: "ft4", name: "FT4", emoji: "📶", mod: "ft4", kind: "wsjt", reference: "dial", offset: 1500, underlying: usb,
        frequency: ({ day }) => day ? 14080e3 : 7047.5e3,
        description: "Faster cousin of FT8 (7.5 second cycles), popular in contests.",
    },
    wspr: {
        id: "wspr", name: "WSPR", emoji: "🛰️", mod: "wspr", kind: "wsjt", reference: "dial", offset: 1500, underlying: usb,
        frequency: ({ day }) => day ? 14095.6e3 : 7038.6e3,
        description: "Low power beacons (often under 1 W) used to test propagation. Decodes come every 2 minutes.",
    },
    js8: {
        id: "js8", name: "JS8Call", emoji: "💬", mod: "js8", kind: "wsjt", reference: "dial", offset: 1500, underlying: usb,
        frequency: ({ day }) => day ? 14078e3 : 7078e3,
        description: "Keyboard chat between hams, built on FT8's modulation.",
    },
    aprs: {
        id: "aprs", name: "APRS", emoji: "📍", mod: "packet", kind: "packet", reference: "center", offset: 0, underlying: nfm,
        frequency: ({ americas }) => americas ? 144.39e6 : 144.8e6,
        description: "Position reports, weather stations and messages from hams' cars, balloons, digipeaters and the ISS (local VHF).",
    },
    ais: {
        id: "ais", name: "AIS", emoji: "🚢", mod: "ais", kind: "packet", reference: "center", offset: 0, underlying: nfm,
        frequency: () => 161.975e6,
        description: "Ships broadcasting their identity and position (local VHF: needs a receiver near a coast or big river).",
    },
    navtex: {
        id: "navtex", name: "NAVTEX", emoji: "⚓", mod: "navtex", kind: "text", reference: "center", offset: 1000, underlying: usb,
        frequency: () => 518e3,
        description: "Navigation warnings and weather for ships, sent as text by coast stations in turn (each one every 4 hours, so give it time).",
    },
    rtty: {
        id: "rtty", name: "RTTY (weather)", emoji: "📠", mod: "rtty450", kind: "text", reference: "center", offset: 1000, underlying: usb,
        frequency: () => 10100.8e3,
        description: "Teleprinter: the German Weather Service sends weather reports this way around the clock (50 baud, 450 Hz shift).",
    },
    cw: {
        id: "cw", name: "Morse (CW)", emoji: "🔤", mod: "cwdecoder", kind: "text", reference: "center", offset: 700, underlying: usb,
        frequency: null,
        description: "Turns Morse code into text. Give the exact frequency of one station (beacons and slow, clean signals work best).",
    },
    sstv: {
        id: "sstv", name: "SSTV pictures", emoji: "🖼️", mod: "sstv", kind: "image", reference: "dial", offset: 1500,
        underlying: (frequency) => frequency < 10e6 ? "lsb" : frequency < 30e6 ? "usb" : "nfm",
        frequency: () => 14230e3,
        description: "Slow-scan TV: pictures sent by hams over voice channels, one every minute or two (also the ISS on 145.8 MHz during SSTV events).",
    },
    fax: {
        id: "fax", name: "Weather fax", emoji: "🗺️", mod: "fax", kind: "image", reference: "center", offset: 1900, underlying: usb,
        frequency: ({ americas }) => americas ? 6340.5e3 : 7880e3,
        description: "Weather maps sent by radiofax (DWD Hamburg in Europe, US Coast Guard Boston in the Americas). A chart takes 10-20 minutes: give it at least 15.",
    },
};

/**
 * Dial frequency and mode for a decoder on a frequency.
 * @param {Decoder} decoder
 * @param {number} frequency Hz
 * @returns {{ dial: number, mode: import("./bands").Mode }}
 */
function tuning(decoder, frequency) {
    const mode = decoder.underlying(frequency);
    if (decoder.reference === "dial") return { dial: frequency, mode };
    return { dial: mode === "lsb" ? frequency + decoder.offset : frequency - decoder.offset, mode };
}

/**
 * "FR" -> 🇫🇷
 * @param {string} [code]
 * @returns {string}
 */
function flag(code) {
    if (!/^[A-Z]{2}$/i.test(code ?? "")) return "";
    return String.fromCodePoint(...[...code.toUpperCase()].map((char) => 0x1f1e6 + char.charCodeAt(0) - 65));
}

/**
 * @param {number} [timestamp] ms
 * @returns {string} "HH:MM:SS" UTC
 */
function utc(timestamp) {
    return new Date(timestamp ?? Date.now()).toISOString().slice(11, 19);
}

/**
 * Collects what a decoder sends and turns it into lines for Discord.
 */
class DecodeLog {
    /** @param {Decoder} decoder */
    constructor(decoder) {
        this.decoder = decoder;
        /** @type {string[]} */
        this.lines = [];
        this.text = "";
        this.count = 0;
        /** @type {Set<string>} */
        this.stations = new Set();
        /** @type {Set<string>} */
        this.countries = new Set();
        /** @type {{ who: string, km: number, country: string } | null} */
        this.farthest = null;
        /** @type {{ lat: number, lon: number } | null} Receiver location, for distances */
        this.origin = null;
    }

    /**
     * @param {string} who
     * @param {{ lat: number, lon: number } | null} position
     * @param {string} [country]
     * @returns {string} " · 1234 km" or ""
     */
    track(who, position, country = "") {
        if (who) this.stations.add(who);
        if (!position || !this.origin) return "";
        const km = distanceKm(this.origin, position);
        if (!this.farthest || km > this.farthest.km) this.farthest = { who, km, country };
        return ` · ${Math.round(km).toLocaleString("en-US")} km`;
    }

    /**
     * @param {any} value One message from the receiver
     * @returns {boolean} Whether something new is worth showing
     */
    push(value) {
        if (typeof value === "string") {
            const clean = Array.from(value).filter((char) => char === "\n" || (char >= " " && char <= "~")).join("");
            if (!clean) return false;
            this.text = (this.text + clean).slice(-20000);
            this.count += clean.length;
            return true;
        }
        if (!value || typeof value !== "object") return false;
        const line = this.decoder.kind === "packet" ? this.packetLine(value) : this.wsjtLine(value);
        if (!line) return false;
        this.count++;
        this.lines.push(line);
        if (this.lines.length > 100) this.lines.shift();
        return true;
    }

    /**
     * @param {any} value
     * @returns {string | null}
     */
    wsjtLine(value) {
        const message = String(value.msg ?? value.message ?? "").trim();
        if (!message) return null;
        if (value.ccode) this.countries.add(value.ccode);
        const position = value.locator ? parseLocator(String(value.locator)) : null;
        const distance = this.track(value.callsign ?? "", position, value.ccode ?? "");
        const db = value.db !== undefined ? ` ${value.db > 0 ? "+" : ""}${value.db} dB` : "";
        return `\`${utc(value.timestamp)}${db}\` ${escapeMarkdown(message)} ${flag(value.ccode)}${distance}`.trim();
    }

    /**
     * @param {any} value
     * @returns {string | null}
     */
    packetLine(value) {
        let packet = value;
        if (packet.type === "thirdparty" && packet.forwarded) packet = packet.forwarded;
        if (packet.type === "nmea") return null;
        const who = String((packet.type === "item" ? packet.item : packet.type === "object" ? packet.object : packet.source) ?? "").trim();
        if (!who) return null;
        const position = Number.isFinite(packet.lat) && Number.isFinite(packet.lon) ? { lat: packet.lat, lon: packet.lon } : null;
        const distance = this.track(who, position);
        const name = packet.name ?? packet.shipname ?? packet.vessel_name;
        const comment = String(packet.comment ?? packet.message ?? packet.status ?? (position ? "" : packet.data ?? "")).trim().slice(0, 120);
        const details = [name, comment].filter(Boolean).map((part) => escapeMarkdown(String(part))).join(" · ");
        return `\`${utc(packet.timestamp)}\` **${escapeMarkdown(who)}**${distance}${details ? ` · ${details}` : ""}`.slice(0, 300);
    }

    /**
     * The latest decodes, within a size.
     * @param {number} maxLength
     * @returns {string}
     */
    recent(maxLength) {
        if (this.decoder.kind === "text") {
            const tail = this.text.slice(-Math.min(1800, maxLength - 10)).replace(/`/g, "'").trim();
            return tail ? `\`\`\`\n${tail}\n\`\`\`` : "";
        }
        const picked = [];
        let length = 0;
        for (let i = this.lines.length - 1; i >= 0 && picked.length < 15; i--) {
            if (length + this.lines[i].length + 1 > maxLength) break;
            picked.unshift(this.lines[i]);
            length += this.lines[i].length + 1;
        }
        return picked.join("\n");
    }

    /** @returns {string} "23 stations · 14 countries · farthest: ..." */
    summary() {
        if (this.decoder.kind === "text") return this.count ? `${this.count.toLocaleString("en-US")} characters` : "";
        if (this.decoder.kind === "image" || !this.count) return "";
        const parts = [`${this.count} decode${this.count === 1 ? "" : "s"}`];
        if (this.stations.size) parts.push(`${this.stations.size} station${this.stations.size === 1 ? "" : "s"}`);
        if (this.countries.size) parts.push(`${this.countries.size} countr${this.countries.size === 1 ? "y" : "ies"}`);
        if (this.farthest) parts.push(`farthest: ${escapeMarkdown(this.farthest.who)} ${flag(this.farthest.country)} ${Math.round(this.farthest.km).toLocaleString("en-US")} km from the receiver`);
        return parts.join(" · ");
    }
}

module.exports = { DECODERS, tuning, DecodeLog, flag, utc };
