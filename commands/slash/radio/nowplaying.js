const { SlashCommandBuilder, InteractionContextType, MessageFlags } = require("discord.js");
const embedGenerator = require("@utils/helpers/embedGenerator");
const { RadioSession } = require("@radio/session");
const { nowPlayingMessage } = require("@radio/play");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("nowplaying")
        .setDescription("What's playing: frequency, receiver, signal strength, song title...")
        .setContexts(InteractionContextType.Guild),
    category: "radio",
    cooldown: 2000,
    /**
     * @param {import("@utils/log")} logger
     * @param {import("discord.js").Client} client
     * @param {import("discord.js").ChatInputCommandInteraction} interaction
     */
    async execute(logger, client, interaction) {
        const session = RadioSession.get(interaction.guildId);
        if (!session?.source) return interaction.reply({ embeds: [embedGenerator.info("Nothing is playing. Try /fm, /am, /tune, /stream or /preset.")], flags: MessageFlags.Ephemeral });
        await interaction.reply(nowPlayingMessage(session));
    },
};
