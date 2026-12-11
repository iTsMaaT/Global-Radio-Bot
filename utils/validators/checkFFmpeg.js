import logger from "#utils/log.js";
import { ffmpegPath, checkFfmpeg } from "#radio/ffmpeg.js";

export default {
    /** Exits when no usable FFmpeg binary is found (every radio source goes through it). */
    async execute() {
        const version = await checkFfmpeg();
        if (!version) {
            logger.error(`FFmpeg not found at "${ffmpegPath()}". Install FFmpeg or run npm i (ffmpeg-static). Exiting...`);
            process.exit(1);
        }
        logger.info(`Using ${version} (${ffmpegPath()})`);
    },
};
