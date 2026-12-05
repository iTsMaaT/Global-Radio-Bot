const { SlashCommandBuilder, InteractionContextType } = require("discord.js");
const radioBrowser = require("@radio/radioBrowser");
const favorites = require("@radio/favorites");
const { playStation, playSaved, runPlayCommand, UserError, clip } = require("@radio/play");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * @param {import("@radio/radioBrowser").Station} station
 * @returns {string}
 */
function choiceName(station) {
    const details = [station.countrycode, station.codec && station.bitrate ? `${station.codec} ${station.bitrate}k` : station.codec].filter(Boolean).join(" · ");
    return clip(`${station.name.trim()}${details ? ` (${details})` : ""}`, 100);
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("stream")
        .setDescription("Play one of ~50 000 internet radio stations, or any stream URL")
        .setContexts(InteractionContextType.Guild)
        .addStringOption((option) => option.setName("station").setDescription("Station name (pick from the list) or a stream URL").setRequired(true).setAutocomplete(true).setMaxLength(500))
        .addStringOption((option) => option.setName("country").setDescription("Only stations from this country (2-letter code, like CA, FR, JP)").setMinLength(2).setMaxLength(2)),
    category: "radio",
    cooldown: 5000,
    cooldownGroup: "play",
    /**
     * @param {import("discord.js").AutocompleteInteraction} interaction
     */
    async autocomplete(interaction) {
        const query = interaction.options.getFocused().trim();
        if (/^https?:\/\//i.test(query)) return interaction.respond([]);
        // The user's saved streams first
        const saved = favorites.search(interaction.user.id, query, (favorite) => favorite.source.kind === "stream")
            .slice(0, 5)
            .map((favorite) => ({ name: clip(`⭐ ${favorite.name}`, 100), value: `fav:${favorite.id}` }));
        if (query.length < 2) return interaction.respond(saved);
        const countrycode = interaction.options.getString("country")?.toUpperCase();
        const stations = await radioBrowser.search({ name: query, countrycode, limit: 25 - saved.length });
        await interaction.respond([...saved, ...stations.map((station) => ({ name: choiceName(station), value: station.stationuuid }))]);
    },
    /**
     * @param {import("@utils/log")} logger
     * @param {import("discord.js").Client} client
     * @param {import("discord.js").ChatInputCommandInteraction} interaction
     */
    async execute(logger, client, interaction) {
        await runPlayCommand(interaction, async () => {
            const input = interaction.options.getString("station", true).trim();
            const countrycode = interaction.options.getString("country")?.toUpperCase();

            if (/^fav:\d+$/.test(input)) {
                const favorite = favorites.find(interaction.user.id, input.slice(4));
                if (!favorite) throw new UserError("That favorite doesn't exist anymore.");
                return playSaved(interaction, favorite.source);
            }

            if (/^https?:\/\//i.test(input)) {
                let url;
                try {
                    url = new URL(input);
                } catch {
                    throw new UserError("That URL isn't valid.");
                }
                const station = { stationuuid: "", name: url.hostname, url: url.toString(), url_resolved: url.toString(), homepage: "", favicon: "", tags: "", country: "", countrycode: "", state: "", language: "", votes: 0, clickcount: 0, codec: "", bitrate: 0, hls: 0, lastcheckok: 1, geo_lat: null, geo_long: null };
                return playStation(interaction, station, { note: "Custom stream URL." });
            }

            const station = UUID.test(input)
                ? await radioBrowser.byUuid(input)
                : (await radioBrowser.search({ name: input, countrycode, limit: 1 }))[0];
            if (!station) throw new UserError(`No station called **${input}**${countrycode ? ` in ${countrycode}` : ""}. Try \`/stations search\`.`);
            return playStation(interaction, station);
        });
    },
};
