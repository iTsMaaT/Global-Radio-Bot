const { SlashCommandBuilder, InteractionContextType, MessageFlags } = require("discord.js");
const embedGenerator = require("@utils/helpers/embedGenerator");
const config = require("@utils/config/configUtils");
const { RadioSession } = require("@radio/session");
const { startScan } = require("@radio/components");
const { nowPlayingMessage } = require("@radio/play");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("scan")
        .setDescription("Scan the band: stop on each signal for a while, then move on")
        .setContexts(InteractionContextType.Guild)
        .addSubcommand((sub) => sub
            .setName("start")
            .setDescription("Start scanning from the current frequency")
            .addIntegerOption((option) => option.setName("seconds").setDescription("Time on each signal (default 15)").setMinValue(3).setMaxValue(300))
            .addStringOption((option) => option.setName("direction").setDescription("Up or down (default: up)").addChoices(
                { name: "Up", value: "up" }, { name: "Down", value: "down" },
            )))
        .addSubcommand((sub) => sub.setName("stop").setDescription("Stop scanning (stay on the current frequency)")),
    category: "radio",
    cooldown: 3000,
    /**
     * @param {import("@utils/log")} logger
     * @param {import("discord.js").Client} client
     * @param {import("discord.js").ChatInputCommandInteraction} interaction
     */
    async execute(logger, client, interaction) {
        const session = RadioSession.get(interaction.guildId);
        const reply = (embed) => interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        if (session?.source?.type !== "sdr") return reply(embedGenerator.info("Tune a frequency first (`/tune`, `/am`, `/fm`): scanning doesn't work on internet streams."));
        const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
        if (member?.voice.channelId !== session.channel.id) return reply(embedGenerator.warning(`Join ${session.channel} to control the radio.`));

        if (interaction.options.getSubcommand() === "stop") {
            if (!session.scan) return reply(embedGenerator.info("Not scanning."));
            session.stopSeeking(`stopped by ${interaction.user.username}`);
            return interaction.reply(nowPlayingMessage(session, "🔎 Scan stopped."));
        }

        const seconds = interaction.options.getInteger("seconds") ?? config.get("radio")?.scanDwellSeconds ?? 15;
        const direction = interaction.options.getString("direction") === "down" ? -1 : 1;
        await interaction.reply(nowPlayingMessage(session, `🔎 Scanning ${direction > 0 ? "up" : "down"} the band...`));
        const message = await interaction.fetchReply();
        startScan(session, message, direction, seconds * 1000);
    },
};
