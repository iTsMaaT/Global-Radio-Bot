const { SlashCommandBuilder, InteractionContextType, MessageFlags } = require("discord.js");
const embedGenerator = require("@utils/helpers/embedGenerator");
const { RadioSession } = require("@radio/session");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("stop")
        .setDescription("Stop the radio and leave the voice channel")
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
        if (!session) return interaction.reply({ embeds: [embedGenerator.info("I'm not in a voice channel.")], flags: MessageFlags.Ephemeral });
        const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
        const othersListening = session.channel.members.some((other) => !other.user.bot && other.id !== interaction.user.id);
        if (member?.voice.channelId !== session.channel.id && othersListening)
            return interaction.reply({ embeds: [embedGenerator.warning(`Join ${session.channel} to stop the radio.`)], flags: MessageFlags.Ephemeral });
        session.destroy();
        await interaction.reply({ embeds: [embedGenerator.info({ description: "⏹️ Stopped." })] });
    },
};
