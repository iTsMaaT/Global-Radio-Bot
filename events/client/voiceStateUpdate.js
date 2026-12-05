const { Events } = require("discord.js");
const { RadioSession } = require("@radio/session");

module.exports = {
    name: Events.VoiceStateUpdate,
    once: false,
    log: false,
    /**
     * Leaves channels nobody listens in anymore, and cleans up when the bot gets disconnected.
     * @param {import("discord.js").Client} client
     * @param {object} logger
     * @param {import("discord.js").VoiceState} oldState
     * @param {import("discord.js").VoiceState} newState
     */
    async execute(client, logger, oldState, newState) {
        const session = RadioSession.get(newState.guild.id);
        if (!session) return;

        if (newState.id === client.user.id) {
            // Kicked out of the channel
            if (!newState.channelId) return session.destroy();
            // Moved by someone
            if (newState.channel && newState.channelId !== session.channel.id) session.channel = newState.channel;
        }
        if (oldState.channelId === session.channel.id || newState.channelId === session.channel.id) session.checkAlone();
    },
};
