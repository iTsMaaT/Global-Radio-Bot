module.exports = {
    name: "shutdown",
    /**
     * Leaves every voice channel and exits.
     * @param {import("discord.js").Client} client The Discord client.
     * @param {object} logger The application logger.
     */
    async execute(client, logger) {
        console.log("Shutting down");
        require("@radio/session").RadioSession.destroyAll();
        require("@utils/db").close();
        await client.destroy().catch(() => null);
        process.exit(0);
    },
};
