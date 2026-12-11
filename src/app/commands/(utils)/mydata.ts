import type { ChatInputCommandContext } from "commandkit";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import config from "../../../utils/config/configUtils";
import embedGenerator from "../../../utils/helpers/embedGenerator";
import * as userData from "../../../utils/userData";
import { policyLinks } from "../../../utils/links";
import { shortLabel } from "../../../utils/radio/geo";
import { clip } from "../../../utils/radio/play";

export const settings: CommandSettings = { cooldown: 5000 };

const CONFIRM_TIMEOUT_MS = 60000;

// Works in DMs too: the data is per user, not per server
$: SlashCommand("See or delete what the bot stores about you");

$: SubCommand("What the bot stores about you");
export async function view({ interaction }: ChatInputCommandContext) {
    const data = userData.summary(interaction.user.id);
    const retentionDays = config.get("radio")?.historyRetentionDays ?? 90;
    const favoriteNames = data.favorites.slice(0, 10).map((favorite) => `• ${favorite.name}`).join("\n");
    const embed = embedGenerator.info({
        title: "🔒 Your data",
        description: [
            `**Saved location:** ${data.location ? clip(shortLabel(data.location.label), 200) : "none"}`,
            `**Favorites:** ${data.favorites.length}${favoriteNames ? `\n${favoriteNames}${data.favorites.length > 10 ? "\n…" : ""}` : ""}`,
            `**History entries you started:** ${data.historyEntries} (shown in \`/history\` on the server where you played them${retentionDays > 0 ? `, deleted after ${retentionDays} days` : ""})`,
            "",
            "Nothing else is stored. Commands are written to the bot's console log for troubleshooting.",
            "`/mydata erase` deletes all of it. `/location clear` and `/favorite remove` delete parts of it.",
            policyLinks(),
        ].filter((line) => line !== null).join("\n"),
    });
    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}

$: SubCommand("Delete everything the bot stores about you (location, favorites, history)");
export async function erase({ interaction }: ChatInputCommandContext) {
    const data = userData.summary(interaction.user.id);
    if (!data.location && !data.favorites.length && !data.historyEntries)
        return interaction.reply({ embeds: [embedGenerator.info("The bot doesn't store anything about you.")], flags: MessageFlags.Ephemeral });

    const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("mydata:confirm").setLabel("Delete everything").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId("mydata:cancel").setLabel("Cancel").setStyle(ButtonStyle.Secondary),
    );
    const response = await interaction.reply({
        embeds: [embedGenerator.warning({
            description: `This deletes your saved location${data.location ? "" : " (none)"}, your **${data.favorites.length}** favorites and the **${data.historyEntries}** history entries you started. It can't be undone.`,
        })],
        components: [buttons],
        flags: MessageFlags.Ephemeral,
        withResponse: true,
    });
    const message = response.resource?.message;
    const pressed = await message?.awaitMessageComponent({
        componentType: ComponentType.Button,
        filter: (button) => button.user.id === interaction.user.id,
        time: CONFIRM_TIMEOUT_MS,
    }).catch(() => null);

    if (!pressed) return interaction.editReply({ embeds: [embedGenerator.info("Nothing was deleted (no answer).")], components: [] }).catch(() => null);
    if (pressed.customId !== "mydata:confirm") return pressed.update({ embeds: [embedGenerator.info("Nothing was deleted.")], components: [] });

    const deleted = userData.deleteAll(interaction.user.id);
    await pressed.update({
        embeds: [embedGenerator.success({
            description: `🗑️ Deleted${deleted.location ? " your saved location," : ""} ${deleted.favorites} favorites and ${deleted.historyEntries} history entries.`,
        })],
        components: [],
    });
}
