import type { ChatInputCommandContext } from "commandkit";
import { InteractionContextType, MessageFlags } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import embedGenerator from "../../../utils/helpers/embedGenerator";
import { RadioSession } from "../../../utils/radio/session";

export const settings: CommandSettings = { cooldown: 2000 };

$: SlashCommand("Stop the radio and leave the voice channel", { contexts: [InteractionContextType.Guild] });
export default async function stop({ interaction }: ChatInputCommandContext) {
    if (!interaction.inCachedGuild()) return;
    const session = RadioSession.get(interaction.guildId);
    if (!session) return interaction.reply({ embeds: [embedGenerator.info("I'm not in a voice channel.")], flags: MessageFlags.Ephemeral });
    const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
    const othersListening = session.channel.members.some((other) => !other.user.bot && other.id !== interaction.user.id);
    if (member?.voice.channelId !== session.channel.id && othersListening)
        return interaction.reply({ embeds: [embedGenerator.warning(`Join ${session.channel} to stop the radio.`)], flags: MessageFlags.Ephemeral });
    session.destroy();
    await interaction.reply({ embeds: [embedGenerator.info({ description: "⏹️ Stopped." })] });
}
