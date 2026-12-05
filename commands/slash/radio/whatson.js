const { SlashCommandBuilder, InteractionContextType, ActionRowBuilder, StringSelectMenuBuilder } = require("discord.js");
const embedGenerator = require("@utils/helpers/embedGenerator");
const schedule = require("@radio/schedule");
const { RadioSession } = require("@radio/session");
const { parseFrequency, formatFrequency, MHz } = require("@radio/bands");
const { runPlayCommand, UserError, clip } = require("@radio/play");

/** Broadcast bands, in kHz */
const BANDS = {
    lw: { name: "Longwave", low: 148, high: 284 },
    mw: { name: "Mediumwave", low: 520, high: 1710 },
    "120m": { name: "120 m", low: 2300, high: 2500 },
    "90m": { name: "90 m", low: 3200, high: 3400 },
    "75m": { name: "75 m", low: 3900, high: 4000 },
    "60m": { name: "60 m", low: 4750, high: 5060 },
    "49m": { name: "49 m", low: 5900, high: 6200 },
    "41m": { name: "41 m", low: 7200, high: 7450 },
    "31m": { name: "31 m", low: 9400, high: 9900 },
    "25m": { name: "25 m", low: 11600, high: 12100 },
    "22m": { name: "22 m", low: 13570, high: 13870 },
    "19m": { name: "19 m", low: 15100, high: 15800 },
    "16m": { name: "16 m", low: 17480, high: 17900 },
    "15m": { name: "15 m", low: 18900, high: 19020 },
    "13m": { name: "13 m", low: 21450, high: 21850 },
    "11m": { name: "11 m", low: 25670, high: 26100 },
};

/**
 * @param {ReturnType<typeof schedule.onAirNow>} entries
 * @returns {ActionRowBuilder<StringSelectMenuBuilder> | null} Pick a frequency to tune it
 */
function tuneMenu(entries) {
    const byFrequency = new Map();
    for (const entry of entries) if (!byFrequency.has(entry.khz)) byFrequency.set(entry.khz, entry);
    const options = [...byFrequency.values()].slice(0, 25).map((entry) => ({
        label: clip(`${entry.khz} kHz · ${entry.station}`, 100),
        description: clip([schedule.languageName(entry.language.split(",")[0]), entry.target && `→ ${entry.target}`].filter(Boolean).join(" "), 100) || undefined,
        value: String(entry.khz),
    }));
    if (!options.length) return null;
    return new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId("radio:whatson").setPlaceholder("Tune one in...").addOptions(options));
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("whatson")
        .setDescription("Shortwave and AM broadcast schedules (EiBi): what's on the air")
        .setContexts(InteractionContextType.Guild)
        .addSubcommand((sub) => sub
            .setName("now")
            .setDescription("Broadcasts on the air right now")
            .addStringOption((option) => option.setName("band").setDescription("Broadcast band").addChoices(
                ...Object.entries(BANDS).map(([value, band]) => ({ name: `${band.name} (${band.low}-${band.high} kHz)`, value })),
            ))
            .addStringOption((option) => option.setName("language").setDescription("Like English, French, Spanish").setMaxLength(30))
            .addStringOption((option) => option.setName("station").setDescription("Station name contains...").setMaxLength(60)))
        .addSubcommand((sub) => sub
            .setName("frequency")
            .setDescription("Everything scheduled on a frequency today")
            .addStringOption((option) => option.setName("frequency").setDescription("Like 9395 or 6070 kHz (default: what's playing)").setMaxLength(20))),
    category: "radio",
    cooldown: 3000,
    /**
     * @param {import("@utils/log")} logger
     * @param {import("discord.js").Client} client
     * @param {import("discord.js").ChatInputCommandInteraction} interaction
     */
    async execute(logger, client, interaction) {
        await runPlayCommand(interaction, async () => {
            const info = schedule.info();
            if (!info.entries) throw new UserError("The broadcast schedule is still loading, try again in a minute.");
            const footer = { text: `Schedule: EiBi ${info.file?.toUpperCase() ?? ""} (eibispace.de) · times in UTC · pick one to tune it` };

            if (interaction.options.getSubcommand() === "frequency") {
                const input = interaction.options.getString("frequency");
                const session = RadioSession.get(interaction.guildId);
                // A bare number is kHz here
                const frequency = input
                    ? /^\d+$/.test(input.trim()) ? Number(input.trim()) * 1000 : parseFrequency(input)
                    : session?.source?.type === "sdr" ? session.source.frequency : null;
                if (!frequency) throw new UserError(input ? `I don't understand the frequency **${input}**.` : "Give a frequency, or tune one first.");
                if (frequency > 30 * MHz) throw new UserError("The schedule only covers longwave, mediumwave and shortwave (under 30 MHz).");

                const entries = schedule.onFrequency(frequency);
                if (!entries.length) throw new UserError(`Nothing scheduled within 1 kHz of ${formatFrequency(frequency)} this season.`);
                const now = new Date();
                const lines = entries.map((entry) => {
                    const status = schedule.onAir(entry, now);
                    return `${status === true ? "🟢" : status === "irregular" ? "⚪" : "▫️"} ${entry.khz !== frequency / 1000 ? `${entry.khz} kHz · ` : ""}${schedule.describe(entry)}`;
                });
                const embed = embedGenerator.info({
                    title: `🗓️ Scheduled on ${formatFrequency(frequency)}`,
                    description: clip(lines.join("\n"), 4096),
                }).setFooter({ text: "🟢 on the air now · ⚪ irregular · times in UTC · Schedule: EiBi (eibispace.de)" });
                const menu = tuneMenu(entries);
                return { embeds: [embed], components: menu ? [menu] : [] };
            }

            const bandKey = interaction.options.getString("band");
            const language = interaction.options.getString("language");
            const station = interaction.options.getString("station");
            const band = bandKey ? BANDS[bandKey] : null;

            // No filter: how busy each band is
            if (!band && !language && !station) {
                const all = schedule.onAirNow({ lowKhz: 148, highKhz: 30000 });
                const counts = Object.values(BANDS).map((b) => ({ ...b, count: all.filter((entry) => entry.khz >= b.low && entry.khz <= b.high).length }));
                const embed = embedGenerator.info({
                    title: `🗓️ ${all.length} scheduled broadcasts on the air now`,
                    description: counts.map((b) => `**${b.name}** (${b.low}-${b.high} kHz): ${b.count}`).join("\n")
                        + "\n\nNarrow it down with the `band`, `language` or `station` options.",
                }).setFooter(footer);
                return { embeds: [embed] };
            }

            const entries = schedule.onAirNow({ lowKhz: band?.low ?? 148, highKhz: band?.high ?? 30000, language, query: station });
            if (!entries.length) throw new UserError("Nothing scheduled matches right now. Try another band or language.");
            const lines = entries.slice(0, 30).map((entry) => `\`${String(entry.khz).padStart(5)}\` ${entry.irregular ? "⚪ " : ""}${schedule.describe(entry)}`);
            const embed = embedGenerator.info({
                title: clip(`🗓️ On the air now${band ? ` · ${band.name}` : ""}${language ? ` · ${language}` : ""}${station ? ` · "${station}"` : ""}`, 256),
                description: clip(lines.join("\n") + (entries.length > 30 ? `\n…and ${entries.length - 30} more` : ""), 4096),
            }).setFooter(footer);
            const menu = tuneMenu(entries);
            return { embeds: [embed], components: menu ? [menu] : [] };
        });
    },
};
