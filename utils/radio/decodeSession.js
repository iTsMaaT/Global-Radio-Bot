const { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder } = require("discord.js");
const embedGenerator = require("@utils/helpers/embedGenerator");
const logger = require("@utils/log");
const { Tuner } = require("./tuner");
const { DecodeLog } = require("./decoders");
const { encodePng } = require("./png");
const { formatFrequency } = require("./bands");

// The message is edited at most this often
const EDIT_INTERVAL_MS = 5000;
// Pictures with fewer lines than this aren't worth posting when the session ends
const MIN_PICTURE_LINES = 40;
const MAX_PICTURE_WIDTH = 4000;
const MAX_PICTURE_HEIGHT = 4000;

/**
 * Undoes the run-length encoding of fax lines: n < 128 -> n + 1 literal bytes, n >= 128 -> next byte n - 126 times.
 * @param {Buffer} data
 * @returns {Buffer}
 */
function unRle(data) {
    const parts = [];
    for (let i = 0; i < data.length;) {
        const count = data[i];
        if (count < 128) {
            parts.push(data.subarray(i + 1, i + count + 2));
            i += count + 2;
        } else {
            parts.push(Buffer.alloc(count - 128 + 2, data[i + 1]));
            i += 2;
        }
    }
    return Buffer.concat(parts);
}

/**
 * Rebuilds SSTV and fax pictures from the lines the receiver sends.
 */
class Picture {
    /**
     * @param {{ width: number, height: number, mode?: string, timestamp?: string }} header
     */
    constructor(header) {
        this.width = Math.min(MAX_PICTURE_WIDTH, header.width);
        this.height = Math.min(MAX_PICTURE_HEIGHT, header.height);
        this.label = [header.sstvMode ?? header.faxMode, `${header.width}×${header.height}`].filter(Boolean).join(" · ");
        this.rgb = new Uint8Array(this.width * this.height * 3);
        this.lines = 0;
        this.done = false;
    }

    /**
     * @param {{ line: number, pixels: string, depth?: number, rle?: boolean }} message
     * @returns {boolean} Whether the picture is complete
     */
    addLine(message) {
        const y = message.line;
        if (y < 0 || y >= this.height) return y >= this.height;
        let pixels = Buffer.from(message.pixels, "base64");
        if (message.rle) pixels = unRle(pixels);
        const gray = message.depth === 8;
        for (let x = 0; x < this.width; x++) {
            const i = (y * this.width + x) * 3;
            if (gray) {
                this.rgb[i] = this.rgb[i + 1] = this.rgb[i + 2] = pixels[x] ?? 0;
            } else {
                // BMP order: blue, green, red
                this.rgb[i] = pixels[x * 3 + 2] ?? 0;
                this.rgb[i + 1] = pixels[x * 3 + 1] ?? 0;
                this.rgb[i + 2] = pixels[x * 3] ?? 0;
            }
        }
        this.lines = Math.max(this.lines, y + 1);
        return this.lines >= this.height;
    }

    /** @returns {Buffer} PNG of the lines received so far */
    toPng() {
        const height = Math.max(1, this.lines);
        return encodePng(this.width, height, this.rgb.subarray(0, this.width * height * 3));
    }
}

/**
 * A /decode run: one receiver connection with a decoder, a message showing what it decodes, for a limited time.
 * One per server.
 */
class DecodeSession {
    /** @type {Map<string, DecodeSession>} */
    static sessions = new Map();

    /**
     * @param {string} guildId
     * @returns {DecodeSession | undefined}
     */
    static get(guildId) {
        return DecodeSession.sessions.get(guildId);
    }

    /** @returns {number} Running sessions, all servers */
    static count() {
        return DecodeSession.sessions.size;
    }

    /**
     * @param {object} options
     * @param {string} options.guildId
     * @param {import("./decoders").Decoder} options.decoder
     * @param {number} options.frequency Frequency asked for (Hz)
     * @param {number} options.dial Frequency the receiver is tuned to (Hz)
     * @param {import("./bands").Mode} options.mode
     * @param {import("./directory").Candidate[]} options.candidates
     * @param {number} options.minutes
     * @param {string} options.userId
     * @param {import("discord.js").SendableChannels | null} options.textChannel
     */
    constructor({ guildId, decoder, frequency, dial, mode, candidates, minutes, userId, textChannel }) {
        this.guildId = guildId;
        this.decoder = decoder;
        this.frequency = frequency;
        this.userId = userId;
        this.textChannel = textChannel;
        this.log = new DecodeLog(decoder);
        this.startedAt = Date.now();
        this.endsAt = Date.now() + minutes * 60000;
        this.tuner = new Tuner({ frequency: dial, mode, candidates, secondary: { mod: decoder.mod, offset: decoder.offset } });
        /** @type {import("discord.js").Message | null} */
        this.message = null;
        /** @type {Picture | null} */
        this.picture = null;
        this.pictures = 0;
        this.dirty = false;
        this.ended = false;
        /** @type {string | null} */
        this.endReason = null;
        /** @type {string[]} */
        this.notices = [];
        this.editTimer = null;
        this.endTimer = null;
    }

    /**
     * Connects. Resolves once a receiver decodes, rejects if none can.
     * @returns {Promise<void>}
     */
    start() {
        DecodeSession.sessions.set(this.guildId, this);
        const tuner = this.tuner;
        tuner.on("decoded", (value) => this.onDecoded(value));
        tuner.on("receiver", (receiver) => {
            this.log.origin = receiver.lat !== null && receiver.lon !== null ? { lat: receiver.lat, lon: receiver.lon } : null;
            this.touch();
        });
        tuner.on("failover", (receiver, error) => this.notice(`⚠️ Lost **${receiver.name}** (${error.message}), looking for another receiver...`));
        return new Promise((resolve, reject) => {
            let settled = false;
            tuner.once("receiver", () => {
                settled = true;
                this.endTimer = setTimeout(() => this.stop("time is up"), Math.max(0, this.endsAt - Date.now()));
                this.editTimer = setInterval(() => this.flush(), EDIT_INTERVAL_MS);
                resolve();
            });
            tuner.on("end", (error) => {
                if (!error) return;
                if (!settled) {
                    settled = true;
                    this.ended = true;
                    DecodeSession.sessions.delete(this.guildId);
                    return reject(error);
                }
                this.stop(error.message);
            });
            tuner.start();
        });
    }

    /** @param {any} value */
    onDecoded(value) {
        if (this.decoder.kind === "image") return this.onPictureData(value);
        if (this.log.push(value)) this.touch();
    }

    /** @param {any} value SSTV / fax message */
    onPictureData(value) {
        if (!value || typeof value !== "object" || value.message !== undefined) return;
        if (!(value.width > 0 && value.height > 0)) return;
        if (value.line === undefined) {
            // A new picture starts
            this.finishPicture();
            this.picture = new Picture(value);
            this.notice(`${this.decoder.emoji} Receiving a picture (${this.picture.label})...`);
            return;
        }
        if (!this.picture) return;
        if (value.ended) {
            // The fax ended early: that's its real height
            this.picture.lines = Math.min(this.picture.lines, value.line) || this.picture.lines;
            this.picture.height = this.picture.lines;
            return this.finishPicture();
        }
        if (value.pixels && this.picture.addLine(value)) this.finishPicture();
        this.touch();
    }

    /** Posts the current picture, if it has enough lines. */
    finishPicture() {
        const picture = this.picture;
        this.picture = null;
        if (!picture || picture.done || picture.lines < MIN_PICTURE_LINES) return;
        picture.done = true;
        this.pictures++;
        const name = `${this.decoder.id}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.png`;
        const receiver = this.tuner.receiver;
        this.textChannel?.send({
            content: `${this.decoder.emoji} **${this.decoder.name}** on ${formatFrequency(this.frequency)} (${picture.label}${picture.lines < picture.height ? `, ${picture.lines} of ${picture.height} lines` : ""})${receiver ? ` via **${receiver.name}**` : ""}`,
            files: [new AttachmentBuilder(picture.toPng(), { name })],
        }).catch((error) => logger.warning(`Couldn't post a ${this.decoder.name} picture: ${error.message}`));
        this.touch();
    }

    /** @param {string} text */
    notice(text) {
        this.notices.push(text);
        if (this.notices.length > 3) this.notices.shift();
        this.touch();
    }

    touch() {
        this.dirty = true;
    }

    /**
     * @param {import("discord.js").Message} message
     */
    attach(message) {
        this.message = message;
    }

    /** Edits the message if something changed. */
    flush() {
        if (!this.dirty || !this.message) return;
        this.dirty = false;
        this.message.edit(this.render()).catch((error) => {
            // Deleted message: nobody is watching anymore
            if (error.code === 10008) this.stop("the message was deleted");
        });
    }

    /** @returns {import("discord.js").BaseMessageOptions} */
    render() {
        const { decoder } = this;
        const receiver = this.tuner.receiver;
        const header = [
            decoder.description,
            receiver ? `📡 [${receiver.name}](${receiver.url})${receiver.location ? ` · ${receiver.location}` : ""}${receiver.distance !== null ? ` · ${Math.round(receiver.distance)} km away` : ""}` : "📡 Looking for a receiver...",
            this.ended ? `⏹️ Finished (${this.endReason ?? "stopped"}).` : `⏱️ Until <t:${Math.floor(this.endsAt / 1000)}:t> (<t:${Math.floor(this.endsAt / 1000)}:R>)`,
        ];
        const summary = this.log.summary();
        if (summary) header.push(`📊 ${summary}`);
        if (decoder.kind === "image") {
            const progress = this.picture ? `Receiving: ${this.picture.lines} of ${this.picture.height} lines (${this.picture.label})` : "Waiting for a picture to start...";
            header.push(`🖼️ ${this.pictures} picture${this.pictures === 1 ? "" : "s"} posted · ${this.ended ? "done" : progress}`);
        }
        header.push(...this.notices);
        const head = header.join("\n");
        const body = this.log.recent(4000 - head.length - 10) || (this.ended || decoder.kind === "image" ? "" : "*Nothing decoded yet: signals come and go, give it a minute.*");
        const embed = embedGenerator[this.ended ? "info" : "success"]({
            title: `${decoder.emoji} ${decoder.name} · ${formatFrequency(this.frequency)}`,
            description: `${head}${body ? `\n\n${body}` : ""}`.slice(0, 4096),
        });
        const components = this.ended ? [] : [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId("radio:decodestop").setEmoji("⏹️").setLabel("Stop decoding").setStyle(ButtonStyle.Danger),
        )];
        return { content: "", embeds: [embed], components };
    }

    /**
     * Disconnects and shows the final state.
     * @param {string} reason
     */
    stop(reason) {
        if (this.ended) return;
        this.ended = true;
        this.endReason = reason;
        clearInterval(this.editTimer);
        clearTimeout(this.endTimer);
        if (DecodeSession.sessions.get(this.guildId) === this) DecodeSession.sessions.delete(this.guildId);
        this.tuner.removeAllListeners();
        this.tuner.stop();
        // A picture cut short is still posted if it's big enough
        this.finishPicture();
        this.dirty = true;
        this.flush();
    }
}

module.exports = { DecodeSession, Picture, unRle };
