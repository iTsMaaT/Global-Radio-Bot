import type { Client } from "discord.js";
import type logger from "../utils/log";

export type Logger = typeof logger;

/** A process signal/event, REST event or console command handler */
export type RuntimeHandler<Args extends unknown[] = any[]> = {
    name: string;
    execute(client: Client, logger: Logger, ...args: Args): unknown;
};
