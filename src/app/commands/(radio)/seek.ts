import type { ChatInputCommandContext } from "commandkit";
import { ApplicationCommandOptionType, InteractionContextType, MessageFlags } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import embedGenerator from "../../../utils/helpers/embedGenerator";
import { RadioSession } from "../../../utils/radio/session";
import { formatFrequency } from "../../../utils/radio/bands";
import { nowPlayingMessage, stepSession, memberVoiceChannel, UserError } from "../../../utils/radio/play";

export const settings: CommandSettings = { cooldown: 3000 };

$: SlashCommand("Move to the next station up or down the band, like a radio's seek button", { contexts: [InteractionContextType.Guild] });
export default async function seek({ interaction }: ChatInputCommandContext) {
    const direction = $param(ApplicationCommandOptionType.String, {
        description: "Up or down (default: up)",
        choices: [{ name: "Up", value: "up" }, { name: "Down", value: "down" }],
    });
    const step = $param(ApplicationCommandOptionType.Boolean, { description: "Just one channel, even if it's silent" });

    const session = interaction.guildId ? RadioSession.get(interaction.guildId) : null;
    if (!session || session.source?.type !== "sdr")
        return interaction.reply({ embeds: [embedGenerator.info("Tune a frequency first (`/tune`, `/am`, `/fm`): seeking doesn't work on internet streams.")], flags: MessageFlags.Ephemeral });
    try {
        const channel = await memberVoiceChannel(interaction);
        if (channel.id !== session.channel.id) throw new UserError(`Join ${session.channel} to control the radio.`);
    } catch (error) {
        if (!(error instanceof UserError)) throw error;
        return interaction.reply({ embeds: [embedGenerator.warning({ description: error.message })], flags: MessageFlags.Ephemeral });
    }

    const sign = direction === "down" ? -1 : 1;
    await interaction.deferReply();
    if (step) {
        try {
            await stepSession(session, sign, interaction.user.id);
        } catch (error) {
            if (!(error instanceof UserError)) throw error;
            return interaction.editReply({ embeds: [embedGenerator.warning({ description: error.message })] });
        }
        return interaction.editReply(nowPlayingMessage(session));
    }

    const result = await session.seek(sign);
    if (result.aborted) return interaction.editReply({ embeds: [embedGenerator.info("Seek interrupted.")] });
    const hint = result.found
        ? `${sign > 0 ? "⏩" : "⏪"} Found a signal on **${formatFrequency(result.frequency)}**.`
        : `${sign > 0 ? "⏩" : "⏪"} ${result.reason ?? "No signal found"}, back on ${formatFrequency(result.frequency)}.`;
    await interaction.editReply(nowPlayingMessage(session, hint));
}
