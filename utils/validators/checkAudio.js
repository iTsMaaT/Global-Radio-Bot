import logger from "#utils/log.js";

export default {
    /** Exits when node-av (FFmpeg's libraries, which every radio source goes through) can't load. */
    async execute() {
        let version = null, reason = null;
        try {
            // Imported here so a missing native binary gives this message instead of a failed import
            const { libavVersion } = await import("#radio/audio.js");
            version = libavVersion();
        } catch (error) {
            reason = error.message;
        }
        if (!version) {
            logger.error(`node-av can't load FFmpeg's libraries${reason ? ` (${reason})` : ""}. Run npm i again (it downloads them for this platform). Exiting...`);
            process.exit(1);
        }
        logger.info(`Using FFmpeg ${version} libraries (node-av)`);
    },
};
