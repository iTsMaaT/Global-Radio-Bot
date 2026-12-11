import type { ChatInputCommandContext } from "commandkit";
import { ApplicationCommandOptionType, InteractionContextType, MessageFlags } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import embedGenerator from "../../../utils/helpers/embedGenerator";
import config from "../../../utils/config/configUtils";
import { RadioSession } from "../../../utils/radio/session";

export const settings: CommandSettings = { cooldown: 1000 };

$: SlashCommand("Show or change the radio volume", { contexts: [InteractionContextType.Guild] });
export default async function volume({ interaction }: ChatInputCommandContext) {
    const percent = $param(ApplicationCommandOptionType.Integer, { description: "0 to 200 (100 = normal)", min_value: 0, max_value: 200 });

    if (!interaction.inCachedGuild()) return;
    const session = RadioSession.get(interaction.guildId);
    if (!session) return interaction.reply({ embeds: [embedGenerator.info("I'm not playing anything.")], flags: MessageFlags.Ephemeral });
    if (percent === undefined) return interaction.reply({ embeds: [embedGenerator.info(`🔊 Volume: ${session.volume}%`)], flags: MessageFlags.Ephemeral });
    const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
    if (member?.voice.channelId !== session.channel.id) return interaction.reply({ embeds: [embedGenerator.warning(`Join ${session.channel} to change the volume.`)], flags: MessageFlags.Ephemeral });
    const level = Math.min(percent, config.get("radio")?.maxVolume ?? 200);
    session.setVolume(level);
    await interaction.reply({ embeds: [embedGenerator.success(`🔊 Volume set to ${level}%`)] });
}
