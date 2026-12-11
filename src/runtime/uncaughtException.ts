import type { Logger, RuntimeHandler } from "./types";
const handler: RuntimeHandler = {
    name: "uncaughtException",
    /**
     * Logs an uncaught exception.
     * @param client The Discord client.
     * @param logger The application logger.
     * @param err The uncaught exception.
     */
    async execute(client: import("discord.js").Client, logger: Logger, err: Error) {
        logger.event("Uncaught Exception:");
        logger.severe(err);
    },
};
export default handler;
