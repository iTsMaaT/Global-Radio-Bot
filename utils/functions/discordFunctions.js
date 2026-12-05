const { PermissionsBitField } = require("discord.js");

/**
 * @param {bigint[] | bigint} flags
 * @returns {string[]} Permission names ("ViewChannel", "Connect"...)
 */
function getPermissionArrayNames(flags) {
    return new PermissionsBitField(flags).toArray();
}

module.exports = { getPermissionArrayNames };
