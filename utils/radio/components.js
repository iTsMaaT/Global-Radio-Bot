const { MessageFlags, AttachmentBuilder, PermissionFlagsBits } = require("discord.js");
const embedGenerator = require("@utils/helpers/embedGenerator");
const config = require("@utils/config/configUtils");
const logger = require("@utils/log");
const radioBrowser = require("./radioBrowser");
const favorites = require("./favorites");
const history = require("./history");
const saved = require("./saved");
const waterfall = require("./waterfall");
const { RadioSession } = require("./session");
const { DecodeSession } = require("./decodeSession");
const { resolveMode, formatFrequency } = require("./bands");
const { nowPlayingMessage, playStation, playSaved, stepSession, tune, UserError } = require("./play");
const userStore = require("./userStore");

const VOLUME_STEP = 20;
const WATERFALL_COOLDOWN_MS = 10000;

/**
 * Runs a deferred action, turning UserErrors into a warning.
 * @param {import("discord.js").MessageComponentInteraction} interaction
 * @param {() => Promise<import("discord.js").InteractionEditReplyOptions>} run
 */
async function deferredPlay(interaction, run) {
    await interaction.deferReply();
    try {
        await interaction.editReply(await run());
    } catch (error) {
        if (!(error instanceof UserError)) throw error;
        await interaction.editReply({ content: "", embeds: [embedGenerator.warning({ description: error.message })], components: [] });
    }
}

/**
 * Saves what's playing to the user's favorites.
 * @param {import("discord.js").Interaction} interaction
 * @param {RadioSession} session
 * @param {string | null} [name]
 * @returns {import("discord.js").EmbedBuilder}
 */
function saveFavorite(interaction, session, name = null) {
    const source = saved.fromSession(session);
    if (!source) return embedGenerator.info("Nothing is playing.");
    const result = favorites.add(interaction.user.id, name ?? saved.title(source).replace(/^\S+\s/, ""), source);
    if (result.error === "duplicate") return embedGenerator.info({ description: `⭐ Already in your favorites as **${result.existing.name}**.` });
    if (result.error === "full") return embedGenerator.warning({ description: `You have ${favorites.maxFavorites()} favorites already: remove one with \`/favorite remove\`.` });
    return embedGenerator.success({ description: `⭐ Saved **${result.favorite.name}**. Play it again with \`/favorite play\`.` });
}

/**
 * Starts a scan and keeps a message up to date with where it stopped.
 * @param {RadioSession} session
 * @param {import("discord.js").Message | null} message
 * @param {1 | -1} direction
 * @param {number} dwellMs
 */
function startScan(session, message, direction, dwellMs) {
    const update = (hint) => message?.edit(nowPlayingMessage(session, hint)).catch(() => null);
    const onHit = (frequency) => update(`🔎 Stopped on **${formatFrequency(frequency)}**, moving on in ${Math.round(dwellMs / 1000)} s.`);
    const onEnd = (reason) => {
        session.off("scan", onHit);
        session.off("scanend", onEnd);
        if (!session.destroyed && session.source) update(reason ? `🔎 Scan stopped: ${reason}.` : "");
    };
    session.startScan(direction, dwellMs).catch((error) => logger.warning(`Scan failed: ${error.message}`));
    session.on("scan", onHit);
    session.on("scanend", onEnd);
}

/**
 * Captures and sends the waterfall of a session.
 * @param {RadioSession} session
 * @param {number | null} span Hz
 * @returns {Promise<import("discord.js").InteractionEditReplyOptions>}
 */
async function waterfallMessage(session, span = null) {
    if (session.source?.type !== "sdr" || !session.tuner?.client) throw new UserError("The waterfall only works while listening through a receiver.");
    const since = Date.now() - (session.lastWaterfall ?? 0);
    if (since < WATERFALL_COOLDOWN_MS) throw new UserError(`Give the receiver a break: try again in ${Math.ceil((WATERFALL_COOLDOWN_MS - since) / 1000)} s.`);
    session.lastWaterfall = Date.now();
    try {
        const { png, description } = await waterfall.snapshot(session, span);
        const file = new AttachmentBuilder(png, { name: "waterfall.png" });
        const embed = embedGenerator.info({ title: "🌊 Waterfall", description }).setImage("attachment://waterfall.png");
        return { content: "", embeds: [embed], files: [file], components: [] };
    } catch (error) {
        throw new UserError(`Couldn't get the waterfall: ${error.message}.`);
    }
}

/**
 * Buttons and select menus of the radio messages ("radio:*" custom ids).
 * @param {import("discord.js").MessageComponentInteraction} interaction
 */
async function handle(interaction) {
    const action = interaction.customId.slice("radio:".length);

    if (action === "decodestop") return stopDecode(interaction);

    // The programme menu controls what's playing: handled with the buttons
    if (interaction.isStringSelectMenu() && action !== "program") {
        const value = interaction.values[0];
        switch (action) {
            case "station":
                return deferredPlay(interaction, async () => {
                    const station = await radioBrowser.byUuid(value);
                    if (!station) throw new UserError("That station isn't in the directory anymore.");
                    return playStation(interaction, station);
                });
            case "favorite":
                return deferredPlay(interaction, async () => {
                    const favorite = favorites.find(interaction.user.id, value);
                    if (!favorite) throw new UserError("That's not one of your favorites (anymore).");
                    return playSaved(interaction, favorite.source);
                });
            case "history":
                return deferredPlay(interaction, async () => {
                    const entry = history.get(interaction.guildId, Number(value));
                    if (!entry) throw new UserError("That's not in the history anymore.");
                    return playSaved(interaction, entry.source);
                });
            case "whatson":
                return deferredPlay(interaction, async () => {
                    const frequency = Math.round(Number(value) * 1000);
                    if (!frequency) throw new UserError("Unknown frequency.");
                    return tune(interaction, { frequency, mode: resolveMode(null, frequency), place: userStore.getLocation(interaction.user.id) });
                });
        }
        return;
    }

    const session = RadioSession.get(interaction.guildId);
    if (!session) return interaction.reply({ embeds: [embedGenerator.info("I'm not playing anything right now.")], flags: MessageFlags.Ephemeral });

    // Anyone can save what's playing
    if (action === "save") return interaction.reply({ embeds: [saveFavorite(interaction, session)], flags: MessageFlags.Ephemeral });

    // Only people listening can control the radio
    const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
    if (member?.voice.channelId !== session.channel.id)
        return interaction.reply({ embeds: [embedGenerator.warning(`Join ${session.channel} to control the radio.`)], flags: MessageFlags.Ephemeral });

    switch (action) {
        case "stop":
            session.destroy();
            return interaction.update({ content: "", embeds: [embedGenerator.info({ description: `⏹️ Stopped by ${interaction.user}.` })], components: [] });
        case "volup":
        case "voldown": {
            const max = config.get("radio")?.maxVolume ?? 200;
            const volume = Math.max(0, Math.min(max, session.volume + (action === "volup" ? VOLUME_STEP : -VOLUME_STEP)));
            session.setVolume(volume);
            await interaction.update(nowPlayingMessage(session));
            return interaction.followUp({ content: `Volume: **${volume}%**`, flags: MessageFlags.Ephemeral });
        }
        case "next":
            if (!session.nextReceiver()) return interaction.reply({ embeds: [embedGenerator.info("Not listening through a receiver right now.")], flags: MessageFlags.Ephemeral });
            return interaction.reply({ embeds: [embedGenerator.info({ description: `📡 ${interaction.user} asked for another receiver, switching...` })] });
        case "refresh":
            return interaction.update(nowPlayingMessage(session));
        case "program": {
            const client = session.tuner?.client;
            if (!interaction.isStringSelectMenu() || !client?.selectService) return interaction.update(nowPlayingMessage(session));
            if (!client.selectService(Number(interaction.values[0])))
                return interaction.reply({ embeds: [embedGenerator.warning("Another server is listening through this same receiver connection, so the programme can't be changed.")], flags: MessageFlags.Ephemeral });
            return interaction.update(nowPlayingMessage(session));
        }
        case "stepup":
        case "stepdown":
            await interaction.deferUpdate();
            try {
                await stepSession(session, action === "stepup" ? 1 : -1, interaction.user.id);
                return interaction.editReply(nowPlayingMessage(session));
            } catch (error) {
                if (!(error instanceof UserError)) throw error;
                return interaction.followUp({ embeds: [embedGenerator.warning({ description: error.message })], flags: MessageFlags.Ephemeral });
            }
        case "seekup":
        case "seekdown": {
            if (session.source?.type !== "sdr") return interaction.reply({ embeds: [embedGenerator.info("Seeking only works on frequencies.")], flags: MessageFlags.Ephemeral });
            await interaction.deferUpdate();
            const result = await session.seek(action === "seekup" ? 1 : -1);
            if (result.aborted) return;
            const hint = result.found ? `⏩ Found a signal on **${formatFrequency(result.frequency)}**.` : `⏩ ${result.reason ?? "No signal found"}, back on ${formatFrequency(result.frequency)}.`;
            return interaction.editReply(nowPlayingMessage(session, hint));
        }
        case "scan":
            if (session.source?.type !== "sdr") return interaction.reply({ embeds: [embedGenerator.info("Scanning only works on frequencies.")], flags: MessageFlags.Ephemeral });
            if (session.scan) {
                session.stopSeeking(`stopped by ${interaction.user.username}`);
                return interaction.update(nowPlayingMessage(session));
            }
            startScan(session, interaction.message, 1, (config.get("radio")?.scanDwellSeconds ?? 15) * 1000);
            return interaction.update(nowPlayingMessage(session, "🔎 Scanning up the band..."));
        case "waterfall":
            await interaction.deferReply();
            try {
                return await interaction.editReply(await waterfallMessage(session));
            } catch (error) {
                if (!(error instanceof UserError)) throw error;
                return interaction.editReply({ embeds: [embedGenerator.warning({ description: error.message })] });
            }
    }
}

/**
 * Stop button of /decode: for whoever started it, or people who can manage messages.
 * @param {import("discord.js").MessageComponentInteraction} interaction
 */
async function stopDecode(interaction) {
    const decode = DecodeSession.get(interaction.guildId);
    if (!decode || decode.message?.id !== interaction.message.id) return interaction.update({ components: [] });
    if (decode.userId !== interaction.user.id && !interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages))
        return interaction.reply({ embeds: [embedGenerator.warning("Only the person who started it (or a moderator) can stop it.")], flags: MessageFlags.Ephemeral });
    decode.message = null;
    decode.stop(`stopped by ${interaction.user.username}`);
    return interaction.update(decode.render());
}

module.exports = { handle, saveFavorite, startScan, waterfallMessage };
