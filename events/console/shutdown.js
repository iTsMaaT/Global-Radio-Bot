import { RadioSession } from "#radio/session.js";
import { close } from "#utils/db.js";

export default {
    name: "shutdown",
    /**
     * Leaves every voice channel and exits.
     * @param {import("discord.js").Client} client The Discord client.
     * @param {object} logger The application logger.
     */
    async execute(client, logger) {
        console.log("Shutting down");
        RadioSession.destroyAll();
        close();
        await client.destroy().catch(() => null);
        process.exit(0);
    },
};
