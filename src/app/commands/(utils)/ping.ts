import type { ChatInputCommandContext } from "commandkit";
import { InteractionContextType } from "discord.js";
import embedGenerator from "../../../utils/helpers/embedGenerator";

$: SlashCommand("Check that the bot is alive", { contexts: [InteractionContextType.Guild, InteractionContextType.BotDM] });
export default async function ping({ interaction, client }: ChatInputCommandContext) {
    await interaction.reply({ embeds: [embedGenerator.info(`🏓 Pong! Websocket ping: ${client.ws.ping}ms`)] });
}
