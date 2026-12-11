import { PermissionsBitField } from "discord.js";

/**
 * @param flags
 * @returns Permission names ("ViewChannel", "Connect"...)
 */
function getPermissionArrayNames(flags: bigint[] | bigint): string[] {
    return new PermissionsBitField(flags).toArray();
}

export { getPermissionArrayNames };
