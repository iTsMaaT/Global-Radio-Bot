import { SlashCommandBuilder } from "discord.js";
import embedGenerator from "#utils/helpers/embedGenerator.js";

export default {
    data: new SlashCommandBuilder().setName("ping").setDescription("Check that the bot is alive"),
    category: "utils",
    guildOnly: false,
    /**
     * @param {import("@utils/log")} logger
     * @param {import("discord.js").Client} client
     * @param {import("discord.js").ChatInputCommandInteraction} interaction
     */
    async execute(logger, client, interaction) {
        await interaction.reply({ embeds: [embedGenerator.info(`🏓 Pong! Websocket ping: ${client.ws.ping}ms`)] });
    },
};
