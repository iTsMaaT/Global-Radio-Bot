import type { ChatInputCommandContext } from "commandkit";
import { ApplicationCommandOptionType, InteractionContextType } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import { parseFrequency, kHz, MHz } from "../../../utils/radio/bands";
import { listenerPlace, tune, runPlayCommand, UserError } from "../../../utils/radio/play";

export const settings: CommandSettings = { cooldown: 5000, cooldownGroup: "play" };

$: SlashCommand("Listen to an AM station: longwave, mediumwave (AM band) or shortwave broadcast", { contexts: [InteractionContextType.Guild] });
export default async function am({ interaction }: ChatInputCommandContext) {
    const frequency = $param(ApplicationCommandOptionType.String, { description: "Frequency in kHz, like 680, 198 or 9395", required: true, max_length: 20 });
    const location = $param(ApplicationCommandOptionType.String, { description: "Where you are, to use a receiver near you. Defaults to your /location", max_length: 200 });

    await runPlayCommand(interaction, async () => {
        const input = frequency.trim();
        // A bare number is kHz here ("1010" = 1010 kHz, "9.395" would be MHz)
        const hz = /^\d+$/.test(input) ? Number(input) * kHz : parseFrequency(input);
        if (!hz || hz > 30 * MHz)
            throw new UserError(`**${input}** isn't an AM frequency (longwave, mediumwave or shortwave, under 30 MHz). Use \`/fm\` or \`/tune\`.`);
        const place = await listenerPlace(interaction, location);
        return tune(interaction, { frequency: hz, mode: "am", place });
    });
}
