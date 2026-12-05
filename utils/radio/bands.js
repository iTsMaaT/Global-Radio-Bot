/**
 * Frequencies, bands and modulation modes.
 * Every frequency in here is in Hz.
 */

/**
 * @typedef {"am" | "sam" | "usb" | "lsb" | "cw" | "nfm" | "wfm" | "dmr" | "dstar" | "ysf" | "nxdn" | "m17" | "freedv" | "drm" | "dab" | "hdr"} Mode
 *
 * @typedef {object} Band
 * @property {string} id
 * @property {string} name
 * @property {number} low
 * @property {number} high
 * @property {Mode} mode Usual modulation there
 * @property {"lf" | "mf" | "hf" | "fm" | "vhf"} kind Decides how far away a receiver can be (see receiver selection)
 */

/**
 * Modes users can pick, with their usual passband (Hz, relative to the tuned frequency).
 * Digital modes are decoded by the receiver itself: only OpenWebRX receivers with the right decoder installed play them.
 * @type {Record<Mode, { name: string, passband: [number, number], digital?: boolean }>}
 */
const MODES = {
    am: { name: "AM", passband: [-4900, 4900] },
    sam: { name: "Synchronous AM", passband: [-4900, 4900] },
    usb: { name: "USB", passband: [300, 2800] },
    lsb: { name: "LSB", passband: [-2800, -300] },
    cw: { name: "CW", passband: [300, 1000] },
    nfm: { name: "Narrow FM", passband: [-6000, 6000] },
    wfm: { name: "Wide FM (broadcast)", passband: [-75000, 75000] },
    dmr: { name: "DMR", passband: [-6250, 6250], digital: true },
    dstar: { name: "D-Star", passband: [-3250, 3250], digital: true },
    ysf: { name: "Yaesu Fusion (YSF)", passband: [-6250, 6250], digital: true },
    nxdn: { name: "NXDN", passband: [-3250, 3250], digital: true },
    m17: { name: "M17", passband: [-6250, 6250], digital: true },
    freedv: { name: "FreeDV", passband: [300, 3000], digital: true },
    drm: { name: "DRM (digital shortwave)", passband: [-5000, 5000], digital: true },
    dab: { name: "DAB+", passband: [-768000, 768000], digital: true },
    hdr: { name: "HD Radio", passband: [-200000, 200000], digital: true },
};

/** Digital voice modes: nothing comes out between transmissions */
const PUSH_TO_TALK = new Set(["dmr", "dstar", "ysf", "nxdn", "m17", "freedv"]);

/**
 * @param {string} mode
 * @returns {boolean} Whether the receiver has to decode it (OpenWebRX only)
 */
function isDigital(mode) {
    return MODES[mode]?.digital === true;
}

const kHz = 1e3;
const MHz = 1e6;

// First match wins, so the specific ranges come before the broad ones
/** @type {Band[]} */
const BANDS = [
    { id: "vlf", name: "VLF", low: 3 * kHz, high: 30 * kHz, mode: "usb", kind: "lf" },
    { id: "lw", name: "Longwave broadcast", low: 148.5 * kHz, high: 283.5 * kHz, mode: "am", kind: "lf" },
    { id: "lf", name: "LF", low: 30 * kHz, high: 300 * kHz, mode: "usb", kind: "lf" },
    { id: "mw", name: "Mediumwave (AM) broadcast", low: 520 * kHz, high: 1710 * kHz, mode: "am", kind: "mf" },
    { id: "mf", name: "MF", low: 300 * kHz, high: 1800 * kHz, mode: "usb", kind: "mf" },
    { id: "160m", name: "160 m amateur", low: 1800 * kHz, high: 2000 * kHz, mode: "lsb", kind: "hf" },
    { id: "120m", name: "120 m tropical broadcast", low: 2300 * kHz, high: 2495 * kHz, mode: "am", kind: "hf" },
    { id: "90m", name: "90 m tropical broadcast", low: 3200 * kHz, high: 3400 * kHz, mode: "am", kind: "hf" },
    { id: "80m", name: "80 m amateur", low: 3500 * kHz, high: 3900 * kHz, mode: "lsb", kind: "hf" },
    { id: "75m", name: "75 m broadcast / amateur", low: 3900 * kHz, high: 4000 * kHz, mode: "am", kind: "hf" },
    { id: "60m-bc", name: "60 m tropical broadcast", low: 4750 * kHz, high: 5060 * kHz, mode: "am", kind: "hf" },
    { id: "60m", name: "60 m amateur", low: 5250 * kHz, high: 5450 * kHz, mode: "usb", kind: "hf" },
    { id: "49m", name: "49 m shortwave broadcast", low: 5900 * kHz, high: 6200 * kHz, mode: "am", kind: "hf" },
    { id: "40m", name: "40 m amateur", low: 7000 * kHz, high: 7200 * kHz, mode: "lsb", kind: "hf" },
    { id: "41m", name: "41 m shortwave broadcast", low: 7200 * kHz, high: 7450 * kHz, mode: "am", kind: "hf" },
    { id: "31m", name: "31 m shortwave broadcast", low: 9400 * kHz, high: 9900 * kHz, mode: "am", kind: "hf" },
    { id: "30m", name: "30 m amateur", low: 10100 * kHz, high: 10150 * kHz, mode: "usb", kind: "hf" },
    { id: "25m", name: "25 m shortwave broadcast", low: 11600 * kHz, high: 12100 * kHz, mode: "am", kind: "hf" },
    { id: "22m", name: "22 m shortwave broadcast", low: 13570 * kHz, high: 13870 * kHz, mode: "am", kind: "hf" },
    { id: "20m", name: "20 m amateur", low: 14000 * kHz, high: 14350 * kHz, mode: "usb", kind: "hf" },
    { id: "19m", name: "19 m shortwave broadcast", low: 15100 * kHz, high: 15800 * kHz, mode: "am", kind: "hf" },
    { id: "16m", name: "16 m shortwave broadcast", low: 17480 * kHz, high: 17900 * kHz, mode: "am", kind: "hf" },
    { id: "17m", name: "17 m amateur", low: 18068 * kHz, high: 18168 * kHz, mode: "usb", kind: "hf" },
    { id: "15m-bc", name: "15 m shortwave broadcast", low: 18900 * kHz, high: 19020 * kHz, mode: "am", kind: "hf" },
    { id: "15m", name: "15 m amateur", low: 21000 * kHz, high: 21450 * kHz, mode: "usb", kind: "hf" },
    { id: "13m", name: "13 m shortwave broadcast", low: 21450 * kHz, high: 21850 * kHz, mode: "am", kind: "hf" },
    { id: "12m", name: "12 m amateur", low: 24890 * kHz, high: 24990 * kHz, mode: "usb", kind: "hf" },
    { id: "11m-bc", name: "11 m shortwave broadcast", low: 25670 * kHz, high: 26100 * kHz, mode: "am", kind: "hf" },
    { id: "cb", name: "CB radio", low: 26965 * kHz, high: 27405 * kHz, mode: "am", kind: "hf" },
    { id: "10m-fm", name: "10 m amateur (FM)", low: 29500 * kHz, high: 29700 * kHz, mode: "nfm", kind: "hf" },
    { id: "10m", name: "10 m amateur", low: 28000 * kHz, high: 29500 * kHz, mode: "usb", kind: "hf" },
    { id: "hf", name: "Shortwave", low: 1800 * kHz, high: 30 * MHz, mode: "am", kind: "hf" },
    { id: "6m", name: "6 m amateur", low: 50 * MHz, high: 54 * MHz, mode: "usb", kind: "vhf" },
    { id: "fm-oirt", name: "OIRT FM broadcast", low: 65.8 * MHz, high: 74 * MHz, mode: "wfm", kind: "fm" },
    { id: "fm-jp", name: "Japanese FM broadcast", low: 76 * MHz, high: 87.5 * MHz, mode: "wfm", kind: "fm" },
    { id: "fm", name: "FM broadcast", low: 87.5 * MHz, high: 108 * MHz, mode: "wfm", kind: "fm" },
    { id: "air", name: "Airband", low: 108 * MHz, high: 137 * MHz, mode: "am", kind: "vhf" },
    { id: "2m", name: "2 m amateur", low: 144 * MHz, high: 148 * MHz, mode: "nfm", kind: "vhf" },
    { id: "wx", name: "NOAA weather radio", low: 162.4 * MHz, high: 162.56 * MHz, mode: "nfm", kind: "vhf" },
    { id: "marine", name: "Marine VHF", low: 156 * MHz, high: 162.4 * MHz, mode: "nfm", kind: "vhf" },
    { id: "milair", name: "Military airband", low: 225 * MHz, high: 400 * MHz, mode: "am", kind: "vhf" },
    { id: "pmr", name: "PMR446", low: 446 * MHz, high: 446.2 * MHz, mode: "nfm", kind: "vhf" },
    { id: "70cm", name: "70 cm amateur", low: 420 * MHz, high: 450 * MHz, mode: "nfm", kind: "vhf" },
    { id: "frs", name: "FRS / GMRS", low: 462.5 * MHz, high: 467.75 * MHz, mode: "nfm", kind: "vhf" },
    { id: "vhf", name: "VHF", low: 30 * MHz, high: 300 * MHz, mode: "nfm", kind: "vhf" },
    { id: "uhf", name: "UHF", low: 300 * MHz, high: 3000 * MHz, mode: "nfm", kind: "vhf" },
];

// Time signal stations (AM): WWV / WWVH / CHU / BPM...
const AM_EXACT = new Set([2500, 3330, 5000, 7850, 10000, 14670, 15000, 20000, 25000].map((f) => f * kHz));

/** @type {Record<string, number>} */
const UNITS = { hz: 1, k: kHz, khz: kHz, m: MHz, mhz: MHz, g: 1e9, ghz: 1e9 };

/**
 * Parses what users type: "101.1", "101,1 MHz", "198", "6070 kHz", "4.625m", "162.55".
 * Without a unit: under 30 -> MHz, a decimal number under 3000 -> MHz ("101.1", "145.5"),
 * a whole number in 76-108 -> MHz (FM "98"), any other whole number -> kHz ("198", "1000", "6070").
 * @param {string | number} input
 * @returns {number | null} Hz
 */
function parseFrequency(input) {
    const text = String(input).trim().toLowerCase().replace(/\s+/g, "").replace(",", ".");
    const match = /^(\d+(?:\.\d+)?|\.\d+)(hz|khz|k|mhz|m|ghz|g)?$/.exec(text);
    if (!match) return null;
    const value = Number(match[1]);
    if (!Number.isFinite(value) || value <= 0) return null;

    let hz;
    if (match[2]) hz = value * UNITS[match[2]];
    else if (value < 30) hz = value * MHz;
    else if (match[1].includes(".") && value < 3000) hz = value * MHz;
    else if (value >= 76 && value <= 108) hz = value * MHz;
    else hz = value * kHz;

    if (hz < 1 * kHz || hz > 6e9) return null;
    return Math.round(hz);
}

/**
 * @param {number} hz
 * @returns {Band}
 */
function bandFor(hz) {
    return BANDS.find((band) => hz >= band.low && hz < band.high)
        ?? { id: "other", name: hz < 30 * MHz ? "Radio" : "Microwave", low: hz, high: hz, mode: hz < 30 * MHz ? "am" : "nfm", kind: hz < 30 * MHz ? "hf" : "vhf" };
}

/**
 * The usual mode for a frequency.
 * @param {number} hz
 * @returns {Mode}
 */
function defaultMode(hz) {
    if (AM_EXACT.has(hz)) return "am";
    return bandFor(hz).mode;
}

/**
 * Mode name as users may type it -> Mode.
 * "fm" means wide FM on broadcast bands and narrow FM elsewhere.
 * @param {string | null | undefined} input
 * @param {number} hz
 * @returns {Mode}
 */
function resolveMode(input, hz) {
    const mode = input?.toLowerCase();
    if (!mode || mode === "auto") return defaultMode(hz);
    if (mode === "fm") return bandFor(hz).kind === "fm" ? "wfm" : "nfm";
    if (mode === "nbfm") return "nfm";
    if (mode in MODES) return /** @type {Mode} */ (mode);
    return defaultMode(hz);
}

/**
 * 6070000 -> "6070 kHz", 101100000 -> "101.1 MHz".
 * @param {number} hz
 * @returns {string}
 */
function formatFrequency(hz) {
    if (hz >= MHz && (hz >= 30 * MHz || hz % kHz !== 0)) return `${trim(hz / MHz, 4)} MHz`;
    if (hz >= kHz) return `${trim(hz / kHz, 2)} kHz`;
    return `${hz} Hz`;
}

/**
 * @param {number} value
 * @param {number} decimals
 * @returns {string}
 */
function trim(value, decimals) {
    return value.toFixed(decimals).replace(/\.?0+$/, "");
}

/**
 * Channel spacing used by the step and seek controls.
 * The Americas (ITU region 2) use 10 kHz on mediumwave and 200 kHz on FM, the rest of the world 9 kHz and 100 kHz.
 * @param {number} hz
 * @param {Mode} mode
 * @param {number | null} [lon] Listener (or receiver) longitude, to pick the region
 * @returns {{ step: number, offset: number }} Channels are offset + n * step
 */
function channelGrid(hz, mode, lon = null) {
    const americas = lon !== null && lon < -30;
    const band = bandFor(hz);
    if (band.id === "mw") return { step: americas ? 10 * kHz : 9 * kHz, offset: 0 };
    if (band.id === "lw") return { step: 9 * kHz, offset: 0 };
    if (mode === "wfm" || mode === "hdr") return americas ? { step: 200 * kHz, offset: 100 * kHz } : { step: 100 * kHz, offset: 0 };
    if (mode === "dab") return { step: 1712 * kHz, offset: 0 };
    if (["dmr", "ysf", "m17"].includes(mode)) return { step: 12.5 * kHz, offset: 0 };
    if (["dstar", "nxdn"].includes(mode)) return { step: 6.25 * kHz, offset: 0 };
    if (mode === "freedv") return { step: 1 * kHz, offset: 0 };
    if (band.id === "cb") return { step: 10 * kHz, offset: 5 * kHz };
    if (mode === "cw") return { step: 100, offset: 0 };
    if (mode === "usb" || mode === "lsb") return { step: 1 * kHz, offset: 0 };
    if (mode === "nfm") return { step: hz >= 400 * MHz ? 12.5 * kHz : band.id === "marine" || band.id === "wx" ? 25 * kHz : 12.5 * kHz, offset: 0 };
    if (band.kind === "vhf") return { step: 25 * kHz, offset: 0 };
    return { step: 5 * kHz, offset: 0 };
}

/**
 * The next channel up or down from a frequency (snapping to the grid when it's between channels).
 * @param {number} hz
 * @param {1 | -1} direction
 * @param {{ step: number, offset: number }} grid
 * @returns {number}
 */
function nextChannel(hz, direction, { step, offset }) {
    const index = (hz - offset) / step;
    const next = direction > 0 ? Math.floor(index + 1e-6) + 1 : Math.ceil(index - 1e-6) - 1;
    return Math.round(next * step + offset);
}

module.exports = { MODES, BANDS, PUSH_TO_TALK, isDigital, parseFrequency, bandFor, defaultMode, resolveMode, formatFrequency, channelGrid, nextChannel, kHz, MHz };
