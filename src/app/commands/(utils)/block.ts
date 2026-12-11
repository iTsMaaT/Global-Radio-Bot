import type { ChatInputCommandContext } from "commandkit";
import { ApplicationCommandOptionType, MessageFlags } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import embedGenerator from "../../../utils/helpers/embedGenerator";
import logger from "../../../utils/log";
import * as access from "../../../utils/access";
import * as blocklist from "../../../utils/blocklist";
import * as pool from "../../../utils/radio/pool";
import { RadioSession } from "../../../utils/radio/session";
import { clip } from "../../../utils/radio/play";

export const settings: CommandSettings = { cooldown: 1000 };

const KIND_CHOICES = [
    { name: "User (id or mention)", value: "user" },
    { name: "Server (id)", value: "guild" },
    { name: "Receiver (URL or host)", value: "receiver" },
    { name: "Stream domain (URL or domain, includes subdomains)", value: "stream" },
];

const HOW_TO_TYPE: Record<blocklist.BlockKind, string> = {
    user: "a user id or mention",
    guild: "a server id",
    receiver: "a receiver URL or host, like `http://kiwi.example.com:8073`",
    stream: "a stream URL or domain, like `example.com`",
};

/**
 * Applies a new block right away: leaves a blocked server, drops connections to a blocked receiver, stops blocked streams.
 * @param entry
 * @param client
 * @returns What was done, for the reply
 */
async function enforce(entry: blocklist.BlockEntry, client: import("discord.js").Client): Promise<string | null> {
    if (entry.kind === "guild") {
        const guild = client.guilds.cache.get(entry.value);
        if (!guild) return null;
        // guildDelete then stops the radio there and deletes the server's history
        await guild.leave();
        return `Left **${guild.name}**.`;
    }
    if (entry.kind === "receiver") {
        const dropped = pool.closeMatching((url) => blocklist.blocked("receiver", url) !== null, "this receiver isn't available on this bot anymore");
        return dropped ? `Dropped ${dropped} connection${dropped === 1 ? "" : "s"} to it: listeners moved to other receivers.` : null;
    }
    if (entry.kind === "stream") {
        let stopped = 0;
        for (const session of RadioSession.all()) {
            if (session.source?.type !== "stream" || !blocklist.blocked("stream", session.source.url)) continue;
            session.stopSource();
            session.emit("notice", "📴 Stopped: this stream isn't available on this bot anymore.");
            stopped++;
        }
        return stopped ? `Stopped it in ${stopped} server${stopped === 1 ? "" : "s"}.` : null;
    }
    return null;
}

/**
 * Owner only. Hidden from members without Administrator, and refused to everyone but the owner and superusers.
 * @param interaction
 */
async function refuseNonOwner(interaction: import("discord.js").ChatInputCommandInteraction): Promise<boolean> {
    if (access.isOwner(interaction.user.id)) return false;
    await interaction.reply({ embeds: [embedGenerator.error("Only the bot's owner can use this.")], flags: MessageFlags.Ephemeral });
    return true;
}

// "0": only administrators see it in their servers; the owner check does the rest
$: SlashCommand("Bot owner: block users, servers, receivers or stream domains", { default_member_permissions: "0" });

$: SubCommand("Block a user, server, receiver or stream domain (applies right away)");
export async function add({ interaction }: ChatInputCommandContext) {
    const kind = $param(ApplicationCommandOptionType.String, { description: "What to block", required: true, choices: KIND_CHOICES });
    const target = $param(ApplicationCommandOptionType.String, { description: "Id, mention, URL, host or domain", required: true, max_length: 300 });
    const reason = $param(ApplicationCommandOptionType.String, { description: "Why (only shown in /block list)", max_length: 200 });

    if (await refuseNonOwner(interaction)) return;
    const blockKind = kind as blocklist.BlockKind;
    const entry = blocklist.add(blockKind, target, reason ?? null);
    if (!entry) return interaction.reply({ embeds: [embedGenerator.warning({ description: `That isn't ${HOW_TO_TYPE[blockKind]}.` })], flags: MessageFlags.Ephemeral });
    logger.info(`${interaction.user.tag} blocked ${entry.kind} ${entry.value}${entry.reason ? ` (${entry.reason})` : ""}`);
    const done = await enforce(entry, interaction.client).catch((error) => `Couldn't apply it right away: ${error.message}`);
    await interaction.reply({
        embeds: [embedGenerator.success({ description: [`🚫 Blocked ${entry.kind} \`${entry.value}\`.`, done].filter(Boolean).join(" ") })],
        flags: MessageFlags.Ephemeral,
    });
}

$: SubCommand("Unblock a user, server, receiver or stream domain");
export async function remove({ interaction }: ChatInputCommandContext) {
    const kind = $param(ApplicationCommandOptionType.String, { description: "What to unblock", required: true, choices: KIND_CHOICES });
    const target = $param(ApplicationCommandOptionType.String, { description: "Id, mention, URL, host or domain, as blocked", required: true, max_length: 300 });

    if (await refuseNonOwner(interaction)) return;
    const blockKind = kind as blocklist.BlockKind;
    const removed = blocklist.remove(blockKind, target);
    if (removed) logger.info(`${interaction.user.tag} unblocked ${blockKind} ${blocklist.normalize(blockKind, target)}`);
    await interaction.reply({
        embeds: [removed
            ? embedGenerator.success({ description: `✅ Unblocked ${blockKind} \`${blocklist.normalize(blockKind, target)}\`.` })
            : embedGenerator.info({ description: `That ${blockKind} isn't blocked. See \`/block list\`.` })],
        flags: MessageFlags.Ephemeral,
    });
}

$: SubCommand("What's blocked");
export async function list({ interaction }: ChatInputCommandContext) {
    const kind = $param(ApplicationCommandOptionType.String, { description: "Only this kind", choices: KIND_CHOICES });

    if (await refuseNonOwner(interaction)) return;
    const entries = blocklist.list(kind as blocklist.BlockKind | undefined);
    const lines = entries.map((entry) => `\`${entry.kind}\` \`${entry.value}\` · <t:${Math.floor(entry.addedAt / 1000)}:d>${entry.reason ? ` · ${entry.reason}` : ""}`);
    await interaction.reply({
        embeds: [embedGenerator.info({
            title: `🚫 Blocklist (${entries.length})`,
            description: lines.length ? clip(lines.join("\n"), 4096) : "Nothing is blocked.",
        })],
        flags: MessageFlags.Ephemeral,
    });
}
