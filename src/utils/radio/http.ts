import config from "../config/configUtils";

/** @returns */
function userAgent(): string {
    return config.get("radio")?.userAgent ?? "GlobalRadioBot/1.0";
}

/**
 * fetch() with the bot's User-Agent and a timeout.
 * @param url
 * @param [options]
 */
async function request(url: string | URL, options: RequestInit & { timeout?: number } = {}): Promise<Response> {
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
 * @param url
 * @param [options]
 */
async function getJson(url: string | URL, options?: RequestInit & { timeout?: number }): Promise<any> {
    return (await request(url, options)).json();
}

/**
 * @param url
 * @param [options]
 */
async function getText(url: string | URL, options?: RequestInit & { timeout?: number }): Promise<string> {
    return (await request(url, options)).text();
}

export { request, getJson, getText, userAgent };
