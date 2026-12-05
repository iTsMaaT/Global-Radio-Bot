const { SlashCommandBuilder, InteractionContextType } = require("discord.js");
const { parseFrequency, bandFor } = require("@radio/bands");
const { listenerPlace, tune, runPlayCommand, UserError } = require("@radio/play");

/**
 * A bare number is MHz here: "101.1", "101,1", "98", and "1011" / "885" typed without the dot.
 * @param {string} input
 * @returns {number | null} Hz
 */
function parseFmFrequency(input) {
    const text = input.trim().toLowerCase().replace(/\s*(mhz|fm)$/, "").replace(",", ".");
    if (!/^\d+(\.\d+)?$/.test(text)) return parseFrequency(input);
    const value = Number(text);
    const mhz = /^\d{3,4}$/.test(text) && value > 650 ? value / 10 : value;
    return Math.round(mhz * 1000) * 1000;
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("fm")
        .setDescription("Listen to an FM station near you, over the air (or its internet stream)")
        .setContexts(InteractionContextType.Guild)
        .addStringOption((option) => option.setName("frequency").setDescription("FM frequency, like 101.1").setRequired(true).setMaxLength(20))
        .addStringOption((option) => option.setName("location").setDescription("Where you are (city, \"lat, lon\" or grid). Defaults to your /location").setMaxLength(200)),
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
            const input = interaction.options.getString("frequency", true);
            const frequency = parseFmFrequency(input);
            if (!frequency || bandFor(frequency).kind !== "fm")
                throw new UserError(`**${input}** isn't an FM broadcast frequency (65.8-108 MHz). Use \`/tune\` for other frequencies.`);
            const place = await listenerPlace(interaction);
            return tune(interaction, { frequency, mode: "wfm", place });
        });
    },
};
