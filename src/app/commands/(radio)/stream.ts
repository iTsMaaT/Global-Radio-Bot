import type { ChatInputCommandContext } from "commandkit";
import { ApplicationCommandOptionType, InteractionContextType } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import { choices } from "../../../utils/autocomplete";
import * as radioBrowser from "../../../utils/radio/radioBrowser";
import * as favorites from "../../../utils/radio/favorites";
import { playStation, playSaved, runPlayCommand, UserError, clip } from "../../../utils/radio/play";

export const settings: CommandSettings = { cooldown: 5000, cooldownGroup: "play" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function choiceName(station: radioBrowser.Station): string {
    const details = [station.countrycode, station.codec && station.bitrate ? `${station.codec} ${station.bitrate}k` : station.codec].filter(Boolean).join(" · ");
    return clip(`${station.name.trim()}${details ? ` (${details})` : ""}`, 100);
}

const streamChoices = choices(async (ctx) => {
    const query = ctx.interaction.options.getFocused().trim();
    if (/^https?:\/\//i.test(query)) return [];
    // The user's saved streams first
    const saved = favorites.search(ctx.interaction.user.id, query, (favorite) => favorite.source.kind === "stream")
        .slice(0, 5)
        .map((favorite) => ({ name: clip(`⭐ ${favorite.name}`, 100), value: `fav:${favorite.id}` }));
    if (query.length < 2) return saved;
    const countrycode = ctx.interaction.options.getString("country")?.toUpperCase();
    const stations = await radioBrowser.search({ name: query, countrycode, limit: 25 - saved.length });
    return [...saved, ...stations.map((found) => ({ name: choiceName(found), value: found.stationuuid }))];
});

$: SlashCommand("Play one of ~50 000 internet radio stations, or any stream URL", { contexts: [InteractionContextType.Guild] });
export default async function stream({ interaction }: ChatInputCommandContext) {
    const station = $param(ApplicationCommandOptionType.String, {
        description: "Station name (pick from the list) or a stream URL",
        required: true,
        max_length: 500,
        autocomplete: streamChoices,
    });
    const country = $param(ApplicationCommandOptionType.String, { description: "Only stations from this country (2-letter code, like CA, FR, JP)", min_length: 2, max_length: 2 });

    await runPlayCommand(interaction, async () => {
        const input = station.trim();
        const countrycode = country?.toUpperCase();

        if (/^fav:\d+$/.test(input)) {
            const favorite = favorites.find(interaction.user.id, input.slice(4));
            if (!favorite) throw new UserError("That favorite doesn't exist anymore.");
            return playSaved(interaction, favorite.source);
        }

        if (/^https?:\/\//i.test(input)) {
            let url: URL;
            try {
                url = new URL(input);
            } catch {
                throw new UserError("That URL isn't valid.");
            }
            const custom = { stationuuid: "", name: url.hostname, url: url.toString(), url_resolved: url.toString(), homepage: "", favicon: "", tags: "", country: "", countrycode: "", state: "", language: "", votes: 0, clickcount: 0, codec: "", bitrate: 0, hls: 0, lastcheckok: 1, geo_lat: null, geo_long: null };
            return playStation(interaction, custom, { note: "Custom stream URL." });
        }

        const found = UUID.test(input)
            ? await radioBrowser.byUuid(input)
            : (await radioBrowser.search({ name: input, countrycode, limit: 1 }))[0];
        if (!found) throw new UserError(`No station called **${input}**${countrycode ? ` in ${countrycode}` : ""}. Try \`/stations search\`.`);
        return playStation(interaction, found);
    });
}
