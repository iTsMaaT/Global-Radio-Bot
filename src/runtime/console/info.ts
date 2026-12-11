import type { Logger, RuntimeHandler } from "../types";
import pkg from "../../../package.json" with { type: "json" };
import formatDuration from "../../utils/functions/formatDuration";
import * as directory from "../../utils/radio/directory";
import { RadioSession } from "../../utils/radio/session";
import { formatFrequency } from "../../utils/radio/bands";

const handler: RuntimeHandler = {
    name: "info",
    /**
     * Prints the bot's state: uptime, guilds, receivers and what each voice session plays.
     * @param client The Discord client.
     * @param logger The application logger.
     */
    execute(client: import("discord.js").Client, logger: Logger) {
        const stats = directory.stats();
        const sessions = RadioSession.all().map((session) => {
            const source = session.source;
            const what = !source ? "nothing" : source.type === "sdr"
                ? `${formatFrequency(source.frequency)} ${source.mode} via ${session.tuner?.receiver?.name ?? "?"}`
                : source.name;
            return `  - ${session.guild.name} / #${session.channel.name}: ${what}`;
        });
        console.logger([
            "Bot Information:",
            `- Version: ${pkg.version}`,
            `- Ping: ${client.ws.ping}ms`,
            `- Uptime: ${formatDuration(client.uptime ?? 0, false, true)}`,
            `- Server Count: ${client.guilds.cache.size}`,
            `- Receivers: ${stats.kiwisdr} KiwiSDR, ${stats.openwebrx} OpenWebRX`,
            `- Voice sessions: ${sessions.length}`,
            ...sessions,
        ].join("\n"));
    },
};

export default handler;
