const { SlashCommandBuilder, InteractionContextType, MessageFlags, PermissionFlagsBits } = require("discord.js");
const embedGenerator = require("@utils/helpers/embedGenerator");
const config = require("@utils/config/configUtils");
const { parseFrequency, formatFrequency } = require("@radio/bands");
const { DECODERS, tuning } = require("@radio/decoders");
const { DecodeSession } = require("@radio/decodeSession");
const { solarElevation } = require("@radio/sun");
const capabilities = require("@radio/capabilities");
const { listenerPlace, pickReceivers, runPlayCommand, UserError } = require("@radio/play");

/** @returns {{ disabled: string[], defaultMinutes: number, maxMinutes: number, maxSessions: number }} */
function settings() {
    const decode = config.get("radio")?.decode ?? {};
    return {
        disabled: decode.disabled ?? [],
        defaultMinutes: decode.defaultMinutes ?? 5,
        maxMinutes: decode.maxMinutes ?? 30,
        maxSessions: decode.maxSessions ?? 3,
    };
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("decode")
        .setDescription("Show what digital signals say: FT8, APRS, ships (AIS), NAVTEX, Morse, SSTV pictures, weather fax...")
        .setContexts(InteractionContextType.Guild)
        .addSubcommand((sub) => sub.setName("start").setDescription("Start decoding (no voice channel needed)")
            .addStringOption((option) => option.setName("mode").setDescription("What to decode").setRequired(true)
                .addChoices(...Object.values(DECODERS).map((decoder) => ({ name: decoder.name, value: decoder.id }))))
            .addStringOption((option) => option.setName("frequency").setDescription("Default: the usual frequency for that mode (day or night where you are)").setMaxLength(20))
            .addIntegerOption((option) => option.setName("minutes").setDescription("How long (default 5, weather fax 20)").setMinValue(1).setMaxValue(120))
            .addStringOption((option) => option.setName("location").setDescription("Where you are, to use a receiver near you. Defaults to your /location").setMaxLength(200)))
        .addSubcommand((sub) => sub.setName("stop").setDescription("Stop decoding")),
    category: "radio",
    cooldown: 10000,
    cooldownGroup: "play",
    /**
     * @param {import("@utils/log")} logger
     * @param {import("discord.js").Client} client
     * @param {import("discord.js").ChatInputCommandInteraction} interaction
     */
    async execute(logger, client, interaction) {
        const options = settings();
        const running = DecodeSession.get(interaction.guildId);

        if (interaction.options.getSubcommand() === "stop") {
            if (!running) return interaction.reply({ embeds: [embedGenerator.info("Nothing is being decoded here.")], flags: MessageFlags.Ephemeral });
            if (running.userId !== interaction.user.id && !interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages))
                return interaction.reply({ embeds: [embedGenerator.warning("Only the person who started it (or a moderator) can stop it.")], flags: MessageFlags.Ephemeral });
            running.stop(`stopped by ${interaction.user.username}`);
            return interaction.reply({ embeds: [embedGenerator.info({ description: `⏹️ Stopped decoding ${running.decoder.name}.` })] });
        }

        const decoder = DECODERS[interaction.options.getString("mode", true)];
        if (!decoder) return interaction.reply({ embeds: [embedGenerator.warning("Unknown mode.")], flags: MessageFlags.Ephemeral });
        if (options.disabled.includes(decoder.id))
            return interaction.reply({ embeds: [embedGenerator.warning(`${decoder.name} decoding is turned off on this bot.`)], flags: MessageFlags.Ephemeral });
        if (running)
            return interaction.reply({ embeds: [embedGenerator.warning({ description: `Already decoding **${running.decoder.name}** here: \`/decode stop\` first.` })], flags: MessageFlags.Ephemeral });
        if (DecodeSession.count() >= options.maxSessions)
            return interaction.reply({ embeds: [embedGenerator.warning("Too many decodes are running right now (receivers are shared, the bot keeps it light). Try again in a few minutes.")], flags: MessageFlags.Ephemeral });

        await runPlayCommand(interaction, async () => {
            const place = await listenerPlace(interaction);
            const context = {
                day: place ? solarElevation(new Date(), place.lat, place.lon) > -6 : true,
                americas: place ? place.lon < -30 : false,
            };
            const input = interaction.options.getString("frequency");
            const frequency = input ? parseFrequency(input) : decoder.frequency?.(context) ?? null;
            if (input && !frequency) throw new UserError(`I don't understand the frequency **${input}**. Try \`7074 kHz\` or \`144.8 MHz\`.`);
            if (!frequency) throw new UserError(`${decoder.name} needs a \`frequency\`: the exact frequency of the signal to decode.`);
            const minutes = Math.min(options.maxMinutes, interaction.options.getInteger("minutes") ?? (decoder.id === "fax" ? Math.max(20, options.defaultMinutes) : options.defaultMinutes));

            const { dial, mode } = tuning(decoder, frequency);
            const { local, range } = await pickReceivers({ frequency: dial, mode, place, requires: [decoder.mod] });
            if (!local.length) {
                const known = capabilities.count(decoder.mod);
                throw new UserError(`No public receiver${range !== null ? ` within ${range} km of you` : ""} covers ${formatFrequency(frequency)} with a ${decoder.name} decoder right now.${known ? "" : " (The bot learns which receivers have which decoders as it connects to them, so this gets better with use.)"}`);
            }

            if (DecodeSession.get(interaction.guildId)) throw new UserError("Something else started decoding here in the meantime.");
            const session = new DecodeSession({
                guildId: interaction.guildId,
                decoder,
                frequency,
                dial,
                mode,
                candidates: local,
                minutes,
                userId: interaction.user.id,
                textChannel: interaction.channel?.isSendable() ? interaction.channel : null,
            });
            try {
                await session.start();
            } catch (error) {
                throw new UserError(`No receiver could decode ${decoder.name} on ${formatFrequency(frequency)}: ${error.message}.`);
            }
            return session.render();
        });

        // The reply is the live message
        const session = DecodeSession.get(interaction.guildId);
        if (session && !session.message) session.attach(await interaction.fetchReply());
    },
};
