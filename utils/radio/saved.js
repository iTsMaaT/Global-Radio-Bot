const { formatFrequency, MODES } = require("./bands");

/**
 * What a session plays, in a form that can be stored and played again later (favorites, history).
 *
 * @typedef {object} SavedSdr
 * @property {"sdr"} kind
 * @property {number} frequency Hz
 * @property {import("./bands").Mode} mode
 * @property {string} [label] Preset name
 * @property {{ lat: number, lon: number } | null} [near] Receivers picked near this point (presets)
 * @property {string} [receiverUrl] Receiver it played on, tried first next time
 *
 * @typedef {object} SavedStream
 * @property {"stream"} kind
 * @property {string} url
 * @property {string} name
 * @property {string} [stationuuid] Radio Browser station
 * @property {number} [frequency] FM frequency it stood in for
 *
 * @typedef {SavedSdr | SavedStream} SavedSource
 */

/**
 * @param {import("./session").RadioSession} session
 * @returns {SavedSource | null}
 */
function fromSession(session) {
    const source = session.source;
    if (!source) return null;
    if (source.type === "sdr") {
        return {
            kind: "sdr",
            frequency: source.frequency,
            mode: source.mode,
            ...(source.label ? { label: source.label } : {}),
            ...(source.near ? { near: source.near } : {}),
            ...(session.tuner?.receiver ? { receiverUrl: session.tuner.receiver.url } : {}),
        };
    }
    return {
        kind: "stream",
        url: source.url,
        name: source.name,
        ...(source.station?.stationuuid ? { stationuuid: source.station.stationuuid } : {}),
        ...(source.frequency ? { frequency: source.frequency } : {}),
    };
}

/**
 * "📻 6070 kHz AM · CFRX" / "🌐 Jazz FM".
 * @param {SavedSource} saved
 * @returns {string}
 */
function title(saved) {
    if (saved.kind === "sdr") return `📻 ${formatFrequency(saved.frequency)} ${MODES[saved.mode]?.name ?? saved.mode}${saved.label ? ` · ${saved.label}` : ""}`;
    return `🌐 ${saved.name}${saved.frequency ? ` (${formatFrequency(saved.frequency)})` : ""}`;
}

/**
 * Whether two saved sources play the same thing.
 * @param {SavedSource} a
 * @param {SavedSource} b
 * @returns {boolean}
 */
function same(a, b) {
    if (a.kind !== b.kind) return false;
    if (a.kind === "sdr") return a.frequency === b.frequency && a.mode === b.mode;
    return (a.stationuuid && a.stationuuid === b.stationuuid) || a.url === b.url;
}

/**
 * @param {string} json
 * @returns {SavedSource | null}
 */
function parse(json) {
    try {
        const saved = JSON.parse(json);
        return saved?.kind === "sdr" || saved?.kind === "stream" ? saved : null;
    } catch {
        return null;
    }
}

module.exports = { fromSession, title, same, parse };
