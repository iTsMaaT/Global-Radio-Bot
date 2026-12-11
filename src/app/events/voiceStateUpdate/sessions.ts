import type { Client, VoiceState } from "discord.js";
import { RadioSession } from "../../../utils/radio/session";

/**
 * Leaves channels nobody listens in anymore, and cleans up when the bot gets disconnected.
 */
export default function sessions(oldState: VoiceState, newState: VoiceState, client: Client<true>) {
    const session = RadioSession.get(newState.guild.id);
    if (!session) return;

    if (newState.id === client.user.id) {
        // Kicked out of the channel
        if (!newState.channelId) return session.destroy();
        // Moved by someone
        if (newState.channel && newState.channelId !== session.channel.id) session.channel = newState.channel;
    }
    if (oldState.channelId === session.channel.id || newState.channelId === session.channel.id) session.checkAlone();
}
