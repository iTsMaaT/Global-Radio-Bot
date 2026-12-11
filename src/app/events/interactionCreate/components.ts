import { MessageFlags, type Interaction } from "discord.js";
import embedGenerator from "../../../utils/helpers/embedGenerator";
import logger from "../../../utils/log";
import * as components from "../../../utils/radio/components";
import * as access from "../../../utils/access";
import { supportLink } from "../../../utils/links";

/**
 * The buttons and menus of the radio messages (custom ids starting with "radio:").
 * Slash commands and their autocomplete are routed by CommandKit.
 */
export default async function radioComponents(interaction: Interaction) {
    if (!interaction.isMessageComponent() || !interaction.customId.startsWith("radio:")) return;
    const refused = access.refusal(interaction.user.id, interaction.guildId);
    if (refused) return interaction.reply({ embeds: [embedGenerator.error(refused)], flags: MessageFlags.Ephemeral }).catch(() => null);
    try {
        await components.handle(interaction);
    } catch (error) {
        logger.error(error);
        const payload = { embeds: [embedGenerator.error({ description: ["Something went wrong.", supportLink("If it keeps happening, tell us on the {link}.")].filter(Boolean).join(" ") })], flags: MessageFlags.Ephemeral } as const;
        if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => null);
        else await interaction.reply(payload).catch(() => null);
    }
}
