import { SlashCommandBuilder, InteractionContextType, MessageFlags } from "discord.js";
import embedGenerator from "#utils/helpers/embedGenerator.js";
import { RadioSession } from "#radio/session.js";
import { nowPlayingMessage } from "#radio/play.js";

export default {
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
