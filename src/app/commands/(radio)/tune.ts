import type { ChatInputCommandContext } from "commandkit";
import { ApplicationCommandOptionType, InteractionContextType } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import { choices } from "../../../utils/autocomplete";
import { parseFrequency, resolveMode, MODES } from "../../../utils/radio/bands";
import * as directory from "../../../utils/radio/directory";
import { listenerPlace, tune as tuneIn, runPlayCommand, UserError, clip } from "../../../utils/radio/play";

export const settings: CommandSettings = { cooldown: 5000, cooldownGroup: "play" };

const receiverChoices = choices(async (ctx) => {
    await directory.refresh();
    const query = ctx.interaction.options.getFocused();
    const hz = parseFrequency(ctx.interaction.options.getString("frequency") ?? "");
    const wanted = hz ? resolveMode(ctx.interaction.options.getString("mode"), hz) : null;
    return directory.searchReceivers(query, 500)
        .filter((candidate) => !hz || !wanted || directory.covers(candidate, hz, wanted))
        .slice(0, 25)
        .map((candidate) => ({
            name: clip(`${candidate.type === "kiwisdr" ? "Kiwi" : "OWRX"} · ${candidate.name}${candidate.location ? ` · ${candidate.location}` : ""}`, 100),
            value: candidate.url.slice(0, 100),
        }));
});

$: SlashCommand("Tune any frequency: longwave, AM, shortwave, CB, ham, airband, marine, FM...", { contexts: [InteractionContextType.Guild] });
export default async function tune({ interaction }: ChatInputCommandContext) {
    const frequency = $param(ApplicationCommandOptionType.String, {
        description: "Like 6070 kHz, 14.2 MHz, 198k, 121.5 (no unit: kHz for whole numbers, MHz under 30 or with decimals)",
        required: true,
        max_length: 20,
    });
    const mode = $param(ApplicationCommandOptionType.String, {
        description: "Modulation (default: the usual one for that band)",
        choices: [
            { name: "Auto", value: "auto" },
            { name: "AM", value: "am" },
            { name: "Synchronous AM (KiwiSDR)", value: "sam" },
            { name: "USB (upper sideband)", value: "usb" },
            { name: "LSB (lower sideband)", value: "lsb" },
            { name: "CW (morse)", value: "cw" },
            { name: "Narrow FM (two-way radio)", value: "nfm" },
            { name: "Wide FM (broadcast)", value: "wfm" },
            { name: "DMR (digital voice, OpenWebRX)", value: "dmr" },
            { name: "D-Star (digital voice, OpenWebRX)", value: "dstar" },
            { name: "Yaesu Fusion / YSF (digital voice, OpenWebRX)", value: "ysf" },
            { name: "NXDN (digital voice, OpenWebRX)", value: "nxdn" },
            { name: "M17 (digital voice, OpenWebRX)", value: "m17" },
            { name: "FreeDV (digital HF voice, OpenWebRX)", value: "freedv" },
            { name: "DRM (digital shortwave, OpenWebRX, experimental)", value: "drm" },
            { name: "DAB+ (digital radio, OpenWebRX, experimental)", value: "dab" },
            { name: "HD Radio (OpenWebRX, experimental)", value: "hdr" },
        ],
    });
    const location = $param(ApplicationCommandOptionType.String, { description: "Where you are, to use a receiver near you. Defaults to your /location", max_length: 200 });
    const receiver = $param(ApplicationCommandOptionType.String, {
        description: "Use this receiver only",
        max_length: 300,
        autocomplete: receiverChoices,
    });

    await runPlayCommand(interaction, async () => {
        const hz = parseFrequency(frequency);
        if (!hz) throw new UserError(`I don't understand the frequency **${frequency}**. Try \`6070 kHz\`, \`14.2 MHz\` or \`101.1\`.`);
        const resolved = resolveMode(mode ?? null, hz);
        if (!MODES[resolved]) throw new UserError("Unknown mode.");
        const place = await listenerPlace(interaction, location);
        return tuneIn(interaction, { frequency: hz, mode: resolved, place, receiverUrl: receiver ?? null });
    });
}
