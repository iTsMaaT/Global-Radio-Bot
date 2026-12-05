const config = require("@utils/config/configUtils");

/** @returns {string} */
function userAgent() {
    return config.get("radio")?.userAgent ?? "GlobalRadioBot/1.0";
}

/**
 * fetch() with the bot's User-Agent and a timeout.
 * @param {string | URL} url
 * @param {RequestInit & { timeout?: number }} [options]
 * @returns {Promise<Response>}
 */
async function request(url, options = {}) {
    const { timeout = 15000, headers = {}, ...rest } = options;
    const response = await fetch(url, {
        ...rest,
        headers: { "User-Agent": userAgent(), ...headers },
        signal: rest.signal ?? AbortSignal.timeout(timeout),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status} from ${new URL(url).host}`);
    return response;
}

/**
 * @param {string | URL} url
 * @param {RequestInit & { timeout?: number }} [options]
 * @returns {Promise<any>}
 */
async function getJson(url, options) {
    return (await request(url, options)).json();
}

/**
 * @param {string | URL} url
 * @param {RequestInit & { timeout?: number }} [options]
 * @returns {Promise<string>}
 */
async function getText(url, options) {
    return (await request(url, options)).text();
}

module.exports = { request, getJson, getText, userAgent };
