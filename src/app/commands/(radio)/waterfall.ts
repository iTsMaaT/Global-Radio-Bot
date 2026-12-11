import type { ChatInputCommandContext } from "commandkit";
import { ApplicationCommandOptionType, InteractionContextType, MessageFlags } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import embedGenerator from "../../../utils/helpers/embedGenerator";
import { RadioSession } from "../../../utils/radio/session";
import { waterfallMessage } from "../../../utils/radio/components";
import { UserError } from "../../../utils/radio/play";

export const settings: CommandSettings = { cooldown: 10000 };

$: SlashCommand("A picture of the spectrum around what's playing (a few seconds of the receiver's waterfall)", { contexts: [InteractionContextType.Guild] });
export default async function waterfall({ interaction }: ChatInputCommandContext) {
    const width = $param(ApplicationCommandOptionType.Number, { description: "Width in kHz (default depends on the band)", min_value: 3, max_value: 5000 });

    const session = interaction.guildId ? RadioSession.get(interaction.guildId) : null;
    if (!session || session.source?.type !== "sdr")
        return interaction.reply({ embeds: [embedGenerator.info("The waterfall only works while listening through a receiver (`/tune`, `/am`, `/fm`, `/preset`).")], flags: MessageFlags.Ephemeral });
    await interaction.deferReply();
    try {
        await interaction.editReply(await waterfallMessage(session, width ? width * 1000 : null));
    } catch (error) {
        if (!(error instanceof UserError)) throw error;
        await interaction.editReply({ embeds: [embedGenerator.warning({ description: error.message })] });
    }
}
