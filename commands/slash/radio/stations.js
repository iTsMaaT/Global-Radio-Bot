const { SlashCommandBuilder, InteractionContextType, ActionRowBuilder, StringSelectMenuBuilder } = require("discord.js");
const embedGenerator = require("@utils/helpers/embedGenerator");
const radioBrowser = require("@radio/radioBrowser");
const { shortLabel } = require("@radio/geo");
const { listenerPlace, runPlayCommand, UserError, clip } = require("@radio/play");

/**
 * Embed + select menu listing stations; picking one plays it (see utils/radio/components.js).
 * @param {string} title
 * @param {(import("@radio/radioBrowser").Station & { distance?: number })[]} stations
 * @returns {import("discord.js").InteractionEditReplyOptions}
 */
function stationList(title, stations) {
    const lines = stations.map((station, i) => {
        const where = station.distance !== undefined ? `${Math.round(station.distance)} km` : [station.state, station.countrycode].filter(Boolean).join(", ");
        const tags = station.tags ? ` · ${clip(station.tags.split(",").slice(0, 3).join(", "), 40)}` : "";
        return clip(`**${i + 1}.** ${station.name.trim()}${where ? ` — ${where}` : ""}${tags}`, 160);
    });
    const menu = new StringSelectMenuBuilder()
        .setCustomId("radio:station")
        .setPlaceholder("Pick a station to play")
        .addOptions(stations.map((station, i) => ({
            label: clip(`${i + 1}. ${station.name.trim()}`, 100),
            description: clip([station.countrycode, station.codec, station.bitrate ? `${station.bitrate} kbps` : null].filter(Boolean).join(" · ") || "Internet radio", 100),
            value: station.stationuuid,
        })));
    return {
        embeds: [embedGenerator.info({ title: clip(title, 256), description: lines.join("\n").slice(0, 4096) }).setFooter({ text: "Station data from radio-browser.info" })],
        components: [new ActionRowBuilder().addComponents(menu)],
    };
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("stations")
        .setDescription("Find internet radio stations")
        .setContexts(InteractionContextType.Guild)
        .addSubcommand((sub) => sub
            .setName("nearby")
            .setDescription("Stations around a place")
            .addStringOption((option) => option.setName("location").setDescription("City, \"lat, lon\" or grid. Defaults to your /location").setMaxLength(200))
            .addStringOption((option) => option.setName("name").setDescription("Only names containing this").setMaxLength(100))
            .addIntegerOption((option) => option.setName("radius").setDescription("Search radius in km (default 100)").setMinValue(5).setMaxValue(1000)))
        .addSubcommand((sub) => sub
            .setName("search")
            .setDescription("Search by name, genre, country or language")
            .addStringOption((option) => option.setName("name").setDescription("Station name contains...").setMaxLength(100))
            .addStringOption((option) => option.setName("genre").setDescription("Tag, like jazz, news, classical, talk").setMaxLength(50))
            .addStringOption((option) => option.setName("country").setDescription("2-letter country code, like CA, FR, JP").setMinLength(2).setMaxLength(2))
            .addStringOption((option) => option.setName("language").setDescription("Like english, french, japanese").setMaxLength(30))),
    category: "radio",
    cooldown: 4000,
    /**
     * @param {import("@utils/log")} logger
     * @param {import("discord.js").Client} client
     * @param {import("discord.js").ChatInputCommandInteraction} interaction
     */
    async execute(logger, client, interaction) {
        await runPlayCommand(interaction, async () => {
            if (interaction.options.getSubcommand() === "nearby") {
                const place = await listenerPlace(interaction);
                if (!place) throw new UserError("Where? Give a `location`, or save yours with `/location set`.");
                const radiusKm = interaction.options.getInteger("radius") ?? undefined;
                const stations = await radioBrowser.nearby(place, { radiusKm, name: interaction.options.getString("name") ?? undefined, limit: 20 });
                if (!stations.length) throw new UserError(`No stations with a known location around ${shortLabel(place.label)}. Try a bigger \`radius\`, or \`/stations search\` with your country.`);
                return stationList(`📍 Stations near ${shortLabel(place.label)}`, stations);
            }

            const name = interaction.options.getString("name") ?? undefined;
            const tag = interaction.options.getString("genre")?.toLowerCase() ?? undefined;
            const countrycode = interaction.options.getString("country")?.toUpperCase() ?? undefined;
            const language = interaction.options.getString("language")?.toLowerCase() ?? undefined;
            if (!name && !tag && !countrycode && !language) throw new UserError("Give at least one of `name`, `genre`, `country` or `language`.");
            const stations = await radioBrowser.search({ name, tag, countrycode, language, limit: 20 });
            if (!stations.length) throw new UserError("No stations match that.");
            const criteria = [name && `"${name}"`, tag, countrycode, language].filter(Boolean).join(", ");
            return stationList(`🔎 Stations: ${criteria}`, stations);
        });
    },
};
