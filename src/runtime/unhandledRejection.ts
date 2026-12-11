import type { Logger, RuntimeHandler } from "./types";
const handler: RuntimeHandler = {
    name: "unhandledRejection",
    /**
     * Logs an unhandled promise rejection, suppressing known Discord API errors.
     * @param client The Discord client.
     * @param logger The application logger.
     * @param err The rejection reason.
     * @param promise The promise that was rejected.
     */
    async execute(client: import("discord.js").Client, logger: Logger, err: any, promise: Promise<any>) {
        if (err.code == 50013) 
            return logger.warning("Missing access error occured, igoring stack.");
        else if (err.code == 50035)
            return logger.warning("Invalid form body error occured, igoring stack.");
        logger.event("Unhandled Promise Rejection:");
        logger.severe(err);
        // logger.severe("Promise:", promise);
    },
};
export default handler;
