import { PermissionsBitField } from "discord.js";

/**
 * @param {bigint[] | bigint} flags
 * @returns {string[]} Permission names ("ViewChannel", "Connect"...)
 */
function getPermissionArrayNames(flags) {
    return new PermissionsBitField(flags).toArray();
}

export { getPermissionArrayNames };
