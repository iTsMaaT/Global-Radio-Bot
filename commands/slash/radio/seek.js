const { SlashCommandBuilder, InteractionContextType, MessageFlags } = require("discord.js");
const embedGenerator = require("@utils/helpers/embedGenerator");
const { RadioSession } = require("@radio/session");
const { formatFrequency } = require("@radio/bands");
const { nowPlayingMessage, stepSession, memberVoiceChannel, UserError } = require("@radio/play");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("seek")
        .setDescription("Move to the next station up or down the band, like a radio's seek button")
        .setContexts(InteractionContextType.Guild)
        .addStringOption((option) => option.setName("direction").setDescription("Up or down (default: up)").addChoices(
            { name: "Up", value: "up" }, { name: "Down", value: "down" },
        ))
        .addBooleanOption((option) => option.setName("step").setDescription("Just one channel, even if it's silent")),
    category: "radio",
    cooldown: 3000,
    /**
     * @param {import("@utils/log")} logger
     * @param {import("discord.js").Client} client
     * @param {import("discord.js").ChatInputCommandInteraction} interaction
     */
    async execute(logger, client, interaction) {
        const session = RadioSession.get(interaction.guildId);
        if (session?.source?.type !== "sdr")
            return interaction.reply({ embeds: [embedGenerator.info("Tune a frequency first (`/tune`, `/am`, `/fm`): seeking doesn't work on internet streams.")], flags: MessageFlags.Ephemeral });
        try {
            const channel = await memberVoiceChannel(interaction);
            if (channel.id !== session.channel.id) throw new UserError(`Join ${session.channel} to control the radio.`);
        } catch (error) {
            if (!(error instanceof UserError)) throw error;
            return interaction.reply({ embeds: [embedGenerator.warning({ description: error.message })], flags: MessageFlags.Ephemeral });
        }

        const direction = interaction.options.getString("direction") === "down" ? -1 : 1;
        await interaction.deferReply();
        if (interaction.options.getBoolean("step")) {
            try {
                await stepSession(session, direction, interaction.user.id);
            } catch (error) {
                if (!(error instanceof UserError)) throw error;
                return interaction.editReply({ embeds: [embedGenerator.warning({ description: error.message })] });
            }
            return interaction.editReply(nowPlayingMessage(session));
        }

        const result = await session.seek(direction);
        if (result.aborted) return interaction.editReply({ embeds: [embedGenerator.info("Seek interrupted.")] });
        const hint = result.found
            ? `${direction > 0 ? "⏩" : "⏪"} Found a signal on **${formatFrequency(result.frequency)}**.`
            : `${direction > 0 ? "⏩" : "⏪"} ${result.reason ?? "No signal found"}, back on ${formatFrequency(result.frequency)}.`;
        await interaction.editReply(nowPlayingMessage(session, hint));
    },
};
