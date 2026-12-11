import type { ChatInputCommandContext } from "commandkit";
import { ApplicationCommandOptionType, InteractionContextType } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import embedGenerator from "../../../utils/helpers/embedGenerator";
import * as directory from "../../../utils/radio/directory";
import * as receiverStats from "../../../utils/radio/receiverStats";
import { parseFrequency, resolveMode, formatFrequency, bandFor, MODES } from "../../../utils/radio/bands";
import { shortLabel } from "../../../utils/radio/geo";
import { listenerPlace, runPlayCommand, UserError, clip } from "../../../utils/radio/play";

export const settings: CommandSettings = { cooldown: 4000 };

$: SlashCommand("Which public receivers can play a frequency (closest to you first)", { contexts: [InteractionContextType.Guild] });
export default async function receivers({ interaction }: ChatInputCommandContext) {
    const frequency = $param(ApplicationCommandOptionType.String, { description: "Like 6070 kHz, 101.1, 145.5", required: true, max_length: 20 });
    const mode = $param(ApplicationCommandOptionType.String, {
        description: "Modulation (default: auto)",
        choices: [
            { name: "Auto", value: "auto" }, { name: "AM", value: "am" }, { name: "USB", value: "usb" }, { name: "LSB", value: "lsb" },
            { name: "CW", value: "cw" }, { name: "Narrow FM", value: "nfm" }, { name: "Wide FM", value: "wfm" },
        ],
    });
    const location = $param(ApplicationCommandOptionType.String, { description: "Where you are. Defaults to your /location", max_length: 200 });

    await runPlayCommand(interaction, async () => {
        const hz = parseFrequency(frequency);
        if (!hz) throw new UserError(`I don't understand the frequency **${frequency}**.`);
        const resolved = resolveMode(mode ?? null, hz);
        const place = await listenerPlace(interaction, location);
        await directory.refresh();
        const found = directory.findReceivers({ frequency: hz, mode: resolved, location: place });
        const stats = directory.stats();
        const header = `${formatFrequency(hz)} ${MODES[resolved]!.name} · ${bandFor(hz).name}`;
        if (!found.length) throw new UserError(`No public receiver covers ${header} right now (out of ${stats.kiwisdr + stats.openwebrx}).`);

        const range = directory.localRange(hz);
        const lines = found.slice(0, 15).map((receiver) => {
            const distance = receiver.distance !== null ? `**${Math.round(receiver.distance)} km**` : "";
            const users = receiver.type === "kiwisdr" ? ` · ${receiver.users}/${receiver.usersMax} users` : "";
            const tooFar = range !== null && receiver.distance !== null && receiver.distance > range ? " ⚠️ too far" : "";
            const record = receiverStats.summary(receiver.url);
            return clip(`${distance}${distance ? " · " : ""}[${clip(receiver.name, 70)}](${receiver.url}) · ${receiver.type === "kiwisdr" ? "KiwiSDR" : "OpenWebRX"}${users}${record ? ` · ${record}` : ""}${tooFar}`, 300);
        });
        const embed = embedGenerator.info({
            title: clip(`📡 ${found.length} receivers for ${header}`, 256),
            description: lines.join("\n").slice(0, 4096),
        }).setFooter({ text: place ? `Distances from ${clip(shortLabel(place.label), 100)}` : "Set /location to sort by distance" });
        return { embeds: [embed] };
    });
}
