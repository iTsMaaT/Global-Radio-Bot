const { SlashCommandBuilder, InteractionContextType } = require("discord.js");
const { parseFrequency, kHz, MHz } = require("@radio/bands");
const { listenerPlace, tune, runPlayCommand, UserError } = require("@radio/play");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("am")
        .setDescription("Listen to an AM station: longwave, mediumwave (AM band) or shortwave broadcast")
        .setContexts(InteractionContextType.Guild)
        .addStringOption((option) => option.setName("frequency").setDescription("Frequency in kHz, like 680, 198 or 9395").setRequired(true).setMaxLength(20))
        .addStringOption((option) => option.setName("location").setDescription("Where you are, to use a receiver near you. Defaults to your /location").setMaxLength(200)),
    category: "radio",
    cooldown: 5000,
    cooldownGroup: "play",
    /**
     * @param {import("@utils/log")} logger
     * @param {import("discord.js").Client} client
     * @param {import("discord.js").ChatInputCommandInteraction} interaction
     */
    async execute(logger, client, interaction) {
        await runPlayCommand(interaction, async () => {
            const input = interaction.options.getString("frequency", true).trim();
            // A bare number is kHz here ("1010" = 1010 kHz, "9.395" would be MHz)
            const frequency = /^\d+$/.test(input) ? Number(input) * kHz : parseFrequency(input);
            if (!frequency || frequency > 30 * MHz)
                throw new UserError(`**${input}** isn't an AM frequency (longwave, mediumwave or shortwave, under 30 MHz). Use \`/fm\` or \`/tune\`.`);
            const place = await listenerPlace(interaction);
            return tune(interaction, { frequency, mode: "am", place });
        });
    },
};
