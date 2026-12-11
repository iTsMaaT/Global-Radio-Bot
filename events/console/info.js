import pkg from "#root/package.json" with { type: "json" };
import formatDuration from "#functions/formatDuration.js";
import * as directory from "#radio/directory.js";
import { RadioSession } from "#radio/session.js";
import { formatFrequency } from "#radio/bands.js";

export default {
    name: "info",
    /**
     * Prints the bot's state: uptime, guilds, receivers and what each voice session plays.
     * @param {import("discord.js").Client} client The Discord client.
     * @param {object} logger The application logger.
     */
    execute(client, logger) {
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
