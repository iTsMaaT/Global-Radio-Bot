const util = require("util");
const { colorText, foregroundColor } = require("./functions/consoleColor.js");
const getExactDate = require("@functions/getExactDate");

const COLORS = {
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
class Logger {
    constructor() {
        this.types = {
            error: "ERROR", debug: "DEBUG", info: "INFO", console: "CONSOLE", warning: "WARNING",
            severe: "SEVERE", radio: "RADIO", event: "EVENT", command: "COMMAND",
        };
        this.logCounts = Object.fromEntries(Object.keys(this.types).map((type) => [type, 0]));
        this.consoleLogMode = "all"; // "all" or "error"
        this.allowedTypes = { all: null, error: ["ERROR", "WARNING", "SEVERE"] };
        this.headerWidth = Math.max(...Object.values(this.types).map((type) => type.length));
    }

    /**
     * @param {*} message
     * @param {string} type
     * @param {...*} args
     */
    write(message, type, ...args) {
        const header = `[${getExactDate()} - ${type.padStart(this.headerWidth, " ")}]`;
        const formatted = args.length === 0
            ? (typeof message === "object" ? util.inspect(message, { colors: true, depth: null }) : String(message))
            : util.format(message, ...args);

        const allowed = this.allowedTypes[this.consoleLogMode];
        if (allowed && !allowed.includes(type)) return;
        const line = `${header} ${formatted}`;
        process.stdout.write((COLORS[type] ? colorText(line, COLORS[type]) : line) + "\n");
    }

    setConsoleLogMode(mode) {
        if (!(mode in this.allowedTypes)) throw new Error("Invalid log mode");
        this.consoleLogMode = mode;
    }

    getConsoleLogMode() {
        return this.consoleLogMode;
    }

    console(message, ...args) { this.logCounts.console++; this.write(message, this.types.console, ...args); }
    warning(message, ...args) { this.logCounts.warning++; this.write(message, this.types.warning, ...args); }
    debug(message, ...args) { this.logCounts.debug++; this.write(message, this.types.debug, ...args); }
    info(message, ...args) { this.logCounts.info++; this.write(message, this.types.info, ...args); }
    radio(message, ...args) { this.logCounts.radio++; this.write(message, this.types.radio, ...args); }
    event(message, ...args) { this.logCounts.event++; this.write(message, this.types.event, ...args); }
    command(message, ...args) { this.logCounts.command++; this.write(message, this.types.command, ...args); }

    error(message, ...args) {
        this.logCounts.error++;
        const text = message instanceof Error ? (message.stack ?? message.message) : util.format(message, ...args);
        this.write(text, this.types.error);
    }

    severe(message, ...args) {
        this.logCounts.severe++;
        const text = message instanceof Error ? (message.stack ?? message.message) : util.format(message, ...args);
        this.write(text, this.types.severe);
    }

    getTotalLogCount() {
        return Object.values(this.logCounts).reduce((acc, count) => acc + count, 0);
    }
}

module.exports = new Logger();
