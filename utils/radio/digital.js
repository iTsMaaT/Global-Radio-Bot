/**
 * What OpenWebRX says about digital signals (metadata messages), as text for the "now playing" message.
 * Digital voice (DMR, YSF, D-Star, NXDN, M17) uses a "protocol" field, digital broadcast (DAB, HD Radio, DRM) a "mode" field.
 */

/**
 * Who is talking, from a digital voice metadata message, or null when nobody is (or it's not digital voice).
 * @param {Record<string, any>} meta
 * @returns {string | null}
 */
function talker(meta) {
    const protocol = String(meta.protocol ?? "").toUpperCase();
    const voice = meta.sync === "voice";
    switch (protocol) {
        case "DMR": {
            if (!voice) return null;
            const who = meta.additional?.callsign ?? meta.talkeralias ?? meta.source;
            const name = meta.additional?.fname ? ` (${meta.additional.fname})` : "";
            const target = meta.target ? ` → ${meta.type === "direct" ? "" : "TG "}${meta.target}` : "";
            return who ? `${who}${name}${target}${meta.slot !== undefined ? ` · slot ${Number(meta.slot) + 1}` : ""}` : null;
        }
        case "YSF":
            if (!meta.mode || String(meta.mode).includes("data") || !meta.source) return null;
            return `${meta.source}${meta.up || meta.down ? ` (${[meta.up, meta.down].filter(Boolean).join(" → ")})` : ""}`;
        case "DSTAR":
            if (!voice || !meta.ourcall) return null;
            return `${meta.ourcall}${meta.yourcall ? ` → ${meta.yourcall}` : ""}${meta.message ? ` · "${meta.message}"` : ""}`;
        case "NXDN": {
            if (!voice) return null;
            const who = meta.additional?.callsign ?? meta.source;
            return who ? `${who}${meta.destination ? ` → ${meta.destination}` : ""}` : null;
        }
        case "M17":
            if (!voice || !meta.source) return null;
            return `${meta.source}${meta.destination ? ` → ${meta.destination}` : ""}`;
        default:
            return null;
    }
}

/**
 * DAB / HD Radio programmes, from the merged metadata.
 * @param {Record<string, any>} meta
 * @returns {{ id: number, name: string }[]}
 */
function programmes(meta) {
    if (meta.mode === "DAB" && meta.programmes && typeof meta.programmes === "object")
        return Object.entries(meta.programmes).map(([id, name]) => ({ id: Number(id), name: String(name).trim() })).filter((entry) => Number.isFinite(entry.id));
    if (meta.mode === "HDR" && Array.isArray(meta.audio_services))
        return meta.audio_services.map((service) => ({ id: Number(service.id), name: `HD${Number(service.id) + 1} · ${String(service.name ?? "").trim()}` }));
    return [];
}

/**
 * Lines for the "now playing" message about a digital broadcast (DAB, HD Radio, DRM), or null.
 * @param {Record<string, any>} meta
 * @param {number | null} serviceId Selected programme
 * @returns {string | null}
 */
function broadcastInfo(meta, serviceId) {
    const lines = [];
    if (meta.mode === "DAB") {
        if (meta.ensemble_label) lines.push(`Ensemble: **${String(meta.ensemble_label).trim()}**`);
        const current = programmes(meta).find((entry) => entry.id === serviceId);
        if (current) lines.push(`Programme: **${current.name}**`);
        else if (programmes(meta).length) lines.push(`${programmes(meta).length} programmes: pick one below`);
    } else if (meta.mode === "HDR") {
        if (meta.station) lines.push(`Station: **${meta.station}**`);
        const song = [meta.title, meta.artist].filter(Boolean).join(" — ");
        if (song) lines.push(`Now: ${song}`);
        const message = meta.alert ?? meta.message ?? meta.slogan;
        if (message) lines.push(String(message));
    } else if (meta.mode === "DRM" || meta.status?.msc !== undefined) {
        if (meta.signal?.snr_db !== undefined) lines.push(`SNR ${meta.signal.snr_db} dB`);
        if (meta.services) lines.push(meta.services.audio > 0 ? "Audio service found" : "No audio service decoded yet");
    }
    return lines.length ? lines.join("\n") : null;
}

module.exports = { talker, programmes, broadcastInfo };
