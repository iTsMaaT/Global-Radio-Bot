const { SlashCommandBuilder, InteractionContextType, MessageFlags, ActionRowBuilder, StringSelectMenuBuilder } = require("discord.js");
const embedGenerator = require("@utils/helpers/embedGenerator");
const favorites = require("@radio/favorites");
const saved = require("@radio/saved");
const { RadioSession } = require("@radio/session");
const { saveFavorite } = require("@radio/components");
const { playSaved, runPlayCommand, UserError, clip } = require("@radio/play");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("favorite")
        .setDescription("Your favorite stations and frequencies")
        .setContexts(InteractionContextType.Guild)
        .addSubcommand((sub) => sub
            .setName("add")
            .setDescription("Save what's playing now")
            .addStringOption((option) => option.setName("name").setDescription("Name it (default: the station or frequency)").setMaxLength(90)))
        .addSubcommand((sub) => sub
            .setName("play")
            .setDescription("Play one of your favorites")
            .addStringOption((option) => option.setName("name").setDescription("Pick one").setRequired(true).setAutocomplete(true)))
        .addSubcommand((sub) => sub.setName("list").setDescription("Show your favorites"))
        .addSubcommand((sub) => sub
            .setName("remove")
            .setDescription("Remove a favorite")
            .addStringOption((option) => option.setName("name").setDescription("Pick one").setRequired(true).setAutocomplete(true))),
    category: "radio",
    cooldown: 3000,
    /**
     * @param {import("discord.js").AutocompleteInteraction} interaction
     */
    async autocomplete(interaction) {
        const found = favorites.search(interaction.user.id, interaction.options.getFocused()).slice(0, 25);
        await interaction.respond(found.map((favorite) => ({ name: clip(`${favorite.name} — ${saved.title(favorite.source)}`, 100), value: String(favorite.id) })));
    },
    /**
     * @param {import("@utils/log")} logger
     * @param {import("discord.js").Client} client
     * @param {import("discord.js").ChatInputCommandInteraction} interaction
     */
    async execute(logger, client, interaction) {
        const subcommand = interaction.options.getSubcommand();
        const userId = interaction.user.id;

        if (subcommand === "add") {
            const session = RadioSession.get(interaction.guildId);
            if (!session?.source) return interaction.reply({ embeds: [embedGenerator.info("Nothing is playing: start something, then save it.")], flags: MessageFlags.Ephemeral });
            return interaction.reply({ embeds: [saveFavorite(interaction, session, interaction.options.getString("name"))], flags: MessageFlags.Ephemeral });
        }

        if (subcommand === "play") {
            return runPlayCommand(interaction, async () => {
                const favorite = favorites.find(userId, interaction.options.getString("name", true));
                if (!favorite) throw new UserError("That's not one of your favorites: pick one from the list.");
                return playSaved(interaction, favorite.source);
            });
        }

        if (subcommand === "remove") {
            const favorite = favorites.find(userId, interaction.options.getString("name", true));
            if (!favorite || !favorites.remove(userId, favorite.id))
                return interaction.reply({ embeds: [embedGenerator.warning("That's not one of your favorites.")], flags: MessageFlags.Ephemeral });
            return interaction.reply({ embeds: [embedGenerator.info({ description: `Removed **${favorite.name}**.` })], flags: MessageFlags.Ephemeral });
        }

        // list
        const all = favorites.list(userId);
        if (!all.length)
            return interaction.reply({ embeds: [embedGenerator.info({ description: "No favorites yet. While something plays, press ⭐ **Save** or use `/favorite add`." })], flags: MessageFlags.Ephemeral });
        const embed = embedGenerator.info({
            title: `⭐ Your favorites (${all.length}/${favorites.maxFavorites()})`,
            description: clip(all.map((favorite) => `**${favorite.name}** · ${saved.title(favorite.source)}`).join("\n"), 4096),
        }).setFooter({ text: "Pick one below to play it in your voice channel" });
        const menu = new StringSelectMenuBuilder()
            .setCustomId("radio:favorite")
            .setPlaceholder("Play a favorite...")
            .addOptions(all.slice(0, 25).map((favorite) => ({ label: clip(favorite.name, 100), description: clip(saved.title(favorite.source), 100), value: String(favorite.id) })));
        await interaction.reply({ embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)], flags: MessageFlags.Ephemeral });
    },
};
