const { SlashCommandBuilder, InteractionContextType, MessageFlags } = require("discord.js");
const embedGenerator = require("@utils/helpers/embedGenerator");
const config = require("@utils/config/configUtils");
const { RadioSession } = require("@radio/session");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("volume")
        .setDescription("Show or change the radio volume")
        .setContexts(InteractionContextType.Guild)
        .addIntegerOption((option) => option.setName("percent").setDescription("0 to 200 (100 = normal)").setMinValue(0).setMaxValue(200)),
    category: "radio",
    cooldown: 1000,
    /**
     * @param {import("@utils/log")} logger
     * @param {import("discord.js").Client} client
     * @param {import("discord.js").ChatInputCommandInteraction} interaction
     */
    async execute(logger, client, interaction) {
        const session = RadioSession.get(interaction.guildId);
        if (!session) return interaction.reply({ embeds: [embedGenerator.info("I'm not playing anything.")], flags: MessageFlags.Ephemeral });
        const percent = interaction.options.getInteger("percent");
        if (percent === null) return interaction.reply({ embeds: [embedGenerator.info(`🔊 Volume: ${session.volume}%`)], flags: MessageFlags.Ephemeral });
        const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
        if (member?.voice.channelId !== session.channel.id) return interaction.reply({ embeds: [embedGenerator.warning(`Join ${session.channel} to change the volume.`)], flags: MessageFlags.Ephemeral });
        const volume = Math.min(percent, config.get("radio")?.maxVolume ?? 200);
        session.setVolume(volume);
        await interaction.reply({ embeds: [embedGenerator.success(`🔊 Volume set to ${volume}%`)] });
    },
};
