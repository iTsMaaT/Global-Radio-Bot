const { MODES, bandFor, formatFrequency } = require("./bands");
const { Canvas } = require("./png");

/**
 * Waterfall pictures: a few seconds of the spectrum around the tuned frequency, from the receiver that is playing.
 *
 * @typedef {object} Spectrum
 * @property {Float32Array[]} rows dB values, oldest first
 * @property {number} low Frequency of the first bin (Hz)
 * @property {number} high Frequency after the last bin (Hz)
 */

const WIDTH = 800;
const WATERFALL_HEIGHT = 200;
const HEADER_HEIGHT = 22;
const CAPTURE_TIMEOUT_MS = 12000;

/**
 * Default picture width for a frequency.
 * @param {number} frequency
 * @param {import("./bands").Mode} mode
 * @returns {number} Hz
 */
function defaultSpan(frequency, mode) {
    if (mode === "wfm") return 1.2e6;
    if (mode === "dab") return 2.4e6;
    if (mode === "hdr") return 1.2e6;
    if (["dmr", "dstar", "ysf", "nxdn", "m17"].includes(mode)) return 250e3;
    if (mode === "nfm") return 250e3;
    if (["usb", "lsb", "cw"].includes(mode)) return 24e3;
    if (bandFor(frequency).kind === "mf") return 120e3;
    return 60e3;
}

/**
 * Captures the spectrum around what a session is tuned to.
 * @param {import("./session").RadioSession} session
 * @param {number} span Hz
 * @returns {Promise<Spectrum>}
 */
async function capture(session, span) {
    const tuner = session.tuner;
    const source = session.source;
    if (!tuner?.client || !tuner.receiver || source?.type !== "sdr") throw new Error("not listening through a receiver right now");
    if (tuner.receiver.type === "openwebrx") return tuner.client.captureWaterfall(40, CAPTURE_TIMEOUT_MS);
    return tuner.client.captureWaterfall(source.frequency, span, 90, CAPTURE_TIMEOUT_MS);
}

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

// Black -> blue -> cyan -> yellow -> red -> white
const STOPS = [[0, [0, 0, 24]], [0.25, [0, 0, 160]], [0.45, [0, 160, 220]], [0.65, [240, 220, 0]], [0.82, [255, 70, 0]], [1, [255, 255, 255]]];
/** @type {[number, number, number][]} */
const PALETTE = Array.from({ length: 256 }, (_, i) => {
    const t = i / 255;
    const upper = STOPS.findIndex(([position]) => position >= t);
    if (upper <= 0) return STOPS[0][1];
    const [p0, c0] = STOPS[upper - 1];
    const [p1, c1] = STOPS[upper];
    const k = (t - p0) / (p1 - p0);
    return [0, 1, 2].map((channel) => Math.round(c0[channel] + (c1[channel] - c0[channel]) * k));
});

/**
 * A round tick interval giving 4-8 ticks.
 * @param {number} span Hz
 * @returns {number} Hz
 */
function tickStep(span) {
    for (let exponent = 0; exponent < 10; exponent++) {
        for (const factor of [1, 2, 5]) {
            const step = factor * 10 ** exponent;
            if (span / step <= 8) return step;
        }
    }
    return span;
}

/**
 * @param {number} hz
 * @param {number} step Tick interval, decides the decimals
 * @returns {string}
 */
function tickLabel(hz, step) {
    if (hz < 30e6 && step >= 1e3) return String(Math.round(hz / 1e3));
    if (hz < 30e6) return (hz / 1e3).toFixed(1);
    const decimals = Math.max(0, Math.ceil(-Math.log10(step / 1e6)));
    return (hz / 1e6).toFixed(decimals);
}

/**
 * Draws a spectrum around a frequency.
 * @param {Spectrum} spectrum
 * @param {object} options
 * @param {number} options.frequency Tuned frequency (Hz), drawn as a line with its passband
 * @param {import("./bands").Mode} options.mode
 * @param {number} options.span Width of the picture (Hz)
 * @returns {{ png: Buffer, low: number, high: number, unit: string }}
 */
function render(spectrum, { frequency, mode, span }) {
    const dataSpan = spectrum.high - spectrum.low;
    const width = Math.min(span, dataSpan);
    const low = clamp(frequency - width / 2, spectrum.low, spectrum.high - width);
    const high = low + width;
    const rows = spectrum.rows.slice(-Math.max(WATERFALL_HEIGHT, 1));
    const rowHeight = Math.max(1, Math.floor(WATERFALL_HEIGHT / rows.length));
    const height = HEADER_HEIGHT + rows.length * rowHeight;
    const canvas = new Canvas(WIDTH, height);

    // Pixel columns -> bins (the strongest bin when several fall in one pixel)
    const columns = rows.map((row) => {
        const bins = row.length;
        const values = new Float32Array(WIDTH);
        for (let x = 0; x < WIDTH; x++) {
            const from = ((low + (x / WIDTH) * width - spectrum.low) / dataSpan) * bins;
            const to = ((low + ((x + 1) / WIDTH) * width - spectrum.low) / dataSpan) * bins;
            let max = -Infinity;
            for (let bin = Math.floor(from); bin <= Math.max(Math.floor(from), Math.ceil(to) - 1); bin++) max = Math.max(max, row[clamp(bin, 0, bins - 1)]);
            values[x] = max;
        }
        return values;
    });

    // Contrast: noise floor dark, strongest signals bright
    const sample = columns.flatMap((values) => Array.from(values).filter(Number.isFinite)).sort((a, b) => a - b);
    const floor = sample[Math.floor(sample.length * 0.2)] ?? -120;
    const top = Math.max(sample[Math.floor(sample.length * 0.997)] ?? floor + 30, floor + 25);

    // Newest line on top
    columns.reverse().forEach((values, index) => {
        const y = HEADER_HEIGHT + index * rowHeight;
        for (let x = 0; x < WIDTH; x++) {
            const color = PALETTE[Math.round(clamp((values[x] - floor) / (top - floor), 0, 1) * 255)];
            for (let dy = 0; dy < rowHeight; dy++) canvas.set(x, y + dy, color);
        }
    });

    const toX = (hz) => ((hz - low) / width) * WIDTH;
    // Passband and tuned frequency
    const [passLow, passHigh] = MODES[mode]?.passband ?? MODES.am.passband;
    const x1 = toX(frequency + passLow);
    const x2 = toX(frequency + passHigh);
    canvas.fill(Math.floor(x1), HEADER_HEIGHT, Math.max(1, Math.ceil(x2 - x1)), height - HEADER_HEIGHT, [255, 255, 255], 0.12);
    const center = Math.round(toX(frequency));
    for (let y = HEADER_HEIGHT; y < height; y++) if (y % 6 < 4) canvas.set(center, y, [255, 40, 40], 0.85);

    // Header: ticks and labels
    canvas.fill(0, 0, WIDTH, HEADER_HEIGHT, [24, 26, 32]);
    const step = tickStep(width);
    let lastLabelEnd = -Infinity;
    for (let tick = Math.ceil(low / step) * step; tick <= high; tick += step) {
        const x = Math.round(toX(tick));
        canvas.fill(x, HEADER_HEIGHT - 5, 1, 5, [200, 200, 200]);
        const label = tickLabel(tick, step);
        const labelWidth = Canvas.textWidth(label);
        const left = clamp(x - labelWidth / 2, 1, WIDTH - labelWidth - 1);
        if (left > lastLabelEnd + 6) {
            canvas.text(label, left, 3, [220, 220, 220]);
            lastLabelEnd = left + labelWidth;
        }
    }
    canvas.fill(center - 3, HEADER_HEIGHT - 3, 7, 3, [255, 40, 40]);

    return { png: canvas.toPng(), low, high, unit: high < 30e6 && step >= 100 ? "kHz" : "MHz" };
}

/**
 * Captures and draws the waterfall of a session.
 * @param {import("./session").RadioSession} session
 * @param {number | null} [span] Hz
 * @returns {Promise<{ png: Buffer, description: string }>}
 */
async function snapshot(session, span = null) {
    const source = /** @type {import("./session").SdrSource} */ (session.source);
    const width = span ?? defaultSpan(source.frequency, source.mode);
    const spectrum = await capture(session, width);
    const { png, low, high, unit } = render(spectrum, { frequency: source.frequency, mode: source.mode, span: width });
    return {
        png,
        description: `${formatFrequency(low)} → ${formatFrequency(high)} (labels in ${unit}), ${spectrum.rows.length} lines from **${session.tuner?.receiver?.name ?? "the receiver"}**. The red line is ${formatFrequency(source.frequency)}, the light band is what you hear.`,
    };
}

module.exports = { snapshot, render, capture, defaultSpan };
