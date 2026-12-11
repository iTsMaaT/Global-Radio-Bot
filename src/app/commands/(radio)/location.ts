import type { ChatInputCommandContext } from "commandkit";
import { ApplicationCommandOptionType, MessageFlags, type APIEmbed, type EmbedBuilder } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import embedGenerator from "../../../utils/helpers/embedGenerator";
import logger from "../../../utils/log";
import * as userStore from "../../../utils/radio/userStore";
import { resolvePlace, shortLabel, type Place } from "../../../utils/radio/geo";

export const settings: CommandSettings = { cooldown: 3000 };

// Works in DMs too: no contexts restriction
$: SlashCommand("Your location, used to pick receivers and stations near you (only you can see it)");
export default async function location({ interaction }: ChatInputCommandContext) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
}

/** Every subcommand answers in the ephemeral reply deferred above */
function answer(interaction: ChatInputCommandContext["interaction"], embed: EmbedBuilder | APIEmbed) {
    return interaction.editReply({ embeds: [embed] });
}

$: SubCommand("Save your location");
export async function set({ interaction }: ChatInputCommandContext) {
    const place = $param(ApplicationCommandOptionType.String, {
        description: "City (\"Montreal\"), coordinates (\"45.5, -73.6\") or grid locator (\"FN35\")",
        required: true,
        max_length: 200,
    });

    let found: Place | null;
    try {
        found = await resolvePlace(place);
    } catch (error) {
        logger.warning(`Geocoding "${place}" failed: ${error.message}`);
        return answer(interaction, embedGenerator.error("The location service is unavailable right now. Try coordinates, like `45.50, -73.57`."));
    }
    if (!found) return answer(interaction, embedGenerator.warning({ description: `I couldn't find **${place}**. Try a bigger city nearby, coordinates or a grid locator.` }));
    userStore.setLocation(interaction.user.id, found);
    return answer(interaction, embedGenerator.success({
        title: "📍 Location saved",
        description: `**${shortLabel(found.label)}** (${found.lat.toFixed(2)}, ${found.lon.toFixed(2)})\nUsed by /fm, /am, /tune, /preset, /stations nearby and /receivers. Tip: a nearby city is precise enough.`,
    }));
}

$: SubCommand("Show your saved location");
export async function show({ interaction }: ChatInputCommandContext) {
    const place = userStore.getLocation(interaction.user.id);
    if (!place) return answer(interaction, embedGenerator.info("You haven't saved a location. Use `/location set`."));
    return answer(interaction, embedGenerator.info({ title: "📍 Your location", description: `**${shortLabel(place.label)}** (${place.lat.toFixed(2)}, ${place.lon.toFixed(2)})` }));
}

$: SubCommand("Forget your location");
export async function clear({ interaction }: ChatInputCommandContext) {
    return answer(interaction, userStore.clearLocation(interaction.user.id)
        ? embedGenerator.success("Location forgotten.")
        : embedGenerator.info("You didn't have a saved location."));
}
