(async () => {
    const Discord = require("discord.js");
    const dotenv = require("dotenv");
    dotenv.config({ quiet: true });
    require("module-alias/register");

    const logger = require("@utils/log");
    console.warner = console.warn;
    console.logger = console.log;
    console.log = (message, ...args) => logger.console(message, ...args);
    console.warn = (message, ...args) => logger.warning(message, ...args);
    console.error = (message, ...args) => logger.error(message, ...args);
    console.info = (message, ...args) => logger.info(message, ...args);
    console.debug = (message, ...args) => logger.debug(message, ...args);
    console.log("Logger instanciated");

    const { Client, GatewayIntentBits, Partials } = require("discord.js");
    const { getPermissionArrayNames } = require("@functions/discordFunctions");

    const fs = require("fs").promises;
    const path = require("path");

    const client = new Client({
        intents: [
            GatewayIntentBits.Guilds,
            // Joining voice channels and seeing who is in them
            GatewayIntentBits.GuildVoiceStates,
        ],
        partials: [Partials.Channel],
        shards: "auto",
        allowedMentions: { parse: ["users"], repliedUser: false },
    });

    module.exports = { client };

    client.slashCommands = new Discord.Collection();
    client.consoleCommands = new Discord.Collection();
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
                    const loaded = require(absolutePath);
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
})();
