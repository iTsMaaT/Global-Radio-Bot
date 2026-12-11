import config from "./config/configUtils";
import * as blocklist from "./blocklist";

/**
 * Who may use the bot: the owner and superusers, and users/servers that aren't blocked.
 */

/**
 * The bot owner (OWNER_ID) or a superuser (SUPERUSER_WHITELIST).
 * @param userId
 */
function isOwner(userId: string): boolean {
    return userId === process.env.OWNER_ID || (config.get("SUPERUSER_WHITELIST") ?? []).includes(userId);
}

/**
 * Why a user can't use the bot here, or null if they can. Owners are never blocked.
 * @param userId
 * @param guildId
 */
function refusal(userId: string, guildId: string | null): string | null {
    if (isOwner(userId)) return null;
    if ((config.get("GLOBAL_BLACKLIST") ?? []).includes(userId) || blocklist.blocked("user", userId)) return "You are blocked from using this bot.";
    if (guildId && blocklist.blocked("guild", guildId)) return "This server is blocked from using this bot.";
    return null;
}

export { isOwner, refusal };
