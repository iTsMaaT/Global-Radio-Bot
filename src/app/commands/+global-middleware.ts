import { stopMiddlewares, useEnvironment, type MiddlewareContext } from "commandkit";
import { MessageFlags, PermissionsBitField, type ChatInputCommandInteraction, type EmbedBuilder, type PermissionResolvable } from "discord.js";
import config from "../../utils/config/configUtils";
import logger from "../../utils/log";
import embedGenerator from "../../utils/helpers/embedGenerator";
import { getPermissionArrayNames } from "../../utils/functions/discordFunctions";
import { settingsOf } from "../../utils/commandSettings";
import { isInitialized } from "../../utils/startup";
import * as access from "../../utils/access";
import { supportLink } from "../../utils/links";

// userId -> cooldown key (command name or "group:<name>") -> until (ms)
const cooldowns = new Map<string, Record<string, number>>();

function pruneCooldowns() {
    if (cooldowns.size < 1000) return;
    const now = Date.now();
    for (const [userId, entries] of cooldowns)
        if (Object.values(entries).every((until) => until < now)) cooldowns.delete(userId);
}

/**
 * Replies with an ephemeral embed and cancels the command.
 * @param interaction
 * @param embed
 */
async function deny(interaction: ChatInputCommandInteraction, embed: EmbedBuilder): Promise<never> {
    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral }).catch(() => null);
    stopMiddlewares();
}

/**
 * Runs before every slash command: startup, superuser mode, blocklist, channel permissions and cooldowns.
 * @param ctx
 */
export async function beforeExecute(ctx: MiddlewareContext) {
    if (!ctx.isChatInputCommand()) return;
    const interaction = ctx.interaction;
    const settings = settingsOf(ctx.command);
    const name = ctx.commandName;

    if (!isInitialized()) return deny(interaction, embedGenerator.info("I'm still starting up, try again in a few seconds."));
    if (config.get("defaultSuperuserState") && interaction.user.id != process.env.OWNER_ID && !config.get("SUPERUSER_WHITELIST").includes(interaction.user.id))
        return deny(interaction, embedGenerator.error("The bot is in superuser mode."));
    const refused = access.refusal(interaction.user.id, interaction.guildId);
    if (refused) return deny(interaction, embedGenerator.error(refused));

    if (interaction.inGuild()) {
        const needed: bigint[] = [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, ...(settings.botPermissions ?? [])];
        const missing = needed.filter((permission) => !interaction.appPermissions.has(permission));
        if (missing.length)
            return deny(interaction, embedGenerator.error(`I'm missing the following permissions here: ${getPermissionArrayNames(missing).join(", ")}`));
    }

    if (!config.get("SUPERUSER_WHITELIST").includes(interaction.user.id)) {
        const userCooldowns = cooldowns.get(interaction.user.id) ?? {};
        const keys = [name, ...(settings.cooldownGroup ? [`group:${settings.cooldownGroup}`] : [])];
        for (const key of keys) {
            const timeLeft = (userCooldowns[key] ?? 0) - Date.now();
            if (timeLeft > 0) return deny(interaction, embedGenerator.warning(`Please wait ${Math.ceil(timeLeft / 1000)} seconds before using /${name} again.`));
        }
        const duration = settings.cooldown ?? config.get("baseCommandCooldown") ?? 3000;
        for (const key of keys) userCooldowns[key] = Date.now() + duration;
        cooldowns.set(interaction.user.id, userCooldowns);
        pruneCooldowns();
    }

    const subcommand = interaction.options.getSubcommand(false);
    const options = interaction.options.data.flatMap((option) => option.options ?? [option]).map((option) => `${option.name}:${option.value}`).join(" ");
    logger.command(`Executing [/${name}${subcommand ? ` ${subcommand}` : ""} ${options}]` + "\n" +
        `by    [${interaction.user.tag} (${interaction.user.id})]` + "\n" +
        `from  [${interaction.guild?.name ?? "DM"} (${interaction.guildId ?? "-"})]`);
}

/**
 * Runs after every slash command: tells the user when it threw (CommandKit only logs it).
 * @param ctx
 */
export async function afterExecute(ctx: MiddlewareContext) {
    if (!ctx.isChatInputCommand()) return;
    const error = useEnvironment().getExecutionError();
    if (!error) return;
    logger.error(error);
    const interaction = ctx.interaction;
    const payload = { content: "", embeds: [embedGenerator.error({ description: ["An error occurred while executing the command.", supportLink("If it keeps happening, tell us on the {link}.")].filter(Boolean).join(" ") })], components: [] };
    if (interaction.deferred || interaction.replied) await interaction.editReply(payload).catch(() => null);
    else await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral }).catch(() => null);
}
