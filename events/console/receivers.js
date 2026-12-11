import * as directory from "#radio/directory.js";

export default {
    name: "receivers",
    /**
     * Reloads the KiwiSDR and OpenWebRX lists now.
     * @param {import("discord.js").Client} client The Discord client.
     * @param {object} logger The application logger.
     */
    async execute(client, logger) {
        console.log("Refreshing the receiver lists (OpenWebRX probing takes a minute)...");
        await directory.refresh(true);
        const stats = directory.stats();
        console.log(`${stats.kiwisdr} KiwiSDR and ${stats.openwebrx} OpenWebRX receivers`);
    },
};
