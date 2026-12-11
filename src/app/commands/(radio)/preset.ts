import type { ChatInputCommandContext } from "commandkit";
import { ApplicationCommandOptionType, InteractionContextType } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import { choices } from "../../../utils/autocomplete";
import { parseFrequency } from "../../../utils/radio/bands";
import { getPreset, searchPresets, presetLabel } from "../../../utils/radio/presets";
import { listenerPlace, tune, runPlayCommand, UserError, clip } from "../../../utils/radio/play";

export const settings: CommandSettings = { cooldown: 5000, cooldownGroup: "play" };

const presetChoices = choices((ctx) => searchPresets(ctx.interaction.options.getFocused()).map((found) => ({
    name: clip(`${presetLabel(found)} — ${found.frequency} ${found.mode.toUpperCase()}`, 100),
    value: found.id,
})));

$: SlashCommand("Famous signals: mystery stations, time signals, aviation, ham radio, clear-channel AM...", { contexts: [InteractionContextType.Guild] });
export default async function preset({ interaction }: ChatInputCommandContext) {
    const signal = $param(ApplicationCommandOptionType.String, {
        description: "Pick one, or type a category: mystery, time, aviation, maritime, broadcast, ham, cb, local",
        required: true,
        autocomplete: presetChoices,
    });
    const location = $param(ApplicationCommandOptionType.String, { description: "Where you are (needed for VHF presets). Defaults to your /location", max_length: 200 });

    await runPlayCommand(interaction, async () => {
        const chosen = getPreset(signal);
        if (!chosen) throw new UserError("Unknown preset: pick one from the list.");
        const place = await listenerPlace(interaction, location);
        const reply = await tune(interaction, {
            frequency: parseFrequency(chosen.frequency)!,
            mode: chosen.mode,
            place,
            // Long distance signals: a receiver close to the transmitter hears them best
            near: chosen.local ? null : chosen.near ?? null,
            label: chosen.name,
        });
        return { ...reply, content: [chosen.description, reply.content].filter(Boolean).join("\n") };
    });
}
