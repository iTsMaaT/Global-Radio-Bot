import type { Logger, RuntimeHandler } from "./types";
import config from "../utils/config/configUtils";

const handler: RuntimeHandler = {
    name: "rateLimited",
    /**
     * Logs REST rate-limit data when rate-limit logging is enabled.
     * @param client The Discord client.
     * @param logger The application logger.
     * @param rateLimitData Details of the rate limit.
     */
    async execute(client: import("discord.js").Client, logger: Logger, rateLimitData: import("discord.js").RateLimitData) {
        // https://discord.js.org/docs/packages/discord.js/14.18.0/RateLimitData:Interface
        if (!config.get("logRateLimited")) return;
        logger.warning("Rate limited:");
        logger.info(rateLimitData);
    },
};
export default handler;
