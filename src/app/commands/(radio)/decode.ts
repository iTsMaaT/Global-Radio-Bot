import type { ChatInputCommandContext } from "commandkit";
import { ApplicationCommandOptionType, InteractionContextType, MessageFlags, PermissionFlagsBits } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import embedGenerator from "../../../utils/helpers/embedGenerator";
import config from "../../../utils/config/configUtils";
import { parseFrequency, formatFrequency } from "../../../utils/radio/bands";
import { DECODERS, tuning } from "../../../utils/radio/decoders";
import { DecodeSession } from "../../../utils/radio/decodeSession";
import { solarElevation } from "../../../utils/radio/sun";
import * as capabilities from "../../../utils/radio/capabilities";
import { listenerPlace, pickReceivers, runPlayCommand, UserError } from "../../../utils/radio/play";

export const settings: CommandSettings = { cooldown: 10000, cooldownGroup: "play" };

/** The decode section of the config, with defaults */
function decodeConfig(): { disabled: string[], defaultMinutes: number, maxMinutes: number, maxSessions: number } {
    const section = config.get("radio")?.decode ?? {};
    return {
        disabled: section.disabled ?? [],
        defaultMinutes: section.defaultMinutes ?? 5,
        maxMinutes: section.maxMinutes ?? 30,
        maxSessions: section.maxSessions ?? 3,
    };
}

$: SlashCommand("Show what digital signals say: FT8, APRS, ships (AIS), NAVTEX, Morse, SSTV pictures, weather fax...", { contexts: [InteractionContextType.Guild] });
export default function decode() {}

$: SubCommand("Start decoding (no voice channel needed)");
export async function start({ interaction }: ChatInputCommandContext) {
    const mode = $param(ApplicationCommandOptionType.String, {
        description: "What to decode",
        required: true,
        choices: Object.values(DECODERS).map((decoder) => ({ name: decoder.name, value: decoder.id })),
    });
    const frequency = $param(ApplicationCommandOptionType.String, { description: "Default: the usual frequency for that mode (day or night where you are)", max_length: 20 });
    const minutes = $param(ApplicationCommandOptionType.Integer, { description: "How long (default 5, weather fax 20)", min_value: 1, max_value: 120 });
    const location = $param(ApplicationCommandOptionType.String, { description: "Where you are, to use a receiver near you. Defaults to your /location", max_length: 200 });

    const guildId = interaction.guildId;
    if (!guildId) return;
    const options = decodeConfig();
    const running = DecodeSession.get(guildId);
    const decoder = DECODERS[mode];
    if (!decoder) return interaction.reply({ embeds: [embedGenerator.warning("Unknown mode.")], flags: MessageFlags.Ephemeral });
    if (options.disabled.includes(decoder.id))
        return interaction.reply({ embeds: [embedGenerator.warning(`${decoder.name} decoding is turned off on this bot.`)], flags: MessageFlags.Ephemeral });
    if (running)
        return interaction.reply({ embeds: [embedGenerator.warning({ description: `Already decoding **${running.decoder.name}** here: \`/decode stop\` first.` })], flags: MessageFlags.Ephemeral });
    if (DecodeSession.count() >= options.maxSessions)
        return interaction.reply({ embeds: [embedGenerator.warning("Too many decodes are running right now (receivers are shared, the bot keeps it light). Try again in a few minutes.")], flags: MessageFlags.Ephemeral });

    await runPlayCommand(interaction, async () => {
        const place = await listenerPlace(interaction, location);
        const context = {
            day: place ? solarElevation(new Date(), place.lat, place.lon) > -6 : true,
            americas: place ? place.lon < -30 : false,
        };
        const input = frequency;
        const hz = input ? parseFrequency(input) : decoder.frequency?.(context) ?? null;
        if (input && !hz) throw new UserError(`I don't understand the frequency **${input}**. Try \`7074 kHz\` or \`144.8 MHz\`.`);
        if (!hz) throw new UserError(`${decoder.name} needs a \`frequency\`: the exact frequency of the signal to decode.`);
        const duration = Math.min(options.maxMinutes, minutes ?? (decoder.id === "fax" ? Math.max(20, options.defaultMinutes) : options.defaultMinutes));

        const { dial, mode: dialMode } = tuning(decoder, hz);
        const { local, range } = await pickReceivers({ frequency: dial, mode: dialMode, place, requires: [decoder.mod] });
        if (!local.length) {
            const known = capabilities.count(decoder.mod);
            throw new UserError(`No public receiver${range !== null ? ` within ${range} km of you` : ""} covers ${formatFrequency(hz)} with a ${decoder.name} decoder right now.${known ? "" : " (The bot learns which receivers have which decoders as it connects to them, so this gets better with use.)"}`);
        }

        if (DecodeSession.get(guildId)) throw new UserError("Something else started decoding here in the meantime.");
        const session = new DecodeSession({
            guildId,
            decoder,
            frequency: hz,
            dial,
            mode: dialMode,
            candidates: local,
            minutes: duration,
            userId: interaction.user.id,
            textChannel: interaction.channel?.isSendable() ? interaction.channel : null,
        });
        try {
            await session.start();
        } catch (error) {
            throw new UserError(`No receiver could decode ${decoder.name} on ${formatFrequency(hz)}: ${error.message}.`);
        }
        return session.render();
    });

    // The reply is the live message
    const session = DecodeSession.get(guildId);
    if (session && !session.message) session.attach(await interaction.fetchReply());
}

$: SubCommand("Stop decoding");
export async function stop({ interaction }: ChatInputCommandContext) {
    const running = interaction.guildId ? DecodeSession.get(interaction.guildId) : null;
    if (!running) return interaction.reply({ embeds: [embedGenerator.info("Nothing is being decoded here.")], flags: MessageFlags.Ephemeral });
    if (running.userId !== interaction.user.id && !interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages))
        return interaction.reply({ embeds: [embedGenerator.warning("Only the person who started it (or a moderator) can stop it.")], flags: MessageFlags.Ephemeral });
    running.stop(`stopped by ${interaction.user.username}`);
    await interaction.reply({ embeds: [embedGenerator.info({ description: `⏹️ Stopped decoding ${running.decoder.name}.` })] });
}
