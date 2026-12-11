import { Client, GatewayIntentBits, Partials } from "discord.js";

// The bot's Discord client, in its own module so helpers can use it without importing src/app.ts (which starts the bot)
export const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        // Joining voice channels and seeing who is in them
        GatewayIntentBits.GuildVoiceStates,
    ],
    partials: [Partials.Channel],
    shards: "auto",
    allowedMentions: { parse: ["users"], repliedUser: false },
});
