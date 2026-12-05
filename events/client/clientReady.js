const { Events, ActivityType } = require("discord.js");
const config = require("@utils/config/configUtils");
const directory = require("@radio/directory");
const schedule = require("@radio/schedule");
const { RadioSession } = require("@radio/session");

/**
 * Fills {guildCount}, {sessionCount} and {receiverCount} in an activity name.
 * @param {import("discord.js").Client} client
 * @param {string} name
 * @returns {string}
 */
function fillActivity(client, name) {
    const stats = directory.stats();
    return name
        .replace("{guildCount}", String(client.guilds.cache.size))
        .replace("{sessionCount}", String(RadioSession.all().length))
        .replace("{receiverCount}", String(stats.kiwisdr + stats.openwebrx));
}

module.exports = {
    name: Events.ClientReady,
    once: true,
    log: true,
    /**
     * Registers slash commands, loads the receiver lists and starts the activity rotation.
     * @param {import("discord.js").Client} client The connected Discord client.
     * @param {object} logger The application logger.
     */
    async execute(client, logger) {
        const statusChannelId = config.get("STATUS_CHANNEL_ID");
        if (process.env.SERVER != "dev" && statusChannelId) client.channels.cache.get(statusChannelId)?.send("Bot starting!").catch(() => null);
        logger.info(`Bot starting on [${process.env.SERVER}] as ${client.user.tag}...`);

        console.log("Loading the receiver lists (KiwiSDR and OpenWebRX)...");
        directory.startAutoRefresh();
        schedule.startAutoRefresh();

        console.log("Registering slash commands...");
        try {
            await client.application.commands.set(client.slashCommands.map(command => command.data.toJSON()));
            console.log(`${client.slashCommands.size} slash commands registered`);
        } catch (error) {
            logger.error("Failed to register slash commands:", error);
        }
        console.log("Discord.js version: " + require("discord.js").version);
        config.set("SUPERUSER_WHITELIST", [...config.get("SUPERUSER_WHITELIST"), process.env.OWNER_ID].filter(Boolean));
        if (process.env.SERVER == "dev") config.set("defaultSuperuserState", true);
        console.log(`Superuser is ${config.get("defaultSuperuserState") ? "en" : "dis"}abled`);

        const activities = config.get("activities") ?? [];
        let index = 0;
        const rotate = () => {
            if (!activities.length) return;
            const activity = activities[index++ % activities.length];
            client.user.setActivity({ type: activity.type ?? ActivityType.Listening, name: fillActivity(client, activity.name) });
        };
        rotate();
        setInterval(rotate, config.get("activityRotationInterval") ?? 60000).unref();

        client.clientInitialized = true;
        const interval = setInterval(() => {
            if (client.ws.ping !== -1) {
                if (process.env.SERVER != "dev" && statusChannelId) client.channels.cache.get(statusChannelId)?.send(`Bot Online!, **Ping**: \`${client.ws.ping}ms\``).catch(() => null);
                logger.info(`Bot started successfully with a websocket ping of ${client.ws.ping}ms`);
                clearInterval(interval);
            }
        }, 500);
    },
};
