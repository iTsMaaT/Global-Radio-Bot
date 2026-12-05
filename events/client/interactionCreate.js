const { Events, MessageFlags, PermissionsBitField } = require("discord.js");
const embedGenerator = require("@utils/helpers/embedGenerator");
const config = require("@utils/config/configUtils");
const { getPermissionArrayNames } = require("@functions/discordFunctions");
const components = require("@radio/components");

/**
 * @param {Map<string, Record<string, number>>} cooldowns
 */
function pruneCooldowns(cooldowns) {
    if (cooldowns.size < 1000) return;
    const now = Date.now();
    for (const [userId, entries] of cooldowns)
        if (Object.values(entries).every((until) => until < now)) cooldowns.delete(userId);
}

module.exports = {
    name: Events.InteractionCreate,
    once: false,
    log: false,
    /**
     * Slash commands, their autocomplete, and the buttons / menus of the radio messages.
     * @param {import("discord.js").Client} client The Discord client.
     * @param {object} logger The application logger.
     * @param {import("discord.js").Interaction} interaction The received interaction.
     */
    async execute(client, logger, interaction) {
        if (interaction.isAutocomplete()) {
            const command = client.slashCommands.get(interaction.commandName);
            try {
                await command?.autocomplete?.(interaction);
            } catch (error) {
                logger.warning(`Autocomplete for /${interaction.commandName} failed: ${error.message}`);
                await interaction.respond([]).catch(() => null);
            }
            return;
        }

        if (interaction.isMessageComponent()) {
            if (!interaction.customId.startsWith("radio:")) return;
            try {
                await components.handle(interaction);
            } catch (error) {
                logger.error(error);
                const payload = { embeds: [embedGenerator.error("Something went wrong.")], flags: MessageFlags.Ephemeral };
                if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => null);
                else await interaction.reply(payload).catch(() => null);
            }
            return;
        }

        if (!interaction.isChatInputCommand()) return;
        const command = client.slashCommands.get(interaction.commandName);
        if (!command) return;

        const deny = (embed) => interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral }).catch(() => null);

        if (!client.clientInitialized) return await deny(embedGenerator.info("I'm still starting up, try again in a few seconds."));
        if (command.guildOnly !== false && !interaction.inGuild()) return await deny(embedGenerator.error("This command only works in servers."));
        if (config.get("defaultSuperuserState") && interaction.user.id != process.env.OWNER_ID && !config.get("SUPERUSER_WHITELIST").includes(interaction.user.id)) return await deny(embedGenerator.error("The bot is in superuser mode."));
        if (config.get("GLOBAL_BLACKLIST").includes(interaction.user.id)) return await deny(embedGenerator.error("You are blacklisted from using this bot."));

        if (interaction.inGuild()) {
            const missingPermissions = [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, ...(command.permissions ?? [])]
                .filter(perm => !interaction.appPermissions?.has(perm));
            if (missingPermissions.length > 0)
                return await deny(embedGenerator.error(`I'm missing the following permissions here: ${getPermissionArrayNames(missingPermissions).join(", ")}`));
        }

        const bypassCooldown = config.get("SUPERUSER_WHITELIST").includes(interaction.user.id);
        if (!bypassCooldown) {
            const userCooldowns = client.Cooldowns.get(interaction.user.id) || {};
            const keys = [command.data.name, ...(command.cooldownGroup ? [`group:${command.cooldownGroup}`] : [])];
            for (const key of keys) {
                const timeLeft = (userCooldowns[key] ?? 0) - Date.now();
                if (timeLeft > 0) return await deny(embedGenerator.warning(`Please wait ${Math.ceil(timeLeft / 1000)} seconds before using /${command.data.name} again.`));
            }
            const duration = command.cooldown ?? config.get("baseCommandCooldown") ?? 3000;
            for (const key of keys) userCooldowns[key] = Date.now() + duration;
            client.Cooldowns.set(interaction.user.id, userCooldowns);
            pruneCooldowns(client.Cooldowns);
        }

        try {
            const subcommand = interaction.options.getSubcommand(false);
            logger.command(`Executing [/${interaction.commandName}${subcommand ? ` ${subcommand}` : ""} ${interaction.options.data.flatMap(o => o.options ?? [o]).map(o => `${o.name}:${o.value}`).join(" ")}]` + "\n" +
                `by    [${interaction.user.tag} (${interaction.user.id})]` + "\n" +
                `from  [${interaction.guild?.name ?? "DM"} (${interaction.guildId ?? "-"})]`);

            await command.execute(logger, client, interaction);
        } catch (error) {
            logger.error(error);
            const payload = { content: "", embeds: [embedGenerator.error("An error occurred while executing the command.")], components: [] };
            if (interaction.deferred || interaction.replied) await interaction.editReply(payload).catch(() => null);
            else await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral }).catch(() => null);
        }
    },
};
