// CommandKit entry point: exports the Discord client. CommandKit loads .env, loads src/app/commands and
// src/app/events, registers the slash commands and logs in.
import logger from "./utils/log";

// Each internet stream decoded by node-av waits on network reads in libuv's thread pool (4 threads by default).
// Set before anything uses the pool; UV_THREADPOOL_SIZE in .env overrides it (CommandKit loads .env before this file)
process.env.UV_THREADPOOL_SIZE ??= "32";

console.warner = console.warn;
console.logger = console.log;
console.log = (message, ...args) => logger.console(message, ...args);
console.warn = (message, ...args) => logger.warning(message, ...args);
console.error = (message, ...args) => logger.error(message, ...args);
console.info = (message, ...args) => logger.info(message, ...args);
console.debug = (message, ...args) => logger.debug(message, ...args);
console.log("Logger instanciated");

const { default: checkENV } = await import("./utils/validators/checkENV");
const { default: checkAudio } = await import("./utils/validators/checkAudio");
checkENV.execute();
await checkAudio.execute();

const { client } = await import("./utils/client");
const { setupRuntime } = await import("./runtime");
setupRuntime(client);

client.token = process.env.SERVER === "dev" && process.env.DEV_TOKEN ? process.env.DEV_TOKEN : process.env.TOKEN!;

export default client;
