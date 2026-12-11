// Command line tool to try the radio side without Discord (successor of tinker.js).
//
//   npm run build first (the scripts run the built copy in dist/)
//
//   npm run receivers -- 101.1 --location "Toronto"
//   npm run record -- 4625 30 --mode usb
//   npm run record -- 198 20 --location "London" --out bbc.wav
//   npm run record -- 101.1 20 --location "Toronto" --receiver http://99.237.71.151/
//
// Options: --mode am|sam|usb|lsb|cw|nfm|wfm|fm  --location "<place | lat,lon | grid>"  --receiver <url>  --out <file.wav>
import path from "node:path";
import fs from "node:fs";
import { parseFrequency, resolveMode, formatFrequency, bandFor } from "./bands";
import * as directory from "./directory";
import { resolvePlace, shortLabel } from "./geo";
import { Tuner } from "./tuner";

// The project root (from src/utils/radio or dist/utils/radio): config and data paths are relative to it
process.chdir(path.resolve(import.meta.dirname, "../../.."));

const argv = process.argv.slice(2);
const options: Record<string, string | undefined> = {};
const positional: string[] = [];
for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) options[argv[i].slice(2)] = argv[++i];
    else positional.push(argv[i]);
}
const [command, frequencyArg, secondsArg = "30"] = positional;

/**
 * @param file
 * @param pcm
 * @param rate
 */
function writeWav(file: string, pcm: Buffer, rate: number) {
    const header = Buffer.alloc(44);
    header.write("RIFF", 0);
    header.writeUInt32LE(36 + pcm.length, 4);
    header.write("WAVE", 8);
    header.write("fmt ", 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(rate, 24);
    header.writeUInt32LE(rate * 2, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write("data", 36);
    header.writeUInt32LE(pcm.length, 40);
    fs.writeFileSync(file, Buffer.concat([header, pcm]));
}

(async () => {
    const frequency = parseFrequency(frequencyArg ?? "");
    if (!["receivers", "record"].includes(command) || !frequency) {
        console.log("Usage: npm run <receivers|record> -- <frequency> [seconds] [--mode m] [--location place] [--receiver url] [--out file]");
        process.exit(1);
    }
    const mode = resolveMode(options.mode, frequency);
    const place = options.location ? await resolvePlace(options.location) : null;
    if (options.location && !place) throw new Error(`Couldn't find "${options.location}"`);
    console.log(`${formatFrequency(frequency)} ${mode.toUpperCase()} (${bandFor(frequency).name})${place ? ` near ${shortLabel(place.label)}` : ""}`);

    await directory.refresh();
    let candidates = directory.findReceivers({ frequency, mode, location: place });
    if (options.receiver) {
        const known = directory.receiverByUrl(options.receiver);
        candidates = [{ ...(known ?? { id: options.receiver, type: (options.type ?? "kiwisdr") as directory.Receiver["type"], name: options.receiver, url: options.receiver, lat: null, lon: null, bands: [] }), distance: null }];
    }

    if (command === "receivers") {
        console.log(`${candidates.length} receivers:`);
        for (const receiver of candidates.slice(0, 20))
            console.log(`  ${receiver.distance !== null ? `${Math.round(receiver.distance)} km`.padStart(8) : "".padStart(8)}  ${receiver.type.padEnd(9)} ${receiver.name.slice(0, 60)}  ${receiver.url}`);
        process.exit(0);
    }

    const seconds = Number(secondsArg);
    const chunks: Buffer[] = [];
    let rate = 0;
    let started = 0;
    const tuner = new Tuner({ frequency, mode, candidates });
    tuner.on("receiver", (receiver) => console.log(`Listening to ${receiver.name}${receiver.distance !== null ? ` (${Math.round(receiver.distance)} km)` : ""}${tuner.profile ? ` [profile ${tuner.profile}]` : ""}`));
    tuner.on("failover", (receiver, error) => console.log(`  ${receiver.name}: ${error.message}`));
    tuner.on("signal", (level) => process.stdout.isTTY && process.stdout.write(`\r  signal ${level.toFixed(1)} dB   `));
    tuner.on("audio", (pcm, sampleRate) => {
        if (rate && sampleRate !== rate) chunks.length = 0;
        rate = sampleRate;
        chunks.push(pcm);
        if (!started) {
            started = Date.now();
            setTimeout(() => tuner.stop(), seconds * 1000);
        }
    });
    tuner.on("end", (error) => {
        if (error) console.log(`\nFailed: ${error.message}`);
        const pcm = Buffer.concat(chunks);
        if (pcm.length) {
            const file = options.out ?? `radio_${formatFrequency(frequency).replace(/\s/g, "")}_${Date.now()}.wav`;
            writeWav(file, pcm, Math.round(rate));
            console.log(`\nSaved ${(pcm.length / 2 / rate).toFixed(1)}s at ${rate} Hz to ${file}`);
        }
        process.exit(pcm.length ? 0 : 1);
    });
    process.on("SIGINT", () => tuner.stop());
    tuner.start();
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
