import type { ChatInputCommandContext } from "commandkit";
import { ApplicationCommandOptionType, InteractionContextType } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import { parseFrequency, bandFor } from "../../../utils/radio/bands";
import { listenerPlace, tune, runPlayCommand, UserError } from "../../../utils/radio/play";

export const settings: CommandSettings = { cooldown: 5000, cooldownGroup: "play" };

/**
 * A bare number is MHz here: "101.1", "101,1", "98", and "1011" / "885" typed without the dot.
 * @returns Hz
 */
function parseFmFrequency(input: string): number | null {
    const text = input.trim().toLowerCase().replace(/\s*(mhz|fm)$/, "").replace(",", ".");
    if (!/^\d+(\.\d+)?$/.test(text)) return parseFrequency(input);
    const value = Number(text);
    const mhz = /^\d{3,4}$/.test(text) && value > 650 ? value / 10 : value;
    return Math.round(mhz * 1000) * 1000;
}

$: SlashCommand("Listen to an FM station near you: its internet stream, or over the air through a receiver", { contexts: [InteractionContextType.Guild] });
export default async function fm({ interaction }: ChatInputCommandContext) {
    const frequency = $param(ApplicationCommandOptionType.String, { description: "FM frequency, like 101.1", required: true, max_length: 20 });
    const location = $param(ApplicationCommandOptionType.String, { description: "Where you are (city, \"lat, lon\" or grid). Defaults to your /location", max_length: 200 });

    await runPlayCommand(interaction, async () => {
        const hz = parseFmFrequency(frequency);
        if (!hz || bandFor(hz).kind !== "fm")
            throw new UserError(`**${frequency}** isn't an FM broadcast frequency (65.8-108 MHz). Use \`/tune\` for other frequencies.`);
        const place = await listenerPlace(interaction, location);
        // The station's internet stream when it's known for sure (better sound, no receiver slot), else a receiver
        return tune(interaction, { frequency: hz, mode: "wfm", place, stream: "prefer" });
    });
}
