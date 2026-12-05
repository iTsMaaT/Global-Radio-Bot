const logger = require("@utils/log");

module.exports = {
    /** Exits when the token or SERVER is missing. */
    execute() {
        const missing = ["TOKEN", "SERVER"].filter((name) => !process.env[name]?.length);
        if (missing.length) {
            logger.error(`Missing the following required environment variables: ${missing.join(", ")}. Copy .env.example_full to .env. Exiting...`);
            process.exit(1);
        }
        if (process.env.SERVER !== "dev" && process.env.SERVER !== "prod") {
            logger.error("SERVER must be \"dev\" or \"prod\". Exiting...");
            process.exit(1);
        }
        logger.info("Successfully validated environment variables.");
    },
};
