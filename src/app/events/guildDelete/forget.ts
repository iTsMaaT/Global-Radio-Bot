import type { Guild } from "discord.js";
import logger from "../../../utils/log";
import * as history from "../../../utils/radio/history";
import { RadioSession } from "../../../utils/radio/session";

/**
 * Removed from a server: stop playing there and delete its history. (Outages fire guildUnavailable instead.)
 */
export default function forget(guild: Guild) {
    RadioSession.get(guild.id)?.destroy();
    const deleted = history.forgetGuild(guild.id);
    logger.info(`Removed from ${guild.name} (${guild.id}), deleted ${deleted} history entries`);
}
