const { SlashCommandBuilder, InteractionContextType } = require("discord.js");
const { parseFrequency } = require("@radio/bands");
const { getPreset, searchPresets, presetLabel } = require("@radio/presets");
const { listenerPlace, tune, runPlayCommand, UserError, clip } = require("@radio/play");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("preset")
        .setDescription("Famous signals: mystery stations, time signals, aviation, ham radio, clear-channel AM...")
        .setContexts(InteractionContextType.Guild)
        .addStringOption((option) => option.setName("signal").setDescription("Pick one, or type a category: time, aviation, ham, maritime, broadcast, local...").setRequired(true).setAutocomplete(true))
        .addStringOption((option) => option.setName("location").setDescription("Where you are (needed for VHF presets). Defaults to your /location").setMaxLength(200)),
    category: "radio",
    cooldown: 5000,
    cooldownGroup: "play",
    /**
     * @param {import("discord.js").AutocompleteInteraction} interaction
     */
    async autocomplete(interaction) {
        await interaction.respond(searchPresets(interaction.options.getFocused()).map((preset) => ({
            name: clip(`${presetLabel(preset)} — ${preset.frequency} ${preset.mode.toUpperCase()}`, 100),
            value: preset.id,
        })));
    },
    /**
     * @param {import("@utils/log")} logger
     * @param {import("discord.js").Client} client
     * @param {import("discord.js").ChatInputCommandInteraction} interaction
     */
    async execute(logger, client, interaction) {
        await runPlayCommand(interaction, async () => {
            const preset = getPreset(interaction.options.getString("signal", true));
            if (!preset) throw new UserError("Unknown preset: pick one from the list.");
            const place = await listenerPlace(interaction);
            const reply = await tune(interaction, {
                frequency: parseFrequency(preset.frequency),
                mode: preset.mode,
                place,
                // Long distance signals: a receiver close to the transmitter hears them best
                near: preset.local ? null : preset.near ?? null,
                label: preset.name,
            });
            return { ...reply, content: [preset.description, reply.content].filter(Boolean).join("\n") };
        });
    },
};
