import { RadioSession } from "#radio/session.js";
import { close } from "#utils/db.js";

export default {
    name: "SIGTERM",
    /**
     * Leaves every voice channel, closes the database and exits.
     * @param {import("discord.js").Client} client The Discord client.
     * @param {object} logger The application logger.
     */
    async execute(client, logger) {
        logger.event("SIGTERM received, shutting down...");
        RadioSession.destroyAll();
        close();
        await client.destroy().catch(() => null);
        process.exit(0);
    },
};
