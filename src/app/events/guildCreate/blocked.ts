import type { Guild } from "discord.js";
import logger from "../../../utils/log";
import * as blocklist from "../../../utils/blocklist";

/**
 * Added to a server: leave right away if it's blocked (/block add guild).
 */
export default async function blocked(guild: Guild) {
    if (!blocklist.blocked("guild", guild.id)) return;
    logger.info(`Added to blocked server ${guild.name} (${guild.id}), leaving`);
    await guild.leave().catch((error) => logger.warning(`Couldn't leave ${guild.name}: ${error.message}`));
}
