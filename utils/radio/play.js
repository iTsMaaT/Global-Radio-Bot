const { ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits, MessageFlags, StringSelectMenuBuilder } = require("discord.js");
const embedGenerator = require("@utils/helpers/embedGenerator");
const logger = require("@utils/log");
const directory = require("./directory");
const radioBrowser = require("./radioBrowser");
const userStore = require("./userStore");
const history = require("./history");
const saved = require("./saved");
const schedule = require("./schedule");
const receiverStats = require("./receiverStats");
const digital = require("./digital");
const { RadioSession } = require("./session");
const { resolvePlace, reverse, shortLabel } = require("./geo");
const { bandFor, formatFrequency, nextChannel, MODES, MHz, PUSH_TO_TALK, isDigital } = require("./bands");

/**
 * Shared logic of the play commands: where the listener is, joining their voice channel, tuning, and the
 * "now playing" message.
 */

class UserError extends Error {}

/**
 * The listener's location: the command's "location" option, else the one saved with /location.
 * @param {import("discord.js").ChatInputCommandInteraction} interaction
 * @param {string} [option]
 * @returns {Promise<import("./geo").Place | null>}
 */
async function listenerPlace(interaction, option = "location") {
    const text = interaction.options.getString(option);
    if (!text) return userStore.getLocation(interaction.user.id);
    const place = await resolvePlace(text).catch((error) => {
        logger.warning(`Geocoding "${text}" failed: ${error.message}`);
        throw new UserError("The location service is unavailable right now, try coordinates like `45.50, -73.57`.");
    });
    if (!place) throw new UserError(`I couldn't find **${text}**. Try a city name, coordinates (\`45.50, -73.57\`) or a grid locator (\`FN35\`).`);
    return place;
}

/**
 * Country and state for a place that only has coordinates (needed to match stations by region).
 * @param {import("./geo").Place} place
 * @returns {Promise<import("./geo").Place>}
 */
async function withRegion(place) {
    if (place.countryCode) return place;
    const reversed = await reverse(place).catch(() => null);
    return reversed ? { ...place, ...reversed, label: place.label } : place;
}

/**
 * The member's voice channel, checked for what the bot needs. Throws a UserError otherwise.
 * @param {import("discord.js").ChatInputCommandInteraction | import("discord.js").MessageComponentInteraction} interaction
 * @returns {Promise<import("discord.js").VoiceBasedChannel>}
 */
async function memberVoiceChannel(interaction) {
    const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
    const channel = member?.voice.channel;
    if (!channel) throw new UserError("Join a voice channel first.");
    const permissions = channel.permissionsFor(interaction.guild.members.me);
    if (!permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak]))
        throw new UserError(`I need the **Connect** and **Speak** permissions in ${channel}.`);
    const session = RadioSession.get(interaction.guildId);
    if (session && session.channel.id !== channel.id && session.channel.members.some((other) => !other.user.bot))
        throw new UserError(`I'm already playing in ${session.channel} for other people. Join it, or ask them to use \`/stop\`.`);
    if (!session && channel.full && !permissions.has(PermissionFlagsBits.MoveMembers)) throw new UserError(`${channel} is full.`);
    return channel;
}

/**
 * Joins the member's channel and forwards the session's notices to the text channel.
 * @param {import("discord.js").ChatInputCommandInteraction | import("discord.js").MessageComponentInteraction} interaction
 * @param {import("discord.js").VoiceBasedChannel} channel
 * @returns {Promise<RadioSession>}
 */
async function joinSession(interaction, channel) {
    const session = await RadioSession.join(channel, interaction.channel?.isSendable() ? interaction.channel : null);
    if (!session.noticesHooked) {
        session.noticesHooked = true;
        session.on("notice", (text) => session.textChannel?.send({ embeds: [embedGenerator.info({ description: text })] }).catch(() => null));
    }
    return session;
}

/**
 * Receivers that can play a frequency for a listener, best first, and those close enough for local bands.
 * @param {object} options
 * @param {number} options.frequency
 * @param {import("./bands").Mode} options.mode
 * @param {import("./geo").Place | null} options.place
 * @param {{ lat: number, lon: number } | null} [options.near]
 * @param {string | null} [options.preferReceiverUrl] Put this receiver first if it can play it
 * @param {string[]} [options.requires] Decoders the receiver needs (OpenWebRX)
 * @returns {Promise<{ candidates: import("./directory").Candidate[], local: import("./directory").Candidate[], range: number | null }>}
 */
async function pickReceivers({ frequency, mode, place, near = null, preferReceiverUrl = null, requires = [] }) {
    const band = bandFor(frequency);
    const range = directory.localRange(frequency);
    await directory.refresh();
    if (range !== null && !place && !near)
        throw new UserError(`${band.name} is local radio: tell me where you are with the \`location\` option, or save it once with \`/location set\`.`);
    const candidates = directory.findReceivers({ frequency, mode, location: near ?? place, requires });
    let local = range !== null ? candidates.filter((receiver) => receiver.distance !== null && receiver.distance <= range) : candidates;
    if (preferReceiverUrl) {
        const preferred = local.find((receiver) => receiver.url === preferReceiverUrl);
        if (preferred) local = [preferred, ...local.filter((receiver) => receiver !== preferred)];
    }
    return { candidates, local, range };
}

/**
 * Tunes a frequency on the best receivers for the listener. FM falls back to the station's internet stream when no
 * receiver near the listener covers it.
 * @param {import("discord.js").ChatInputCommandInteraction} interaction Already deferred
 * @param {object} options
 * @param {number} options.frequency Hz
 * @param {import("./bands").Mode} options.mode
 * @param {import("./geo").Place | null} options.place Listener location
 * @param {{ lat: number, lon: number } | null} [options.near] Pick receivers near this point instead (presets)
 * @param {string | null} [options.receiverUrl] Only this receiver
 * @param {string | null} [options.preferReceiverUrl] Try this receiver first
 * @param {string} [options.label] Preset name
 * @returns {Promise<import("discord.js").InteractionEditReplyOptions>}
 */
async function tune(interaction, { frequency, mode, place, near = null, receiverUrl = null, preferReceiverUrl = null, label }) {
    const band = bandFor(frequency);
    const channel = await memberVoiceChannel(interaction);

    let candidates;
    let localCandidates;
    let range = directory.localRange(frequency);
    if (receiverUrl) {
        await directory.refresh();
        const receiver = directory.receiverByUrl(receiverUrl);
        if (!receiver) throw new UserError("I don't know that receiver. Pick one from the list, or use `/receivers` to see which ones cover a frequency.");
        if (!directory.covers(receiver, frequency, mode)) throw new UserError(`**${receiver.name}** doesn't cover ${formatFrequency(frequency)} ${MODES[mode].name}.`);
        candidates = localCandidates = [{ ...receiver, distance: null }];
    } else {
        ({ candidates, local: localCandidates, range } = await pickReceivers({ frequency, mode, place, near, preferReceiverUrl }));
    }

    // FM without a receiver nearby: the station's internet stream
    if (!localCandidates.length && band.kind === "fm" && place) {
        const nearest = candidates[0];
        const why = nearest?.distance != null
            ? `The closest receiver covering ${formatFrequency(frequency)} is ${Math.round(nearest.distance)} km away`
            : `No receiver covers ${formatFrequency(frequency)} near you`;
        return await streamFallback(interaction, channel, frequency, place, why);
    }
    if (!localCandidates.length) {
        if (range !== null && candidates.length)
            throw new UserError(`No receiver within ${range} km of ${shortLabel(place?.label ?? "you")} covers ${formatFrequency(frequency)} (closest: ${Math.round(candidates[0].distance)} km, **${candidates[0].name}**).`);
        if (isDigital(mode))
            throw new UserError(`No public receiver with a ${MODES[mode].name} decoder covers ${formatFrequency(frequency)}${range !== null ? " near you" : ""} right now. Digital modes only work on OpenWebRX receivers whose owner installed the decoder.`);
        throw new UserError(`No public receiver covers ${formatFrequency(frequency)} ${MODES[mode].name} right now.`);
    }

    const session = await joinSession(interaction, channel);
    try {
        await session.playSdr({ type: "sdr", frequency, mode, band, candidates: localCandidates, place, near, label, requestedBy: interaction.user.id });
    } catch (error) {
        if (band.kind === "fm" && place) return await streamFallback(interaction, channel, frequency, place, `No receiver near you could play it (${error.message})`);
        throw new UserError(`Couldn't tune ${formatFrequency(frequency)}: ${error.message}.`);
    }
    recordHistory(session, interaction);
    const hint = !place && !near && ["lf", "mf"].includes(band.kind)
        ? "Tip: AM and longwave are mostly local; set your location (`/location set`) to hear stations from your area."
        : null;
    return nowPlayingMessage(session, hint);
}

/**
 * Plays an FM station's internet stream, found from its frequency and the listener's location.
 * @param {import("discord.js").ChatInputCommandInteraction} interaction
 * @param {import("discord.js").VoiceBasedChannel} channel
 * @param {number} frequency
 * @param {import("./geo").Place} place
 * @param {string} why
 * @returns {Promise<import("discord.js").InteractionEditReplyOptions>}
 */
async function streamFallback(interaction, channel, frequency, place, why) {
    const region = await withRegion(place);
    const stations = await radioBrowser.findByFrequency(frequency, region).catch((error) => {
        logger.warning(`Radio Browser lookup failed: ${error.message}`);
        return [];
    });
    if (!stations.length)
        throw new UserError(`${why}, and I couldn't find the internet stream of a ${formatFrequency(frequency)} station near ${shortLabel(place.label)}. Try \`/stations nearby\` or \`/stream\` with the station's name.`);

    const errors = [];
    for (const station of stations.slice(0, 3)) {
        try {
            return await playStation(interaction, station, { channel, note: `${why}, so this is the station's internet stream.`, frequency });
        } catch (error) {
            errors.push(`${station.name}: ${error.message}`);
        }
    }
    throw new UserError(`${why}, and the internet streams I found didn't work (${errors.join("; ").slice(0, 500)}).`);
}

/**
 * Plays a Radio Browser station.
 * @param {import("discord.js").ChatInputCommandInteraction | import("discord.js").MessageComponentInteraction} interaction
 * @param {import("./radioBrowser").Station} station
 * @param {{ channel?: import("discord.js").VoiceBasedChannel, note?: string, frequency?: number }} [options]
 * @returns {Promise<import("discord.js").InteractionEditReplyOptions>}
 */
async function playStation(interaction, station, { channel, note, frequency } = {}) {
    const voiceChannel = channel ?? await memberVoiceChannel(interaction);
    const session = await joinSession(interaction, voiceChannel);
    try {
        await session.playStream({ type: "stream", url: station.url_resolved || station.url, name: station.name.trim(), station, note, frequency, requestedBy: interaction.user.id });
    } catch (error) {
        throw new UserError(`**${station.name.trim()}** didn't play: ${error.message}.`);
    }
    if (station.stationuuid) radioBrowser.countClick(station.stationuuid);
    recordHistory(session, interaction);
    return nowPlayingMessage(session);
}

/**
 * Adds what a session just started playing to the server's history.
 * @param {RadioSession} session
 * @param {import("discord.js").Interaction} interaction
 */
function recordHistory(session, interaction) {
    const source = saved.fromSession(session);
    if (source && interaction.guildId) history.record(interaction.guildId, interaction.user.id, source);
}

/**
 * Plays a favorite or history entry again. Frequencies use the listener's saved location.
 * @param {import("discord.js").ChatInputCommandInteraction | import("discord.js").MessageComponentInteraction} interaction Already deferred
 * @param {import("./saved").SavedSource} source
 * @returns {Promise<import("discord.js").InteractionEditReplyOptions>}
 */
async function playSaved(interaction, source) {
    if (source.kind === "sdr") {
        const place = userStore.getLocation(interaction.user.id);
        return tune(interaction, {
            frequency: source.frequency,
            mode: source.mode,
            place,
            near: source.near ?? null,
            preferReceiverUrl: source.receiverUrl ?? null,
            label: source.label,
        });
    }
    const station = (source.stationuuid ? await radioBrowser.byUuid(source.stationuuid).catch(() => null) : null)
        ?? radioBrowser.pseudoStation(source.name, source.url, null);
    return playStation(interaction, station, { frequency: source.frequency });
}

/**
 * Moves a session one channel up or down: on the same receiver when it reaches, else on the best receivers for the
 * new frequency.
 * @param {RadioSession} session
 * @param {1 | -1} direction
 * @param {string} requestedBy User id
 * @returns {Promise<void>}
 */
async function stepSession(session, direction, requestedBy) {
    const source = session.source;
    if (source?.type !== "sdr") throw new UserError("Stepping only works on frequencies (not internet streams).");
    session.stopSeeking(null);
    const frequency = nextChannel(source.frequency, direction, session.grid());
    if (frequency <= 0 || frequency > 6e9) throw new UserError("That's the end of the dial.");
    if (session.retuneInPlace(frequency)) return;

    const { local } = await pickReceivers({ frequency, mode: source.mode, place: source.place, near: source.near });
    if (!local.length) throw new UserError(`No receiver covers ${formatFrequency(frequency)} ${MODES[source.mode].name}${source.place ? " near you" : ""}.`);
    try {
        await session.playSdr({ ...source, type: "sdr", frequency, band: bandFor(frequency), candidates: local, label: undefined, requestedBy });
    } catch (error) {
        throw new UserError(`Couldn't tune ${formatFrequency(frequency)}: ${error.message}.`);
    }
}

/**
 * @param {number | null} level dBm (KiwiSDR) or dBFS (OpenWebRX)
 * @param {"kiwisdr" | "openwebrx"} type
 * @returns {string}
 */
function formatSignal(level, type) {
    if (level === null || !Number.isFinite(level)) return "measuring...";
    if (type === "openwebrx") return `${level.toFixed(0)} dBFS`;
    // S9 = -73 dBm, 6 dB per S unit
    const s = Math.round((level + 127) / 6);
    const units = s > 9 ? `S9+${Math.round(level + 73)}` : `S${Math.max(0, s)}`;
    return `${units} (${level.toFixed(0)} dBm)`;
}

/**
 * @param {string} text
 * @param {number} max
 * @returns {string}
 */
function clip(text, max) {
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Embed describing what a session is playing.
 * @param {RadioSession} session
 * @returns {import("discord.js").EmbedBuilder}
 */
function nowPlayingEmbed(session) {
    const source = session.source;
    if (!source) return embedGenerator.info("Nothing is playing.");
    const since = `<t:${Math.floor(session.startedAt / 1000)}:R>`;

    if (source.type === "sdr") {
        const receiver = session.tuner?.receiver;
        const embed = embedGenerator.success({
            title: clip(`📻 ${source.label ? `${source.label} · ` : ""}${formatFrequency(source.frequency)} ${MODES[source.mode].name}`, 256),
            description: `${source.band.name}, received over the air${source.near ? " near the transmitter" : source.place ? ` near **${clip(shortLabel(source.place.label), 100)}**` : ""}.`,
        });
        if (receiver) {
            embed.addFields(
                { name: "Receiver", value: clip(`[${receiver.name}](${receiver.url}) (${receiver.type === "kiwisdr" ? "KiwiSDR" : "OpenWebRX"})`, 1024) },
                { name: "Receiver location", value: clip(`${receiver.location || "unknown"}${receiver.distance !== null ? ` · ${Math.round(receiver.distance)} km ${source.near ? "from the transmitter" : "away"}` : ""}`, 1024), inline: true },
                { name: "Signal", value: formatSignal(session.signal, receiver.type), inline: true },
            );
            if (session.tuner.profile) embed.addFields({ name: "Band profile", value: clip(session.tuner.profile, 1024), inline: true });
            const reliability = receiverStats.summary(receiver.url);
            if (reliability) embed.addFields({ name: "Receiver track record", value: reliability, inline: true });
        } else {
            embed.addFields({ name: "Receiver", value: "Looking for a receiver..." });
        }
        embed.addFields({ name: "Since", value: since, inline: true });
        if (receiver && PUSH_TO_TALK.has(source.mode)) {
            const talker = session.lastTalker;
            embed.addFields({ name: "Last heard", value: clip(talker ? `🗣️ ${talker.text} · <t:${Math.floor(talker.at / 1000)}:R>` : "Nobody yet: digital voice is silent between transmissions.", 1024) });
        }
        const meta = session.tuner?.client?.metadata;
        const broadcast = receiver && meta ? digital.broadcastInfo(meta, session.tuner.client.audioServiceId) : null;
        if (broadcast) embed.addFields({ name: "Digital broadcast", value: clip(broadcast, 1024) });
        if (source.frequency < 30 * MHz) {
            const scheduled = schedule.onFrequency(source.frequency, 0.6).filter((entry) => schedule.onAir(entry));
            if (scheduled.length)
                embed.addFields({ name: "Scheduled now (EiBi)", value: clip(scheduled.slice(0, 4).map((entry) => schedule.describe(entry)).join("\n"), 1024) });
        }
        if (session.scan) embed.addFields({ name: "Scanning", value: `🔎 ${session.scan.direction > 0 ? "Up" : "Down"} the band, ${Math.round(session.scan.dwellMs / 1000)} s per signal. \`/scan stop\` or 🔎 to stop.` });
        return embed.setFooter({ text: "Public receivers are shared with other listeners: be nice, they're volunteers' equipment." });
    }

    const station = source.station;
    const embed = embedGenerator.success({
        title: clip(`🌐 ${source.name}`, 256),
        description: source.note ?? "Internet radio.",
    });
    if (session.streamTitle) embed.addFields({ name: "On air", value: clip(session.streamTitle, 1024) });
    if (station) {
        const where = [station.state, station.country].filter(Boolean).join(", ");
        if (where) embed.addFields({ name: "From", value: clip(where, 1024), inline: true });
        if (station.tags) embed.addFields({ name: "Tags", value: clip(station.tags.split(",").slice(0, 6).join(", "), 1024), inline: true });
        const quality = [station.codec, station.bitrate ? `${station.bitrate} kbps` : null].filter(Boolean).join(" · ");
        if (quality) embed.addFields({ name: "Stream", value: quality, inline: true });
        if (station.homepage && /^https?:\/\//.test(station.homepage)) embed.setURL(station.homepage);
        if (station.favicon && /^https:\/\//.test(station.favicon)) embed.setThumbnail(station.favicon);
    }
    embed.addFields({ name: "Since", value: since, inline: true });
    return embed.setFooter({ text: "Station data from radio-browser.info" });
}

/**
 * Button rows: stop / volume / refresh / save, then for receivers: tuning (seek, step), other receiver, waterfall, scan.
 * @param {RadioSession} session
 * @returns {ActionRowBuilder<ButtonBuilder>[]}
 */
function controls(session) {
    const button = (id, emoji, style = ButtonStyle.Secondary, label = null) => {
        const built = new ButtonBuilder().setCustomId(`radio:${id}`).setEmoji(emoji).setStyle(style);
        return label ? built.setLabel(label) : built;
    };
    const rows = [new ActionRowBuilder().addComponents(
        button("stop", "⏹️", ButtonStyle.Danger, "Stop"),
        button("voldown", "🔉"),
        button("volup", "🔊"),
        button("refresh", "🔄"),
        button("save", "⭐", ButtonStyle.Secondary, "Save"),
    )];
    if (session.source?.type === "sdr") {
        rows.push(new ActionRowBuilder().addComponents(
            button("seekdown", "⏪"),
            button("stepdown", "◀️"),
            button("stepup", "▶️"),
            button("seekup", "⏩"),
            button("next", "📡", ButtonStyle.Primary, "Other receiver"),
        ));
        rows.push(new ActionRowBuilder().addComponents(
            button("waterfall", "🌊", ButtonStyle.Secondary, "Waterfall"),
            button("scan", "🔎", session.scan ? ButtonStyle.Success : ButtonStyle.Secondary, session.scan ? "Stop scan" : "Scan"),
        ));
        // DAB / HD Radio programmes
        const client = session.tuner?.client;
        const list = client?.metadata ? digital.programmes(client.metadata).slice(0, 25) : [];
        if (list.length > 1) {
            rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
                .setCustomId("radio:program")
                .setPlaceholder("Programme")
                .addOptions(list.map((entry) => ({ label: clip(entry.name || `Programme ${entry.id}`, 100), value: String(entry.id), default: entry.id === client.audioServiceId })))));
        }
    }
    return rows;
}

/**
 * @param {RadioSession} session
 * @param {string | null} [hint]
 * @returns {import("discord.js").InteractionEditReplyOptions}
 */
function nowPlayingMessage(session, hint = null) {
    return { content: hint ?? "", embeds: [nowPlayingEmbed(session)], components: session.source ? controls(session) : [] };
}

/**
 * Runs a deferred play command, turning UserErrors into a warning reply.
 * @param {import("discord.js").ChatInputCommandInteraction} interaction
 * @param {() => Promise<import("discord.js").InteractionEditReplyOptions>} run
 */
async function runPlayCommand(interaction, run) {
    await interaction.deferReply();
    try {
        await interaction.editReply(await run());
    } catch (error) {
        if (!(error instanceof UserError)) throw error;
        await interaction.editReply({ content: "", embeds: [embedGenerator.warning({ description: error.message })], components: [] });
    }
}

/**
 * @param {import("discord.js").Interaction} interaction
 * @param {string} text
 */
function replyEphemeral(interaction, text) {
    return interaction.reply({ embeds: [embedGenerator.warning({ description: text })], flags: MessageFlags.Ephemeral });
}

module.exports = {
    UserError, listenerPlace, withRegion, memberVoiceChannel, joinSession, tune, pickReceivers, playStation, streamFallback, playSaved,
    stepSession, recordHistory, nowPlayingEmbed, nowPlayingMessage, controls, formatSignal, runPlayCommand, replyEphemeral, clip,
};
