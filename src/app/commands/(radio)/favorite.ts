import type { ChatInputCommandContext } from "commandkit";
import { ApplicationCommandOptionType, InteractionContextType, MessageFlags, ActionRowBuilder, StringSelectMenuBuilder } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import { choices } from "../../../utils/autocomplete";
import embedGenerator from "../../../utils/helpers/embedGenerator";
import * as favorites from "../../../utils/radio/favorites";
import * as saved from "../../../utils/radio/saved";
import { RadioSession } from "../../../utils/radio/session";
import { saveFavorite } from "../../../utils/radio/components";
import { playSaved, runPlayCommand, UserError, clip } from "../../../utils/radio/play";

export const settings: CommandSettings = { cooldown: 3000 };

/** The user's favorites matching what they typed */
const favoriteChoices = choices(({ interaction }) => favorites.search(interaction.user.id, interaction.options.getFocused())
    .map((entry) => ({ name: clip(`${entry.name} — ${saved.title(entry.source)}`, 100), value: String(entry.id) })));

$: SlashCommand("Your favorite stations and frequencies", { contexts: [InteractionContextType.Guild] });
export default function favorite() {}

$: SubCommand("Save what's playing now");
export async function add({ interaction }: ChatInputCommandContext) {
    const name = $param(ApplicationCommandOptionType.String, { description: "Name it (default: the station or frequency)", max_length: 90 });

    const session = interaction.guildId ? RadioSession.get(interaction.guildId) : null;
    if (!session?.source) return interaction.reply({ embeds: [embedGenerator.info("Nothing is playing: start something, then save it.")], flags: MessageFlags.Ephemeral });
    await interaction.reply({ embeds: [saveFavorite(interaction, session, name ?? null)], flags: MessageFlags.Ephemeral });
}

$: SubCommand("Play one of your favorites");
export async function play({ interaction }: ChatInputCommandContext) {
    const name = $param(ApplicationCommandOptionType.String, { description: "Pick one", required: true, autocomplete: favoriteChoices });

    await runPlayCommand(interaction, async () => {
        const found = favorites.find(interaction.user.id, name);
        if (!found) throw new UserError("That's not one of your favorites: pick one from the list.");
        return playSaved(interaction, found.source);
    });
}

$: SubCommand("Show your favorites");
export async function list({ interaction }: ChatInputCommandContext) {
    const all = favorites.list(interaction.user.id);
    if (!all.length)
        return interaction.reply({ embeds: [embedGenerator.info({ description: "No favorites yet. While something plays, press ⭐ **Save** or use `/favorite add`." })], flags: MessageFlags.Ephemeral });
    const embed = embedGenerator.info({
        title: `⭐ Your favorites (${all.length}/${favorites.maxFavorites()})`,
        description: clip(all.map((entry) => `**${entry.name}** · ${saved.title(entry.source)}`).join("\n"), 4096),
    }).setFooter({ text: "Pick one below to play it in your voice channel" });
    const menu = new StringSelectMenuBuilder()
        .setCustomId("radio:favorite")
        .setPlaceholder("Play a favorite...")
        .addOptions(all.slice(0, 25).map((entry) => ({ label: clip(entry.name, 100), description: clip(saved.title(entry.source), 100), value: String(entry.id) })));
    await interaction.reply({ embeds: [embed], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)], flags: MessageFlags.Ephemeral });
}

$: SubCommand("Remove a favorite");
export async function remove({ interaction }: ChatInputCommandContext) {
    const name = $param(ApplicationCommandOptionType.String, { description: "Pick one", required: true, autocomplete: favoriteChoices });

    const userId = interaction.user.id;
    const found = favorites.find(userId, name);
    if (!found || !favorites.remove(userId, found.id))
        return interaction.reply({ embeds: [embedGenerator.warning("That's not one of your favorites.")], flags: MessageFlags.Ephemeral });
    await interaction.reply({ embeds: [embedGenerator.info({ description: `Removed **${found.name}**.` })], flags: MessageFlags.Ephemeral });
}
