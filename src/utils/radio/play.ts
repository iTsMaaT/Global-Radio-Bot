import { ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits, MessageFlags, StringSelectMenuBuilder, type MessageActionRowComponentBuilder } from "discord.js";
import embedGenerator from "../helpers/embedGenerator";
import config from "../config/configUtils";
import * as blocklist from "../blocklist";
import logger from "../log";
import * as directory from "./directory";
import * as radioBrowser from "./radioBrowser";
import * as userStore from "./userStore";
import * as history from "./history";
import * as saved from "./saved";
import * as schedule from "./schedule";
import * as receiverStats from "./receiverStats";
import * as digital from "./digital";
import { RadioSession } from "./session";
import { resolvePlace, reverse, shortLabel } from "./geo";
import { bandFor, formatFrequency, nextChannel, MODES, MHz, PUSH_TO_TALK, isDigital } from "./bands";

/**
 * Shared logic of the play commands: where the listener is, joining their voice channel, tuning, and the
 * "now playing" message.
 */

class UserError extends Error {}

/**
 * The listener's location: the place typed in the command's "location" option, else the one saved with /location.
 * @param interaction
 * @param text What the user typed, if anything
 */
async function listenerPlace(interaction: { user: { id: string } }, text?: string | null): Promise<import("./geo").Place | null> {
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
 * @param place
 */
async function withRegion(place: import("./geo").Place): Promise<import("./geo").Place> {
    if (place.countryCode) return place;
    const reversed = await reverse(place).catch(() => null);
    return reversed ? { ...place, ...reversed, label: place.label } : place;
}

/**
 * The member's voice channel, checked for what the bot needs. Throws a UserError otherwise.
 * @param interaction
 */
async function memberVoiceChannel(interaction: import("discord.js").ChatInputCommandInteraction | import("discord.js").MessageComponentInteraction): Promise<import("discord.js").VoiceBasedChannel> {
    const guild = interaction.guild!;
    const member = await guild.members.fetch(interaction.user.id).catch(() => null);
    const channel = member?.voice.channel;
    if (!channel) throw new UserError("Join a voice channel first.");
    const permissions = channel.permissionsFor(guild.members.me!);
    if (!permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak]))
        throw new UserError(`I need the **Connect** and **Speak** permissions in ${channel}.`);
    const session = RadioSession.get(guild.id);
    if (session && session.channel.id !== channel.id && session.channel.members.some((other) => !other.user.bot))
        throw new UserError(`I'm already playing in ${session.channel} for other people. Join it, or ask them to use \`/stop\`.`);
    if (!session && channel.full && !permissions.has(PermissionFlagsBits.MoveMembers)) throw new UserError(`${channel} is full.`);
    return channel;
}

/**
 * Joins the member's channel and forwards the session's notices to the text channel.
 * @param interaction
 * @param channel
 */
async function joinSession(interaction: import("discord.js").ChatInputCommandInteraction | import("discord.js").MessageComponentInteraction, channel: import("discord.js").VoiceBasedChannel): Promise<RadioSession> {
    // Global cap (each session costs CPU here): servers already playing can keep retuning
    const maxSessions = config.get("radio")?.maxSessions ?? 50;
    if (maxSessions > 0 && !RadioSession.get(channel.guild.id) && RadioSession.all().length >= maxSessions)
        throw new UserError(`I'm playing in as many voice channels as I can right now (${maxSessions}). Try again in a little while.`);
    const session = await RadioSession.join(channel, (interaction.channel?.isSendable() ? interaction.channel : null) as import("discord.js").GuildTextBasedChannel | null);
    if (!session.noticesHooked) {
        session.noticesHooked = true;
        session.on("notice", (text) => session.textChannel?.send({ embeds: [embedGenerator.info({ description: text })] }).catch(() => null));
        session.on("receiverlimit", () => onReceiverLimit(session).catch((error) => logger.warning(`[${session.guild.name}] Receiver session limit: ${error.message}`)));
    }
    return session;
}

/**
 * Receivers that can play a frequency for a listener, best first, and those close enough for local bands.
 * @param options
 * @param options.frequency
 * @param options.mode
 * @param options.place
 * @param [options.near]
 * @param [options.preferReceiverUrl] Put this receiver first if it can play it
 * @param [options.requires] Decoders the receiver needs (OpenWebRX)
 */
async function pickReceivers({ frequency, mode, place, near = null, preferReceiverUrl = null, requires = [] }: { frequency: number; mode: import("./bands").Mode; place: import("./geo").Place | null; near?: { lat: number, lon: number } | null; preferReceiverUrl?: string | null; requires?: string[] }): Promise<{ candidates: import("./directory").Candidate[], local: import("./directory").Candidate[], range: number | null }> {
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
 * @param interaction Already deferred
 * @param options
 * @param options.frequency Hz
 * @param options.mode
 * @param options.place Listener location
 * @param [options.near] Pick receivers near this point instead (presets)
 * @param [options.receiverUrl] Only this receiver
 * @param [options.preferReceiverUrl] Try this receiver first
 * @param [options.label] Preset name
 * @param [options.stream] FM only: "prefer" plays the station's internet stream first when it's sure which one it is
 * (fmPreferStream), "fallback" only when no receiver can play it, "never" over the air only
 */
async function tune(interaction: import("discord.js").ChatInputCommandInteraction | import("discord.js").MessageComponentInteraction, { frequency, mode, place, near = null, receiverUrl = null, preferReceiverUrl = null, label, stream = "fallback" }: { frequency: number; mode: import("./bands").Mode; place: import("./geo").Place | null; near?: { lat: number, lon: number } | null; receiverUrl?: string | null; preferReceiverUrl?: string | null; label?: string; stream?: "prefer" | "fallback" | "never" }): Promise<import("discord.js").InteractionEditReplyOptions> {
    const band = bandFor(frequency);
    const channel = await memberVoiceChannel(interaction);
    const fmStream = band.kind === "fm" && place && stream !== "never" ? place : null;

    // FM: the station's own internet stream sounds better and keeps volunteers' receiver slots free
    if (fmStream && stream === "prefer" && !receiverUrl && config.get("radio")?.fmPreferStream !== false) {
        const played = await playConfidentStream(interaction, channel, frequency, fmStream);
        if (played) return played;
    }

    let candidates;
    let localCandidates;
    let range = directory.localRange(frequency);
    if (receiverUrl) {
        await directory.refresh();
        const receiver = directory.receiverByUrl(receiverUrl);
        if (!receiver) throw new UserError("I don't know that receiver. Pick one from the list, or use `/receivers` to see which ones cover a frequency.");
        if (blocklist.blocked("receiver", receiver.url)) throw new UserError(`**${receiver.name}** isn't available on this bot. Pick another receiver.`);
        if (!directory.covers(receiver, frequency, mode)) throw new UserError(`**${receiver.name}** doesn't cover ${formatFrequency(frequency)} ${MODES[mode].name}.`);
        candidates = localCandidates = [{ ...receiver, distance: null }];
    } else {
        ({ candidates, local: localCandidates, range } = await pickReceivers({ frequency, mode, place, near, preferReceiverUrl }));
    }

    // FM without a receiver nearby: the station's internet stream
    if (!localCandidates.length && fmStream) {
        const nearest = candidates[0];
        const why = nearest?.distance != null
            ? `The closest receiver covering ${formatFrequency(frequency)} is ${Math.round(nearest.distance)} km away`
            : `No receiver covers ${formatFrequency(frequency)} near you`;
        return await streamFallback(interaction, channel, frequency, fmStream, why);
    }
    if (!localCandidates.length) {
        if (range !== null && candidates.length)
            throw new UserError(`No receiver within ${range} km of ${shortLabel(place?.label ?? "you")} covers ${formatFrequency(frequency)} (closest: ${Math.round(candidates[0].distance ?? 0)} km, **${candidates[0].name}**).`);
        if (isDigital(mode))
            throw new UserError(`No public receiver with a ${MODES[mode].name} decoder covers ${formatFrequency(frequency)}${range !== null ? " near you" : ""} right now. Digital modes only work on OpenWebRX receivers whose owner installed the decoder.`);
        throw new UserError(`No public receiver covers ${formatFrequency(frequency)} ${MODES[mode].name} right now.`);
    }

    const session = await joinSession(interaction, channel);
    try {
        await session.playSdr({ type: "sdr", frequency, mode, band, candidates: localCandidates, place, near, label, requestedBy: interaction.user.id });
    } catch (error) {
        if (fmStream) return await streamFallback(interaction, channel, frequency, fmStream, `No receiver near you could play it (${error.message})`);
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
 * @param interaction
 * @param channel
 * @param frequency
 * @param place
 * @param why
 */
async function streamFallback(interaction: import("discord.js").ChatInputCommandInteraction | import("discord.js").MessageComponentInteraction, channel: import("discord.js").VoiceBasedChannel, frequency: number, place: import("./geo").Place, why: string): Promise<import("discord.js").InteractionEditReplyOptions> {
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
            return await playStation(interaction, station, { channel, note: `${why}, so this is the station's internet stream.`, frequency, place });
        } catch (error) {
            errors.push(`${station.name}: ${error.message}`);
        }
    }
    throw new UserError(`${why}, and the internet streams I found didn't work (${errors.join("; ").slice(0, 500)}).`);
}

/**
 * Internet streams known for sure to be the FM station on a frequency (matched by its website or call sign).
 * @param frequency Hz
 * @param place Listener location
 */
async function confidentStreams(frequency: number, place: import("./geo").Place): Promise<import("./radioBrowser").Station[]> {
    const region = await withRegion(place);
    const stations = await radioBrowser.findByFrequency(frequency, region).catch((error) => {
        logger.warning(`Radio Browser lookup failed: ${error.message}`);
        return [];
    });
    return stations.filter((station) => station.confident).slice(0, 2);
}

const STREAM_FIRST_NOTE = "This is the station's internet stream: it sounds better and leaves volunteers' receivers free for others. Press 📡 **Over the air** to hear the actual signal.";

/**
 * Plays an FM station's internet stream if it's known for sure, else returns null (the caller tunes a receiver).
 * @param interaction
 * @param channel
 * @param frequency
 * @param place
 */
async function playConfidentStream(interaction: import("discord.js").ChatInputCommandInteraction | import("discord.js").MessageComponentInteraction, channel: import("discord.js").VoiceBasedChannel, frequency: number, place: import("./geo").Place): Promise<import("discord.js").InteractionEditReplyOptions | null> {
    for (const station of await confidentStreams(frequency, place)) {
        try {
            return await playStation(interaction, station, { channel, note: STREAM_FIRST_NOTE, frequency, place });
        } catch (error) {
            logger.radio(`Stream of ${station.name.trim()} didn't play, trying receivers: ${error.message}`);
        }
    }
    return null;
}

/**
 * A receiver session reached receiverSessionLimitMinutes: FM moves to the station's internet stream when it's known
 * for sure, anything else asks "Still listening?" and stops when nobody answers in time.
 * @param session
 */
async function onReceiverLimit(session: RadioSession) {
    const source = session.source;
    if (source?.type !== "sdr" || session.destroyed) return;
    const limit = config.get("radio")?.receiverSessionLimitMinutes ?? 120;
    const duration = limit >= 60 && limit % 60 === 0 ? `${limit / 60} hour${limit === 60 ? "" : "s"}` : `${limit} minutes`;

    if (source.band.kind === "fm" && source.place) {
        for (const station of await confidentStreams(source.frequency, source.place)) {
            if (session.source !== source) return;
            try {
                await session.playStream({ type: "stream", url: station.url_resolved || station.url, name: station.name.trim(), station, frequency: source.frequency, place: source.place, note: STREAM_FIRST_NOTE, requestedBy: source.requestedBy });
                if (station.stationuuid) radioBrowser.countClick(station.stationuuid);
                await session.textChannel?.send(nowPlayingMessage(session, `🌐 After ${duration} on a receiver, I switched to the station's internet stream to free the volunteer's receiver for others.`) as import("discord.js").MessageCreateOptions).catch(() => null);
                return;
            } catch (error) {
                logger.radio(`[${session.guild.name}] Stream of ${station.name.trim()} didn't play: ${error.message}`);
                // playStream stopped the source: back to a receiver, then ask
                if (session.destroyed) return;
                try {
                    await session.playSdr({ ...source, requestedBy: source.requestedBy });
                } catch {
                    return;
                }
                break;
            }
        }
    }
    if (session.source?.type !== "sdr" || session.destroyed) return;

    const timeoutMinutes = config.get("radio")?.stillListeningTimeoutMinutes ?? 5;
    const current = session.source;
    const message = await session.textChannel?.send({
        embeds: [embedGenerator.info({ description: `⏰ This has been playing through **${session.tuner?.receiver?.name ?? "a public receiver"}** for ${duration}. Still listening? Press the button within ${timeoutMinutes} minutes, or I'll stop to free the volunteer's receiver for others.` })],
        components: [new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
            new ButtonBuilder().setCustomId("radio:keep").setEmoji("👍").setLabel("Still listening").setStyle(ButtonStyle.Primary),
        )],
    }).catch(() => null) ?? null;
    session.checkin = {
        message,
        timer: setTimeout(() => {
            if (session.source !== current || session.destroyed) return;
            // Taken first, so destroy() doesn't strip the message
            session.checkin = null;
            message?.edit({ embeds: [embedGenerator.info({ description: "⏹️ Stopped to free the volunteer's receiver: nobody pressed **Still listening**." })], components: [] }).catch(() => null);
            session.destroy();
        }, timeoutMinutes * 60000),
    };
}

/**
 * Plays a Radio Browser station.
 * @param interaction
 * @param station
 * @param [options]
 */
async function playStation(interaction: import("discord.js").ChatInputCommandInteraction | import("discord.js").MessageComponentInteraction, station: import("./radioBrowser").Station, { channel, note, frequency, place }: { channel?: import("discord.js").VoiceBasedChannel, note?: string, frequency?: number, place?: import("./geo").Place | null } = {}): Promise<import("discord.js").InteractionEditReplyOptions> {
    const voiceChannel = channel ?? await memberVoiceChannel(interaction);
    const session = await joinSession(interaction, voiceChannel);
    try {
        await session.playStream({ type: "stream", url: station.url_resolved || station.url, name: station.name.trim(), station, note, frequency, place, requestedBy: interaction.user.id });
    } catch (error) {
        throw new UserError(`**${station.name.trim()}** didn't play: ${error.message}.`);
    }
    if (station.stationuuid) radioBrowser.countClick(station.stationuuid);
    recordHistory(session, interaction);
    return nowPlayingMessage(session);
}

/**
 * Adds what a session just started playing to the server's history.
 * @param session
 * @param interaction
 */
function recordHistory(session: RadioSession, interaction: { guildId: string | null, user: { id: string } }) {
    const source = saved.fromSession(session);
    if (source && interaction.guildId) history.record(interaction.guildId, interaction.user.id, source);
}

/**
 * Plays a favorite or history entry again. Frequencies use the listener's saved location.
 * @param interaction Already deferred
 * @param source
 */
async function playSaved(interaction: import("discord.js").ChatInputCommandInteraction | import("discord.js").MessageComponentInteraction, source: import("./saved").SavedSource): Promise<import("discord.js").InteractionEditReplyOptions> {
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
 * @param session
 * @param direction
 * @param requestedBy User id
 */
async function stepSession(session: RadioSession, direction: 1 | -1, requestedBy: string): Promise<void> {
    const source = session.source;
    if (source?.type !== "sdr") throw new UserError("Stepping only works on frequencies (not internet streams).");
    session.stopSeeking(null);
    const frequency = nextChannel(source.frequency, direction, session.grid()!);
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
 * @param level dBm (KiwiSDR) or dBFS (OpenWebRX)
 * @param type
 */
function formatSignal(level: number | null, type: "kiwisdr" | "openwebrx"): string {
    if (level === null || !Number.isFinite(level)) return "measuring...";
    if (type === "openwebrx") return `${level.toFixed(0)} dBFS`;
    // S9 = -73 dBm, 6 dB per S unit
    const s = Math.round((level + 127) / 6);
    const units = s > 9 ? `S9+${Math.round(level + 73)}` : `S${Math.max(0, s)}`;
    return `${units} (${level.toFixed(0)} dBm)`;
}

/**
 * @param text
 * @param max
 */
function clip(text: string, max: number): string {
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Embed describing what a session is playing.
 * @param session
 */
function nowPlayingEmbed(session: RadioSession): import("discord.js").EmbedBuilder {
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
            if (session.tuner?.profile) embed.addFields({ name: "Band profile", value: clip(session.tuner.profile, 1024), inline: true });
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
        const client = session.tuner?.client;
        const meta = client?.metadata;
        const broadcast = receiver && client && meta ? digital.broadcastInfo(meta, client.audioServiceId) : null;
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
 * @param session
 */
function controls(session: RadioSession): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
    const button = (id: string, emoji: string, style: ButtonStyle = ButtonStyle.Secondary, label: string | null = null) => {
        const built = new ButtonBuilder().setCustomId(`radio:${id}`).setEmoji(emoji).setStyle(style);
        return label ? built.setLabel(label) : built;
    };
    const rows = [new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        button("stop", "⏹️", ButtonStyle.Danger, "Stop"),
        button("voldown", "🔉"),
        button("volup", "🔊"),
        button("refresh", "🔄"),
        button("save", "⭐", ButtonStyle.Secondary, "Save"),
    )];
    // An FM station's internet stream: switch to the over the air signal
    if (session.source?.type === "stream" && session.source.frequency && bandFor(session.source.frequency).kind === "fm")
        rows.push(new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(button("air", "📡", ButtonStyle.Primary, "Over the air")));
    if (session.source?.type === "sdr") {
        rows.push(new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
            button("seekdown", "⏪"),
            button("stepdown", "◀️"),
            button("stepup", "▶️"),
            button("seekup", "⏩"),
            button("next", "📡", ButtonStyle.Primary, "Other receiver"),
        ));
        rows.push(new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
            button("waterfall", "🌊", ButtonStyle.Secondary, "Waterfall"),
            button("scan", "🔎", session.scan ? ButtonStyle.Success : ButtonStyle.Secondary, session.scan ? "Stop scan" : "Scan"),
        ));
        // DAB / HD Radio programmes
        const client = session.tuner?.client;
        const list = client?.metadata ? digital.programmes(client.metadata).slice(0, 25) : [];
        if (client && list.length > 1) {
            rows.push(new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(new StringSelectMenuBuilder()
                .setCustomId("radio:program")
                .setPlaceholder("Programme")
                .addOptions(list.map((entry) => ({ label: clip(entry.name || `Programme ${entry.id}`, 100), value: String(entry.id), default: entry.id === client.audioServiceId })))));
        }
    }
    return rows;
}

/**
 * @param session
 * @param [hint]
 */
function nowPlayingMessage(session: RadioSession, hint: string | null = null): import("discord.js").BaseMessageOptions {
    return { content: hint ?? "", embeds: [nowPlayingEmbed(session)], components: session.source ? controls(session) : [] };
}

/**
 * Runs a deferred play command, turning UserErrors into a warning reply.
 * @param interaction
 * @param run
 */
async function runPlayCommand(interaction: import("discord.js").ChatInputCommandInteraction, run: () => Promise<import("discord.js").InteractionEditReplyOptions>) {
    await interaction.deferReply();
    try {
        await interaction.editReply(await run());
    } catch (error) {
        if (!(error instanceof UserError)) throw error;
        await interaction.editReply({ content: "", embeds: [embedGenerator.warning({ description: error.message })], components: [] });
    }
}

/**
 * @param interaction
 * @param text
 */
function replyEphemeral(interaction: import("discord.js").RepliableInteraction, text: string) {
    return interaction.reply({ embeds: [embedGenerator.warning({ description: text })], flags: MessageFlags.Ephemeral });
}

export {
    UserError, listenerPlace, withRegion, memberVoiceChannel, joinSession, tune, pickReceivers, playStation, streamFallback, playSaved,
    stepSession, recordHistory, nowPlayingEmbed, nowPlayingMessage, controls, formatSignal, runPlayCommand, replyEphemeral, clip,
};
