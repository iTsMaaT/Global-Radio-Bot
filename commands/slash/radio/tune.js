const { SlashCommandBuilder, InteractionContextType } = require("discord.js");
const { parseFrequency, resolveMode, MODES } = require("@radio/bands");
const directory = require("@radio/directory");
const { listenerPlace, tune, runPlayCommand, UserError, clip } = require("@radio/play");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("tune")
        .setDescription("Tune any frequency: longwave, AM, shortwave, CB, ham, airband, marine, FM...")
        .setContexts(InteractionContextType.Guild)
        .addStringOption((option) => option.setName("frequency").setDescription("Like 6070 kHz, 14.2 MHz, 198k, 121.5 (no unit: kHz for whole numbers, MHz under 30 or with decimals)").setRequired(true).setMaxLength(20))
        .addStringOption((option) => option.setName("mode").setDescription("Modulation (default: the usual one for that band)").addChoices(
            { name: "Auto", value: "auto" },
            { name: "AM", value: "am" },
            { name: "Synchronous AM (KiwiSDR)", value: "sam" },
            { name: "USB (upper sideband)", value: "usb" },
            { name: "LSB (lower sideband)", value: "lsb" },
            { name: "CW (morse)", value: "cw" },
            { name: "Narrow FM (two-way radio)", value: "nfm" },
            { name: "Wide FM (broadcast)", value: "wfm" },
            { name: "DMR (digital voice, OpenWebRX)", value: "dmr" },
            { name: "D-Star (digital voice, OpenWebRX)", value: "dstar" },
            { name: "Yaesu Fusion / YSF (digital voice, OpenWebRX)", value: "ysf" },
            { name: "NXDN (digital voice, OpenWebRX)", value: "nxdn" },
            { name: "M17 (digital voice, OpenWebRX)", value: "m17" },
            { name: "FreeDV (digital HF voice, OpenWebRX)", value: "freedv" },
            { name: "DRM (digital shortwave, OpenWebRX, experimental)", value: "drm" },
            { name: "DAB+ (digital radio, OpenWebRX, experimental)", value: "dab" },
            { name: "HD Radio (OpenWebRX, experimental)", value: "hdr" },
        ))
        .addStringOption((option) => option.setName("location").setDescription("Where you are, to use a receiver near you. Defaults to your /location").setMaxLength(200))
        .addStringOption((option) => option.setName("receiver").setDescription("Use this receiver only").setAutocomplete(true).setMaxLength(300)),
    category: "radio",
    cooldown: 5000,
    cooldownGroup: "play",
    /**
     * @param {import("discord.js").AutocompleteInteraction} interaction
     */
    async autocomplete(interaction) {
        await directory.refresh();
        const query = interaction.options.getFocused();
        const frequency = parseFrequency(interaction.options.getString("frequency") ?? "");
        const mode = frequency ? resolveMode(interaction.options.getString("mode"), frequency) : null;
        const receivers = directory.searchReceivers(query, 500)
            .filter((receiver) => !frequency || directory.covers(receiver, frequency, mode))
            .slice(0, 25);
        await interaction.respond(receivers.map((receiver) => ({
            name: clip(`${receiver.type === "kiwisdr" ? "Kiwi" : "OWRX"} · ${receiver.name}${receiver.location ? ` · ${receiver.location}` : ""}`, 100),
            value: receiver.url.slice(0, 100),
        })));
    },
    /**
     * @param {import("@utils/log")} logger
     * @param {import("discord.js").Client} client
     * @param {import("discord.js").ChatInputCommandInteraction} interaction
     */
    async execute(logger, client, interaction) {
        await runPlayCommand(interaction, async () => {
            const input = interaction.options.getString("frequency", true);
            const frequency = parseFrequency(input);
            if (!frequency) throw new UserError(`I don't understand the frequency **${input}**. Try \`6070 kHz\`, \`14.2 MHz\` or \`101.1\`.`);
            const mode = resolveMode(interaction.options.getString("mode"), frequency);
            if (!MODES[mode]) throw new UserError("Unknown mode.");
            const place = await listenerPlace(interaction);
            return tune(interaction, { frequency, mode, place, receiverUrl: interaction.options.getString("receiver") });
        });
    },
};
