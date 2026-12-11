import type { ChatInputCommandContext } from "commandkit";
import { InteractionContextType, MessageFlags, ActionRowBuilder, StringSelectMenuBuilder } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import embedGenerator from "../../../utils/helpers/embedGenerator";
import * as historyStore from "../../../utils/radio/history";
import { clip } from "../../../utils/radio/play";

export const settings: CommandSettings = { cooldown: 3000 };

$: SlashCommand("What this server listened to recently (pick one to play it again)", { contexts: [InteractionContextType.Guild] });
export default async function history({ interaction }: ChatInputCommandContext) {
    if (!interaction.guildId) return;
    const entries = historyStore.recent(interaction.guildId, 25);
    if (!entries.length) return interaction.reply({ embeds: [embedGenerator.info("Nothing played on this server yet.")], flags: MessageFlags.Ephemeral });

    const embed = embedGenerator.info({
        title: "🕘 Recently played",
        description: clip(entries.slice(0, 15).map((entry) => `<t:${Math.floor(entry.playedAt / 1000)}:R> · ${entry.title} · <@${entry.userId}>`).join("\n"), 4096),
    }).setFooter({ text: "Pick one below to play it again" });
    const menu = new StringSelectMenuBuilder()
        .setCustomId("radio:history")
        .setPlaceholder("Play it again...")
        .addOptions(entries.map((entry) => ({ label: clip(entry.title, 100), description: clip(new Date(entry.playedAt).toUTCString(), 100), value: String(entry.id) })));
    await interaction.reply({ embeds: [embed], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)], allowedMentions: { parse: [] } });
}
