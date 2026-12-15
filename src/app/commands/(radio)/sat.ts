import type { ChatInputCommandContext } from "commandkit";
import { ApplicationCommandOptionType, AttachmentBuilder, EmbedBuilder, InteractionContextType } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import embedGenerator from "../../../utils/helpers/embedGenerator";
import { choices } from "../../../utils/autocomplete";
import * as satnogs from "../../../utils/radio/satnogs";
import { formatFrequency } from "../../../utils/radio/bands";
import { listenerPlace, UserError, clip } from "../../../utils/radio/play";

export const settings: CommandSettings = { cooldown: 10000 };

// Discord shows up to 4 pictures of embeds sharing a URL as one gallery
const MAX_PICTURES = 4;
// Recordings tried when the best one is too big to attach or doesn't download
const MAX_RECORDING_TRIES = 3;

/**
 * Autocomplete of the known satellites; any NORAD catalog number also works.
 * @param picturesOnly
 */
const satelliteChoices = (picturesOnly: boolean) => choices((ctx) => satnogs.searchSatellites(ctx.interaction.options.getFocused(), picturesOnly)
    .map((satellite) => ({ name: clip(`${satellite.name} · ${satellite.about}`, 100), value: String(satellite.norad) })));
const anySatellite = satelliteChoices(false);
const pictureSatellite = satelliteChoices(true);

/**
 * Runs a deferred subcommand, turning UserErrors into a warning reply.
 * @param interaction
 * @param run
 */
async function answer(interaction: ChatInputCommandContext["interaction"], run: () => Promise<import("discord.js").InteractionEditReplyOptions>) {
    await interaction.deferReply();
    try {
        await interaction.editReply(await run());
    } catch (error) {
        if (!(error instanceof UserError)) throw error;
        await interaction.editReply({ embeds: [embedGenerator.warning({ description: error.message })] });
    }
}

/**
 * "ISS-2026-12-15-2039.ogg"
 * @param name
 * @param observation
 */
function fileName(name: string, observation: satnogs.Observation): string {
    const when = observation.start.slice(0, 16).replace("T", "-").replace(":", "");
    return `${name.replace(/\(.*?\)/g, "").trim().replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "satellite"}-${when}.ogg`;
}

/**
 * Embed describing a pass recording.
 * @param name
 * @param observation
 * @param distance km from the listener to the ground station
 * @param note
 */
function recordingEmbed(name: string, observation: satnogs.Observation, distance: number | null, note: string): EmbedBuilder {
    const start = Math.floor(Date.parse(observation.start) / 1000);
    const end = Math.floor(Date.parse(observation.end) / 1000);
    const downlink = [
        observation.observation_frequency ? formatFrequency(observation.observation_frequency) : null,
        observation.transmitter_mode,
        observation.transmitter_description,
    ].filter(Boolean).join(" · ");
    const found = satnogs.pictures(observation);
    const embed = embedGenerator.success({ title: clip(`🛰️ ${name}`, 256), description: note })
        .setURL(satnogs.observationUrl(observation))
        .addFields(
            { name: "Ground station", value: clip(`[${observation.station_name}](${satnogs.stationUrl(observation)})${distance !== null ? ` · ${Math.round(distance)} km away` : ""}`, 1024), inline: true },
            { name: "Pass", value: `<t:${start}:R>, <t:${start}:t>–<t:${end}:t>${observation.max_altitude !== null ? ` · up to ${Math.round(observation.max_altitude)}°` : ""}`, inline: true },
        );
    if (downlink) embed.addFields({ name: "Downlink", value: clip(downlink, 1024) });
    if (found.length) embed.addFields({ name: "Decoded", value: clip(found.slice(0, 5).map((url, index) => `[picture ${index + 1}](${url})`).join(" · "), 1024) });
    // A decoded picture (SSTV...) says more than the waterfall
    const image = found[0] ?? observation.waterfall;
    if (image) embed.setImage(image);
    return embed.setFooter({ text: "Recorded by a SatNOGS ground station (network.satnogs.org), run by volunteers" });
}

/**
 * @param input
 */
function satelliteFrom(input: string): satnogs.Satellite {
    const satellite = satnogs.findSatellite(input);
    if (!satellite) throw new UserError(`I don't know **${clip(input, 100)}**. Pick a satellite from the list, or give its NORAD catalog number (the ISS is 25544).`);
    return satellite;
}

$: SlashCommand("Satellite pass recordings and pictures from SatNOGS ground stations, posted in the chat", { contexts: [InteractionContextType.Guild] });
export default function sat() {}

$: SubCommand("Post the latest recording of a satellite pass, as an audio file");
export async function listen({ interaction }: ChatInputCommandContext) {
    const satellite = $param(ApplicationCommandOptionType.String, {
        description: "Satellite (pick from the list) or NORAD catalog number",
        required: true,
        max_length: 100,
        autocomplete: anySatellite,
    });
    const location = $param(ApplicationCommandOptionType.String, { description: "Prefer a ground station near this place (default: your saved location)", max_length: 200 });

    await answer(interaction, async () => {
        const found = satelliteFrom(satellite);
        const place = await listenerPlace(interaction, location);
        const list = await satnogs.recordings(found.norad, place).catch(() => {
            throw new UserError("SatNOGS isn't answering right now. Try again in a few minutes.");
        });
        if (!list.length)
            throw new UserError(`SatNOGS has no recent recording of **${found.name}** with a signal in it. Try another satellite, like the ISS or SO-50.`);

        // The best recording that fits in an attachment here
        const limit = interaction.attachmentSizeLimit;
        let tooBig = 0;
        for (const observation of list.slice(0, MAX_RECORDING_TRIES)) {
            const result = await satnogs.download(observation.payload!, limit).catch(() => null);
            if (!result) continue;
            if ("tooBig" in result) {
                tooBig++;
                continue;
            }
            const name = satnogs.displayName(found, observation);
            return {
                embeds: [recordingEmbed(name, observation, satnogs.stationDistance(observation, place), "Recording of a pass that already happened, not live. Press play on the file.")],
                files: [new AttachmentBuilder(result.data, { name: fileName(name, observation), description: `${name} pass recording` })],
            };
        }
        // Nothing could be attached: a link to the best one
        const best = list[0];
        if (!tooBig) throw new UserError(`The recordings of **${found.name}** couldn't be downloaded from SatNOGS right now. Try again in a few minutes.`);
        const name = satnogs.displayName(found, best);
        return { embeds: [recordingEmbed(name, best, satnogs.stationDistance(best, place), `The recording is too big to attach here: [listen to it on SatNOGS](${best.payload}).`)] };
    });
}

$: SubCommand("Post the latest pictures a ground station decoded (Meteor weather pictures, ISS SSTV)");
export async function pictures({ interaction }: ChatInputCommandContext) {
    const satellite = $param(ApplicationCommandOptionType.String, {
        description: "Satellite (pick from the list) or NORAD catalog number",
        required: true,
        max_length: 100,
        autocomplete: pictureSatellite,
    });

    await answer(interaction, async () => {
        const found = satelliteFrom(satellite);
        const latest = await satnogs.latestPictures(found.norad).catch(() => {
            throw new UserError("SatNOGS isn't answering right now. Try again in a few minutes.");
        });
        if (!latest)
            throw new UserError(`No recent pass of **${found.name}** came with decoded pictures. Weather pictures come from Meteor-M N2-3 and N2-4, and the ISS only sends SSTV during special events.`);

        const { observation } = latest;
        const link = satnogs.observationUrl(observation);
        const name = satnogs.displayName(found, observation);
        const start = Math.floor(Date.parse(observation.start) / 1000);
        const shown = latest.pictures.slice(0, MAX_PICTURES);
        const more = latest.pictures.length - shown.length;
        const head = embedGenerator.success({
            title: clip(`🛰️ ${name}`, 256),
            description: [
                `Pass of <t:${start}:f> (<t:${start}:R>), received by [${observation.station_name}](${satnogs.stationUrl(observation)}).`,
                observation.observation_frequency ? `Downlink: ${formatFrequency(observation.observation_frequency)}${observation.transmitter_mode ? ` ${observation.transmitter_mode}` : ""}.` : null,
                more > 0 ? `[${more} more picture${more > 1 ? "s" : ""} on SatNOGS](${link}).` : null,
            ].filter(Boolean).join("\n"),
        }).setURL(link).setImage(shown[0]).setFooter({ text: "Decoded by a SatNOGS ground station (network.satnogs.org), run by volunteers" });
        const rest = shown.slice(1).map((url) => new EmbedBuilder().setURL(link).setImage(url));
        return { embeds: [head, ...rest] };
    });
}
