import type { Logger, RuntimeHandler } from "../types";
import { RadioSession } from "../../utils/radio/session";
import { close } from "../../utils/db";

const handler: RuntimeHandler = {
    name: "shutdown",
    /**
     * Leaves every voice channel and exits.
     * @param client The Discord client.
     * @param logger The application logger.
     */
    async execute(client: import("discord.js").Client, logger: Logger) {
        console.log("Shutting down");
        RadioSession.destroyAll();
        close();
        await client.destroy().catch(() => null);
        process.exit(0);
    },
};

export default handler;
