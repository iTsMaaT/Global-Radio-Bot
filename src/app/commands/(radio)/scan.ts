import type { ChatInputCommandContext } from "commandkit";
import { ApplicationCommandOptionType, InteractionContextType, MessageFlags, type APIEmbed, type EmbedBuilder } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import embedGenerator from "../../../utils/helpers/embedGenerator";
import config from "../../../utils/config/configUtils";
import { RadioSession } from "../../../utils/radio/session";
import { startScan } from "../../../utils/radio/components";
import { nowPlayingMessage } from "../../../utils/radio/play";

export const settings: CommandSettings = { cooldown: 3000 };

type Interaction = ChatInputCommandContext["interaction"];

function warn(interaction: Interaction, embed: EmbedBuilder | APIEmbed) {
    return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}

/** The session, if it plays a receiver and the user is in its voice channel */
async function controllableSession(interaction: Interaction) {
    if (!interaction.inCachedGuild()) return null;
    const session = RadioSession.get(interaction.guildId);
    if (!session || session.source?.type !== "sdr") {
        await warn(interaction, embedGenerator.info("Tune a frequency first (`/tune`, `/am`, `/fm`): scanning doesn't work on internet streams."));
        return null;
    }
    const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
    if (member?.voice.channelId !== session.channel.id) {
        await warn(interaction, embedGenerator.warning(`Join ${session.channel} to control the radio.`));
        return null;
    }
    return session;
}

$: SlashCommand("Scan the band: stop on each signal for a while, then move on", { contexts: [InteractionContextType.Guild] });
export default function scan() {}

$: SubCommand("Start scanning from the current frequency");
export async function start({ interaction }: ChatInputCommandContext) {
    const seconds = $param(ApplicationCommandOptionType.Integer, { description: "Time on each signal (default 15)", min_value: 3, max_value: 300 });
    const direction = $param(ApplicationCommandOptionType.String, {
        description: "Up or down (default: up)",
        choices: [{ name: "Up", value: "up" }, { name: "Down", value: "down" }],
    });

    const session = await controllableSession(interaction);
    if (!session) return;
    const dwell = seconds ?? config.get("radio")?.scanDwellSeconds ?? 15;
    const sign = direction === "down" ? -1 : 1;
    await interaction.reply(nowPlayingMessage(session, `🔎 Scanning ${sign > 0 ? "up" : "down"} the band...`));
    const message = await interaction.fetchReply();
    startScan(session, message, sign, dwell * 1000);
}

$: SubCommand("Stop scanning (stay on the current frequency)");
export async function stop({ interaction }: ChatInputCommandContext) {
    const session = await controllableSession(interaction);
    if (!session) return;
    if (!session.scan) return warn(interaction, embedGenerator.info("Not scanning."));
    session.stopSeeking(`stopped by ${interaction.user.username}`);
    await interaction.reply(nowPlayingMessage(session, "🔎 Scan stopped."));
}
