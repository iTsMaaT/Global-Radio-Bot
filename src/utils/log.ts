import * as util from "util";
import { colorText, foregroundColor } from "./functions/consoleColor";
import getExactDate from "./functions/getExactDate";

const COLORS: Record<string, string> = {
    ERROR: foregroundColor.red,
    SEVERE: foregroundColor.red,
    RADIO: foregroundColor.blue,
    WARNING: foregroundColor.yellow,
    EVENT: foregroundColor.magenta,
    INFO: foregroundColor.green,
};

/**
 * Console logger with a timestamp and a colored type header (same format as the other bots).
 */
type LogType = "error" | "debug" | "info" | "console" | "warning" | "severe" | "radio" | "event" | "command";
type LogMode = "all" | "error";

class Logger {
    declare types: Record<LogType, string>;
    declare logCounts: Record<LogType, number>;
    declare consoleLogMode: LogMode;
    declare allowedTypes: Record<LogMode, string[] | null>;
    declare headerWidth: number;

    constructor() {
        this.types = {
            error: "ERROR", debug: "DEBUG", info: "INFO", console: "CONSOLE", warning: "WARNING",
            severe: "SEVERE", radio: "RADIO", event: "EVENT", command: "COMMAND",
        };
        this.logCounts = Object.fromEntries(Object.keys(this.types).map((type) => [type, 0])) as Record<LogType, number>;
        this.consoleLogMode = "all"; // "all" or "error"
        this.allowedTypes = { all: null, error: ["ERROR", "WARNING", "SEVERE"] };
        this.headerWidth = Math.max(...Object.values(this.types).map((type) => type.length));
    }

    write(message: unknown, type: string, ...args: unknown[]) {
        const header = `[${getExactDate()} - ${type.padStart(this.headerWidth, " ")}]`;
        const formatted = args.length === 0
            ? (typeof message === "object" ? util.inspect(message, { colors: true, depth: null }) : String(message))
            : util.format(message, ...args);

        const allowed = this.allowedTypes[this.consoleLogMode];
        if (allowed && !allowed.includes(type)) return;
        const line = `${header} ${formatted}`;
        process.stdout.write((COLORS[type] ? colorText(line, COLORS[type]) : line) + "\n");
    }

    setConsoleLogMode(mode: LogMode) {
        if (!(mode in this.allowedTypes)) throw new Error("Invalid log mode");
        this.consoleLogMode = mode;
    }

    getConsoleLogMode() {
        return this.consoleLogMode;
    }

    console(message: unknown, ...args: unknown[]) { this.logCounts.console++; this.write(message, this.types.console, ...args); }
    warning(message: unknown, ...args: unknown[]) { this.logCounts.warning++; this.write(message, this.types.warning, ...args); }
    debug(message: unknown, ...args: unknown[]) { this.logCounts.debug++; this.write(message, this.types.debug, ...args); }
    info(message: unknown, ...args: unknown[]) { this.logCounts.info++; this.write(message, this.types.info, ...args); }
    radio(message: unknown, ...args: unknown[]) { this.logCounts.radio++; this.write(message, this.types.radio, ...args); }
    event(message: unknown, ...args: unknown[]) { this.logCounts.event++; this.write(message, this.types.event, ...args); }
    command(message: unknown, ...args: unknown[]) { this.logCounts.command++; this.write(message, this.types.command, ...args); }

    error(message: unknown, ...args: unknown[]) {
        this.logCounts.error++;
        const text = message instanceof Error ? (message.stack ?? message.message) : util.format(message, ...args);
        this.write(text, this.types.error);
    }

    severe(message: unknown, ...args: unknown[]) {
        this.logCounts.severe++;
        const text = message instanceof Error ? (message.stack ?? message.message) : util.format(message, ...args);
        this.write(text, this.types.severe);
    }

    getTotalLogCount() {
        return Object.values(this.logCounts).reduce((acc, count) => acc + count, 0);
    }
}

export default new Logger();
