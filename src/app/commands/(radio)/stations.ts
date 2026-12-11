import type { ChatInputCommandContext } from "commandkit";
import { ApplicationCommandOptionType, InteractionContextType, ActionRowBuilder, StringSelectMenuBuilder, type InteractionEditReplyOptions } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import embedGenerator from "../../../utils/helpers/embedGenerator";
import * as radioBrowser from "../../../utils/radio/radioBrowser";
import { shortLabel } from "../../../utils/radio/geo";
import { listenerPlace, runPlayCommand, UserError, clip } from "../../../utils/radio/play";

export const settings: CommandSettings = { cooldown: 4000 };

/**
 * Embed + select menu listing stations; picking one plays it (see utils/radio/components.ts).
 * @param title
 * @param list
 */
function stationList(title: string, list: (radioBrowser.Station & { distance?: number | null })[]): InteractionEditReplyOptions {
    const lines = list.map((station, i) => {
        const where = station.distance != null ? `${Math.round(station.distance)} km` : [station.state, station.countrycode].filter(Boolean).join(", ");
        const tags = station.tags ? ` · ${clip(station.tags.split(",").slice(0, 3).join(", "), 40)}` : "";
        return clip(`**${i + 1}.** ${station.name.trim()}${where ? ` — ${where}` : ""}${tags}`, 160);
    });
    const menu = new StringSelectMenuBuilder()
        .setCustomId("radio:station")
        .setPlaceholder("Pick a station to play")
        .addOptions(list.map((station, i) => ({
            label: clip(`${i + 1}. ${station.name.trim()}`, 100),
            description: clip([station.countrycode, station.codec, station.bitrate ? `${station.bitrate} kbps` : null].filter(Boolean).join(" · ") || "Internet radio", 100),
            value: station.stationuuid,
        })));
    return {
        embeds: [embedGenerator.info({ title: clip(title, 256), description: lines.join("\n").slice(0, 4096) }).setFooter({ text: "Station data from radio-browser.info" })],
        components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)],
    };
}

$: SlashCommand("Find internet radio stations", { contexts: [InteractionContextType.Guild] });
export default function stations() {}

$: SubCommand("Stations around a place");
export async function nearby({ interaction }: ChatInputCommandContext) {
    const location = $param(ApplicationCommandOptionType.String, { description: "City, \"lat, lon\" or grid. Defaults to your /location", max_length: 200 });
    const name = $param(ApplicationCommandOptionType.String, { description: "Only names containing this", max_length: 100 });
    const radius = $param(ApplicationCommandOptionType.Integer, { description: "Search radius in km (default 100)", min_value: 5, max_value: 1000 });

    await runPlayCommand(interaction, async () => {
        const place = await listenerPlace(interaction, location);
        if (!place) throw new UserError("Where? Give a `location`, or save yours with `/location set`.");
        const found = await radioBrowser.nearby(place, { radiusKm: radius, name, limit: 20 });
        if (!found.length) throw new UserError(`No stations with a known location around ${shortLabel(place.label)}. Try a bigger \`radius\`, or \`/stations search\` with your country.`);
        return stationList(`📍 Stations near ${shortLabel(place.label)}`, found);
    });
}

$: SubCommand("Search by name, genre, country or language");
export async function search({ interaction }: ChatInputCommandContext) {
    const name = $param(ApplicationCommandOptionType.String, { description: "Station name contains...", max_length: 100 });
    const genre = $param(ApplicationCommandOptionType.String, { description: "Tag, like jazz, news, classical, talk", max_length: 50 });
    const country = $param(ApplicationCommandOptionType.String, { description: "2-letter country code, like CA, FR, JP", min_length: 2, max_length: 2 });
    const language = $param(ApplicationCommandOptionType.String, { description: "Like english, french, japanese", max_length: 30 });

    await runPlayCommand(interaction, async () => {
        const tag = genre?.toLowerCase();
        const countrycode = country?.toUpperCase();
        const lang = language?.toLowerCase();
        if (!name && !tag && !countrycode && !lang) throw new UserError("Give at least one of `name`, `genre`, `country` or `language`.");
        const found = await radioBrowser.search({ name, tag, countrycode, language: lang, limit: 20 });
        if (!found.length) throw new UserError("No stations match that.");
        const criteria = [name && `"${name}"`, tag, countrycode, lang].filter(Boolean).join(", ");
        return stationList(`🔎 Stations: ${criteria}`, found);
    });
}
