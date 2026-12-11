import { ActivityType, version, type Client } from "discord.js";
import config from "../../../utils/config/configUtils";
import logger from "../../../utils/log";
import * as directory from "../../../utils/radio/directory";
import * as schedule from "../../../utils/radio/schedule";
import * as history from "../../../utils/radio/history";
import { RadioSession } from "../../../utils/radio/session";
import { markInitialized } from "../../../utils/startup";

export const once = true;

/**
 * Fills {guildCount}, {sessionCount} and {receiverCount} in an activity name.
 */
function fillActivity(client: Client, name: string): string {
    const stats = directory.stats();
    return name
        .replace("{guildCount}", String(client.guilds.cache.size))
        .replace("{sessionCount}", String(RadioSession.all().length))
        .replace("{receiverCount}", String(stats.kiwisdr + stats.openwebrx));
}

/** Posts to the status channel (production only, when one is configured). */
function postStatus(client: Client, content: string) {
    const statusChannelId = config.get("STATUS_CHANNEL_ID");
    if (process.env.SERVER == "dev" || !statusChannelId) return;
    const channel = client.channels.cache.get(statusChannelId);
    if (channel?.isSendable()) channel.send(content).catch(() => null);
}

/**
 * Loads the receiver lists, applies the superuser settings and starts the activity rotation.
 * Slash commands are registered by CommandKit.
 */
export default async function startup(client: Client<true>) {
    postStatus(client, "Bot starting!");
    logger.info(`Bot starting on [${process.env.SERVER}] as ${client.user.tag}...`);

    console.log("Loading the receiver lists (KiwiSDR and OpenWebRX)...");
    directory.startAutoRefresh();
    schedule.startAutoRefresh();

    // History past historyRetentionDays: deleted now and every day (also on each new entry)
    const pruneHistory = () => {
        try {
            const deleted = history.prune();
            if (deleted) logger.info(`Deleted ${deleted} history entries past the retention period`);
        } catch (error) {
            logger.warning(`Couldn't prune the history: ${error.message}`);
        }
    };
    pruneHistory();
    setInterval(pruneHistory, 24 * 3600 * 1000).unref();

    console.log("Discord.js version: " + version);
    config.set("SUPERUSER_WHITELIST", [...config.get("SUPERUSER_WHITELIST"), process.env.OWNER_ID].filter(Boolean));
    if (process.env.SERVER == "dev") config.set("defaultSuperuserState", true);
    console.log(`Superuser is ${config.get("defaultSuperuserState") ? "en" : "dis"}abled`);

    const activities: { type?: ActivityType; name: string }[] = config.get("activities") ?? [];
    let index = 0;
    const rotate = () => {
        if (!activities.length) return;
        const activity = activities[index++ % activities.length]!;
        client.user.setActivity({ type: activity.type ?? ActivityType.Listening, name: fillActivity(client, activity.name) });
    };
    rotate();
    setInterval(rotate, config.get("activityRotationInterval") ?? 60000).unref();

    markInitialized();
    const interval = setInterval(() => {
        if (client.ws.ping === -1) return;
        postStatus(client, `Bot Online!, **Ping**: \`${client.ws.ping}ms\``);
        logger.info(`Bot started successfully with a websocket ping of ${client.ws.ping}ms`);
        clearInterval(interval);
    }, 500);
}
