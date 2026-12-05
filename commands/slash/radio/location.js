const { SlashCommandBuilder, MessageFlags } = require("discord.js");
const embedGenerator = require("@utils/helpers/embedGenerator");
const userStore = require("@radio/userStore");
const { resolvePlace, shortLabel } = require("@radio/geo");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("location")
        .setDescription("Your location, used to pick receivers and stations near you (only you can see it)")
        .addSubcommand((sub) => sub
            .setName("set")
            .setDescription("Save your location")
            .addStringOption((option) => option.setName("place").setDescription("City (\"Montreal\"), coordinates (\"45.5, -73.6\") or grid locator (\"FN35\")").setRequired(true).setMaxLength(200)))
        .addSubcommand((sub) => sub.setName("show").setDescription("Show your saved location"))
        .addSubcommand((sub) => sub.setName("clear").setDescription("Forget your location")),
    category: "radio",
    cooldown: 3000,
    guildOnly: false,
    /**
     * @param {import("@utils/log")} logger
     * @param {import("discord.js").Client} client
     * @param {import("discord.js").ChatInputCommandInteraction} interaction
     */
    async execute(logger, client, interaction) {
        const reply = (embed) => interaction.editReply({ embeds: [embed] });
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        switch (interaction.options.getSubcommand()) {
            case "set": {
                const text = interaction.options.getString("place", true);
                let place;
                try {
                    place = await resolvePlace(text);
                } catch (error) {
                    logger.warning(`Geocoding "${text}" failed: ${error.message}`);
                    return reply(embedGenerator.error("The location service is unavailable right now. Try coordinates, like `45.50, -73.57`."));
                }
                if (!place) return reply(embedGenerator.warning({ description: `I couldn't find **${text}**. Try a bigger city nearby, coordinates or a grid locator.` }));
                userStore.setLocation(interaction.user.id, place);
                return reply(embedGenerator.success({
                    title: "📍 Location saved",
                    description: `**${shortLabel(place.label)}** (${place.lat.toFixed(2)}, ${place.lon.toFixed(2)})\nUsed by /fm, /am, /tune, /preset, /stations nearby and /receivers. Tip: a nearby city is precise enough.`,
                }));
            }
            case "show": {
                const place = userStore.getLocation(interaction.user.id);
                if (!place) return reply(embedGenerator.info("You haven't saved a location. Use `/location set`."));
                return reply(embedGenerator.info({ title: "📍 Your location", description: `**${shortLabel(place.label)}** (${place.lat.toFixed(2)}, ${place.lon.toFixed(2)})` }));
            }
            case "clear":
                return reply(userStore.clearLocation(interaction.user.id)
                    ? embedGenerator.success("Location forgotten.")
                    : embedGenerator.info("You didn't have a saved location."));
        }
    },
};
