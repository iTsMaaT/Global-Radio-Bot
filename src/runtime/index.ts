import type { Client } from "discord.js";
import logger from "../utils/log";
import type { RuntimeHandler } from "./types";
import SIGINT from "./SIGINT";
import SIGTERM from "./SIGTERM";
import uncaughtException from "./uncaughtException";
import unhandledRejection from "./unhandledRejection";
import rateLimited from "./rateLimited";
import info from "./console/info";
import receivers from "./console/receivers";
import shutdown from "./console/shutdown";

const PROCESS_EVENTS: RuntimeHandler[] = [SIGINT, SIGTERM, uncaughtException, unhandledRejection];
const REST_EVENTS: RuntimeHandler[] = [rateLimited];
const CONSOLE_COMMANDS = new Map<string, RuntimeHandler>([info, receivers, shutdown].map((command) => [command.name, command]));

let installed = false;

/**
 * Process signals, REST events and the console commands typed into the bot's terminal.
 * @param client
 */
export function setupRuntime(client: Client) {
    // Dev mode reloads app code: keep a single set of listeners
    if (installed) return;
    installed = true;

    for (const event of PROCESS_EVENTS) process.on(event.name, (...args: unknown[]) => event.execute(client, logger, ...args));
    for (const event of REST_EVENTS) client.rest.on(event.name as "rateLimited", (...args: unknown[]) => event.execute(client, logger, ...args));

    process.stdin.setEncoding("utf8");
    process.stdin.on("data", async (input: string) => {
        const trimmedInput = input.trim();
        const args = trimmedInput.split(/ +/);
        const command = CONSOLE_COMMANDS.get(args.shift()!.toLowerCase());
        if (!command) return;
        console.logger(`---------------------------\nExecuting [${trimmedInput}]\nby        [CONSOLE]\n---------------------------`);
        try {
            await command.execute(client, logger, args);
        } catch (error) {
            logger.error(error);
        }
    });
}
