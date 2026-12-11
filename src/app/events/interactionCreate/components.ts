import { MessageFlags, type Interaction } from "discord.js";
import embedGenerator from "../../../utils/helpers/embedGenerator";
import logger from "../../../utils/log";
import * as components from "../../../utils/radio/components";

/**
 * The buttons and menus of the radio messages (custom ids starting with "radio:").
 * Slash commands and their autocomplete are routed by CommandKit.
 */
export default async function radioComponents(interaction: Interaction) {
    if (!interaction.isMessageComponent() || !interaction.customId.startsWith("radio:")) return;
    try {
        await components.handle(interaction);
    } catch (error) {
        logger.error(error);
        const payload = { embeds: [embedGenerator.error("Something went wrong.")], flags: MessageFlags.Ephemeral } as const;
        if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => null);
        else await interaction.reply(payload).catch(() => null);
    }
}
