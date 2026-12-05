module.exports = {
    name: "SIGINT",
    /**
     * Leaves every voice channel, closes the database and exits.
     * @param {import("discord.js").Client} client The Discord client.
     * @param {object} logger The application logger.
     */
    async execute(client, logger) {
        logger.event("SIGINT received, shutting down...");
        require("@radio/session").RadioSession.destroyAll();
        require("@utils/db").close();
        await client.destroy().catch(() => null);
        process.exit(0);
    },
};
