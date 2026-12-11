import dns from "node:dns/promises";
import net from "node:net";
import config from "../config/configUtils";
import * as blocklist from "../blocklist";
import { userAgent } from "./http";

/**
 * Checks internet stream URLs before FFmpeg opens them. Anyone can type a URL in /stream (and anyone can add a
 * station to Radio Browser), so without this the bot could be pointed at its own machine or network: localhost,
 * a router, a cloud metadata address. Each redirect is followed and checked here too.
 *
 * What's left: a hostname that resolves to a public address here and to a private one when FFmpeg resolves it again
 * (DNS rebinding), and HLS playlists listing private segment URLs. Users only ever get a generic error back, so they
 * can't learn what answered.
 */

/** An error whose message is safe to show to users. */
class StreamRefused extends Error {}

const MAX_REDIRECTS = 5;
const CHECK_TIMEOUT_MS = 10000;

const PRIVATE = new net.BlockList();
for (const [network, prefix] of [
    ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
    ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
    ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) PRIVATE.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [
    ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001:db8::", 32],
    ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) PRIVATE.addSubnet(network, prefix, "ipv6");

/**
 * @param address IPv4 or IPv6
 * @returns Whether it's private, loopback, link-local, reserved or multicast
 */
function isPrivateAddress(address: string): boolean {
    // IPv4-mapped IPv6 (::ffff:10.0.0.1): judge the IPv4 address
    const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1];
    if (mapped) return isPrivateAddress(mapped);
    const family = net.isIP(address);
    if (!family) return true;
    return PRIVATE.check(address, family === 4 ? "ipv4" : "ipv6");
}

/**
 * Throws a StreamRefused unless the URL is http(s), not blocked, and its host only resolves to public addresses.
 * @param url
 */
async function checkHop(url: URL) {
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new StreamRefused("only http and https streams can be played");
    if (blocklist.blocked("stream", url.href)) throw new StreamRefused("this stream is blocked on this bot");
    if (config.get("radio")?.allowPrivateStreamUrls) return;
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const addresses = net.isIP(host)
        ? [host]
        : await dns.lookup(host, { all: true, verbatim: true }).then((found) => found.map((entry) => entry.address)).catch(() => {
            throw new StreamRefused("the stream's address doesn't exist");
        });
    if (!addresses.length || addresses.some(isPrivateAddress)) throw new StreamRefused("that address isn't on the public internet");
}

/**
 * The status and headers of a URL, without downloading it. HEAD first: a GET counts as a listener, and some servers
 * (SomaFM) then refuse the real connection that follows. Servers that don't answer HEAD properly (BBC: 400) get a GET,
 * dropped as soon as the headers arrive.
 * @param url
 * @returns null if neither worked
 */
async function peek(url: URL): Promise<Response | null> {
    const request = (method: "HEAD" | "GET") => fetch(url, { method, redirect: "manual", headers: { "User-Agent": userAgent(), "Icy-MetaData": "1" }, signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
    const head = await request("HEAD").catch(() => null);
    if (head && head.status < 400) return head;
    const get = await request("GET").catch(() => null);
    await get?.body?.cancel().catch(() => null);
    return get ?? head;
}

/**
 * Checks a stream URL and the redirects it leads to.
 * @param input
 * @returns The URL to give FFmpeg (after redirects)
 */
async function checkStreamUrl(input: string): Promise<string> {
    let url: URL;
    try {
        url = new URL(input);
    } catch {
        throw new StreamRefused("that URL isn't valid");
    }
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        await checkHop(url);
        const response = await peek(url);
        // Shoutcast v1 answers "ICY 200 OK", which fetch can't parse, and some servers are just slow: FFmpeg tries the
        // (already checked) URL itself
        if (!response) return url.href;
        const location = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
        if (!location) return url.href;
        try {
            url = new URL(location, url);
        } catch {
            throw new StreamRefused("the stream redirects to an invalid address");
        }
    }
    throw new StreamRefused("the stream redirects too many times");
}

export { StreamRefused, checkStreamUrl, isPrivateAddress };
