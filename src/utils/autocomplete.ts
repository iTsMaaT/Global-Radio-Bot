import type { AutocompleteCommandContext } from "commandkit";
import type { ApplicationCommandOptionChoiceData } from "discord.js";
import logger from "./log";

type Choice = ApplicationCommandOptionChoiceData<string>;

/**
 * Wraps an autocomplete handler that returns its choices, and sends them to Discord.
 * YangonKit 2.0.0 documents that returning the choices is enough, but its generated dispatcher drops the
 * returned value (and CommandKit ignores it), so nothing would ever answer Discord ("Loading options failed").
 * Use it as `autocomplete: someChoices` with `const someChoices = choices((ctx) => [...])` at module level.
 */
export function choices(handler: (ctx: AutocompleteCommandContext) => Choice[] | Promise<Choice[]>) {
    return async (ctx: AutocompleteCommandContext): Promise<void> => {
        const { interaction } = ctx;
        try {
            const list = await handler(ctx);
            if (!interaction.responded) await interaction.respond(list.slice(0, 25));
        } catch (error) {
            logger.warning(`Autocomplete for /${interaction.commandName} failed: ${error.message}`);
            if (!interaction.responded) await interaction.respond([]).catch(() => null);
        }
    };
}
