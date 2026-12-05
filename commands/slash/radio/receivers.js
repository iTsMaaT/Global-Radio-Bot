const { SlashCommandBuilder, InteractionContextType } = require("discord.js");
const embedGenerator = require("@utils/helpers/embedGenerator");
const directory = require("@radio/directory");
const receiverStats = require("@radio/receiverStats");
const { parseFrequency, resolveMode, formatFrequency, bandFor, MODES } = require("@radio/bands");
const { shortLabel } = require("@radio/geo");
const { listenerPlace, runPlayCommand, UserError, clip } = require("@radio/play");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("receivers")
        .setDescription("Which public receivers can play a frequency (closest to you first)")
        .setContexts(InteractionContextType.Guild)
        .addStringOption((option) => option.setName("frequency").setDescription("Like 6070 kHz, 101.1, 145.5").setRequired(true).setMaxLength(20))
        .addStringOption((option) => option.setName("mode").setDescription("Modulation (default: auto)").addChoices(
            { name: "Auto", value: "auto" }, { name: "AM", value: "am" }, { name: "USB", value: "usb" }, { name: "LSB", value: "lsb" },
            { name: "CW", value: "cw" }, { name: "Narrow FM", value: "nfm" }, { name: "Wide FM", value: "wfm" },
        ))
        .addStringOption((option) => option.setName("location").setDescription("Where you are. Defaults to your /location").setMaxLength(200)),
    category: "radio",
    cooldown: 4000,
    /**
     * @param {import("@utils/log")} logger
     * @param {import("discord.js").Client} client
     * @param {import("discord.js").ChatInputCommandInteraction} interaction
     */
    async execute(logger, client, interaction) {
        await runPlayCommand(interaction, async () => {
            const input = interaction.options.getString("frequency", true);
            const frequency = parseFrequency(input);
            if (!frequency) throw new UserError(`I don't understand the frequency **${input}**.`);
            const mode = resolveMode(interaction.options.getString("mode"), frequency);
            const place = await listenerPlace(interaction);
            await directory.refresh();
            const receivers = directory.findReceivers({ frequency, mode, location: place });
            const stats = directory.stats();
            const header = `${formatFrequency(frequency)} ${MODES[mode].name} · ${bandFor(frequency).name}`;
            if (!receivers.length) throw new UserError(`No public receiver covers ${header} right now (out of ${stats.kiwisdr + stats.openwebrx}).`);

            const range = directory.localRange(frequency);
            const lines = receivers.slice(0, 15).map((receiver) => {
                const distance = receiver.distance !== null ? `**${Math.round(receiver.distance)} km**` : "";
                const users = receiver.type === "kiwisdr" ? ` · ${receiver.users}/${receiver.usersMax} users` : "";
                const tooFar = range !== null && receiver.distance !== null && receiver.distance > range ? " ⚠️ too far" : "";
                const record = receiverStats.summary(receiver.url);
                return clip(`${distance}${distance ? " · " : ""}[${clip(receiver.name, 70)}](${receiver.url}) · ${receiver.type === "kiwisdr" ? "KiwiSDR" : "OpenWebRX"}${users}${record ? ` · ${record}` : ""}${tooFar}`, 300);
            });
            const embed = embedGenerator.info({
                title: clip(`📡 ${receivers.length} receivers for ${header}`, 256),
                description: lines.join("\n").slice(0, 4096),
            }).setFooter({ text: place ? `Distances from ${clip(shortLabel(place.label), 100)}` : "Set /location to sort by distance" });
            return { embeds: [embed] };
        });
    },
};
