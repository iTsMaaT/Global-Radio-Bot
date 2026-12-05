const { SlashCommandBuilder, InteractionContextType, MessageFlags } = require("discord.js");
const embedGenerator = require("@utils/helpers/embedGenerator");
const { RadioSession } = require("@radio/session");
const { waterfallMessage } = require("@radio/components");
const { UserError } = require("@radio/play");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("waterfall")
        .setDescription("A picture of the spectrum around what's playing (a few seconds of the receiver's waterfall)")
        .setContexts(InteractionContextType.Guild)
        .addNumberOption((option) => option.setName("width").setDescription("Width in kHz (default depends on the band)").setMinValue(3).setMaxValue(5000)),
    category: "radio",
    cooldown: 10000,
    /**
     * @param {import("@utils/log")} logger
     * @param {import("discord.js").Client} client
     * @param {import("discord.js").ChatInputCommandInteraction} interaction
     */
    async execute(logger, client, interaction) {
        const session = RadioSession.get(interaction.guildId);
        if (session?.source?.type !== "sdr")
            return interaction.reply({ embeds: [embedGenerator.info("The waterfall only works while listening through a receiver (`/tune`, `/am`, `/fm`, `/preset`).")], flags: MessageFlags.Ephemeral });
        await interaction.deferReply();
        const width = interaction.options.getNumber("width");
        try {
            await interaction.editReply(await waterfallMessage(session, width ? width * 1000 : null));
        } catch (error) {
            if (!(error instanceof UserError)) throw error;
            await interaction.editReply({ embeds: [embedGenerator.warning({ description: error.message })] });
        }
    },
};
