import type { Logger, RuntimeHandler } from "../types";
import * as directory from "../../utils/radio/directory";

const handler: RuntimeHandler = {
    name: "receivers",
    /**
     * Reloads the KiwiSDR and OpenWebRX lists now.
     * @param client The Discord client.
     * @param logger The application logger.
     */
    async execute(client: import("discord.js").Client, logger: Logger) {
        console.log("Refreshing the receiver lists (OpenWebRX probing takes a minute)...");
        await directory.refresh(true);
        const stats = directory.stats();
        console.log(`${stats.kiwisdr} KiwiSDR and ${stats.openwebrx} OpenWebRX receivers`);
    },
};

export default handler;
