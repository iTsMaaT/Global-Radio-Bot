import type { ChatInputCommandContext } from "commandkit";
import { InteractionContextType, MessageFlags } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import embedGenerator from "../../../utils/helpers/embedGenerator";
import { RadioSession } from "../../../utils/radio/session";
import { nowPlayingMessage } from "../../../utils/radio/play";

export const settings: CommandSettings = { cooldown: 2000 };

$: SlashCommand("What's playing: frequency, receiver, signal strength, song title...", { contexts: [InteractionContextType.Guild] });
export default async function nowplaying({ interaction }: ChatInputCommandContext) {
    const session = interaction.guildId ? RadioSession.get(interaction.guildId) : null;
    if (!session?.source) return interaction.reply({ embeds: [embedGenerator.info("Nothing is playing. Try /fm, /am, /tune, /stream or /preset.")], flags: MessageFlags.Ephemeral });
    await interaction.reply(nowPlayingMessage(session));
}
