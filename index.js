import { Collection } from "discord.js";
import dotenv from "dotenv";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

dotenv.config({ quiet: true });
// Each internet stream decoded by node-av waits on network reads in libuv's thread pool (4 threads by default).
// Set before anything uses the pool; UV_THREADPOOL_SIZE in .env overrides it
process.env.UV_THREADPOOL_SIZE ??= "32";

// Imported after dotenv so they see the .env variables
const { default: logger } = await import("#utils/log.js");
console.warner = console.warn;
console.logger = console.log;
console.log = (message, ...args) => logger.console(message, ...args);
console.warn = (message, ...args) => logger.warning(message, ...args);
console.error = (message, ...args) => logger.error(message, ...args);
console.info = (message, ...args) => logger.info(message, ...args);
console.debug = (message, ...args) => logger.debug(message, ...args);
console.log("Logger instanciated");

const { getPermissionArrayNames } = await import("#functions/discordFunctions.js");
const { client } = await import("#utils/client.js");

client.slashCommands = new Collection();
client.consoleCommands = new Collection();
client.Cooldowns = new Map();
const permissionBitFields = [];

/**
 * Asynchronously load JavaScript files from a folder (recursive)
 * @param {string} folder The folder to load files from
 * @param {Function} callback The callback function (can be async)
 * @returns {Promise<void>}
 */
async function loadFiles(folder, callback) {
    const files = await fs.readdir(folder);

    while (files.length > 0) {
        const file = files.shift();
        const absolutePath = path.resolve(path.join(folder, file));

        const stat = await fs.lstat(absolutePath);
        if (stat.isDirectory()) {
            const newFiles = await fs.readdir(absolutePath);
            newFiles.forEach(f => files.push(path.join(file, f)));
        } else if (file.endsWith(".js")) {
            try {
                const { default: loaded } = await import(pathToFileURL(absolutePath).href);
                loaded.filePath = absolutePath;
                if (loaded.loadFileIgnore) continue;
                await callback(loaded, file);
            } catch (err) {
                console.error(`Failed to load ${absolutePath}:`, err);
            }
        }
    }
}

await loadFiles("./utils/validators/", async (validator) => {
    if (!validator.execute) {
        logger.severe(`Validator [${validator.filePath}] is missing an execute function`);
        process.exit(1);
    }
    try {
        await validator.execute();
    } catch (error) {
        logger.severe(`Validator [${validator.filePath}] failed to execute`);
        logger.error(error);
        process.exit(1);
    }
});

// Slash command handler (registered with Discord in events/client/clientReady.js)
await loadFiles("./commands/slash/", (command) => {
    try {
        if (!command.data?.name) throw new Error(`Slash command is missing its data\n${command.filePath}`);
        if (client.slashCommands.get(command.data.name)) throw new Error(`Slash command [${command.data.name}] already exists\n${command.filePath}`);
        client.slashCommands.set(command.data.name, command);
    } catch (error) {
        logger.error(`Failed to load slash command: ${error.message}`);
        process.exit(1);
    }
    if (command.permissions) permissionBitFields.push(...command.permissions);
});

console.logger([
    "--------------------------------------------------",
    "Required permissions:",
    "--------------------------------------------------",
    `${getPermissionArrayNames(permissionBitFields).join("\n") || "View Channel, Send Messages, Connect, Speak"}`,
    "--------------------------------------------------",
].join("\n"));

await loadFiles("./events/client/", (event) => {
    const register = event.once ? client.once.bind(client) : client.on.bind(client);
    register(event.name, async (...args) => {
        if (event.log) logger.event(`Event: [${event.name}] fired.`);
        await event.execute(client, logger, ...args);
    });
});

await loadFiles("./events/process/", (event) => {
    process.on(event.name, async (...args) => {
        if (event.log) logger.event(`Event: [${event.name}] fired.`);
        await event.execute(client, logger, ...args);
    });
});

await loadFiles("./events/rest/", (event) => {
    client.rest.on(event.name, async (...args) => {
        if (event.log) logger.event(`Event: [${event.name}] fired.`);
        await event.execute(client, logger, ...args);
    });
});

process.stdin.setEncoding("utf8");
await loadFiles("./events/console/", (event) => {
    if (client.consoleCommands.get(event.name)) throw new Error(`Console command [${event.name}] already exists`);
    client.consoleCommands.set(event.name, event);
});

process.stdin.on("data", async (input) => {
    const trimmedInput = input.trim();
    const args = trimmedInput.split(/ +/);
    const commandName = args.shift().toLowerCase();
    const command = client.consoleCommands.get(commandName);
    if (!command) return;
    console.logger(`---------------------------\nExecuting [${trimmedInput}]\nby        [CONSOLE]\n---------------------------`);
    try {
        await command.execute(client, logger, args);
    } catch (error) {
        logger.error(error);
    }
});

await client.login(process.env.SERVER === "dev" && process.env.DEV_TOKEN ? process.env.DEV_TOKEN : process.env.TOKEN);
