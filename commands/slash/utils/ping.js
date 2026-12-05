const { SlashCommandBuilder } = require("discord.js");
const embedGenerator = require("@utils/helpers/embedGenerator");

module.exports = {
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
