const { SlashCommandBuilder, InteractionContextType, MessageFlags, ActionRowBuilder, StringSelectMenuBuilder } = require("discord.js");
const embedGenerator = require("@utils/helpers/embedGenerator");
const history = require("@radio/history");
const { clip } = require("@radio/play");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("history")
        .setDescription("What this server listened to recently (pick one to play it again)")
        .setContexts(InteractionContextType.Guild),
    category: "radio",
    cooldown: 3000,
    /**
     * @param {import("@utils/log")} logger
     * @param {import("discord.js").Client} client
     * @param {import("discord.js").ChatInputCommandInteraction} interaction
     */
    async execute(logger, client, interaction) {
        const entries = history.recent(interaction.guildId, 25);
        if (!entries.length) return interaction.reply({ embeds: [embedGenerator.info("Nothing played on this server yet.")], flags: MessageFlags.Ephemeral });

        const embed = embedGenerator.info({
            title: "🕘 Recently played",
            description: clip(entries.slice(0, 15).map((entry) => `<t:${Math.floor(entry.playedAt / 1000)}:R> · ${entry.title} · <@${entry.userId}>`).join("\n"), 4096),
        }).setFooter({ text: "Pick one below to play it again" });
        const menu = new StringSelectMenuBuilder()
            .setCustomId("radio:history")
            .setPlaceholder("Play it again...")
            .addOptions(entries.map((entry) => ({ label: clip(entry.title, 100), description: clip(new Date(entry.playedAt).toUTCString(), 100), value: String(entry.id) })));
        await interaction.reply({ embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)], allowedMentions: { parse: [] } });
    },
};
