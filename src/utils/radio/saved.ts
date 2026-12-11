import { formatFrequency, MODES } from "./bands";

/**
 * What a session plays, in a form that can be stored and played again later (favorites, history).
 */
export type SavedSdr = {
    kind: "sdr";
    /** Hz */
    frequency: number;
    mode: import("./bands").Mode;
    /** Preset name */
    label?: string;
    /** Receivers picked near this point (presets) */
    near?: { lat: number, lon: number } | null;
    /** Receiver it played on, tried first next time */
    receiverUrl?: string;
};
export type SavedStream = {
    kind: "stream";
    url: string;
    name: string;
    /** Radio Browser station */
    stationuuid?: string;
    /** FM frequency it stood in for */
    frequency?: number;
};
export type SavedSource = SavedSdr | SavedStream;

/**
 * @param session
 */
function fromSession(session: import("./session").RadioSession): SavedSource | null {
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
 * @param saved
 */
function title(saved: SavedSource): string {
    if (saved.kind === "sdr") return `📻 ${formatFrequency(saved.frequency)} ${MODES[saved.mode]?.name ?? saved.mode}${saved.label ? ` · ${saved.label}` : ""}`;
    return `🌐 ${saved.name}${saved.frequency ? ` (${formatFrequency(saved.frequency)})` : ""}`;
}

/**
 * Whether two saved sources play the same thing.
 * @param a
 * @param b
 */
function same(a: SavedSource, b: SavedSource): boolean {
    if (a.kind !== b.kind) return false;
    if (a.kind === "sdr" && b.kind === "sdr") return a.frequency === b.frequency && a.mode === b.mode;
    if (a.kind === "stream" && b.kind === "stream") return Boolean(a.stationuuid && a.stationuuid === b.stationuuid) || a.url === b.url;
    return false;
}

/**
 * @param json
 */
function parse(json: string): SavedSource | null {
    try {
        const saved = JSON.parse(json);
        return saved?.kind === "sdr" || saved?.kind === "stream" ? saved : null;
    } catch {
        return null;
    }
}

export { fromSession, title, same, parse };
