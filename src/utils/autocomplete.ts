import type { AutocompleteCommandContext } from "commandkit";
import type { ApplicationCommandOptionChoiceData } from "discord.js";
import logger from "./log";

type Choice = ApplicationCommandOptionChoiceData<string>;

/**
 * Wraps an autocomplete handler: keeps Discord's 25 choice limit, and answers with no choices (instead of
 * "Loading options failed") when the handler throws. YangonKit sends the returned choices to Discord.
 * Use it as `autocomplete: someChoices` with `const someChoices = choices((ctx) => [...])` at module level.
 */
export function choices(handler: (ctx: AutocompleteCommandContext) => Choice[] | Promise<Choice[]>) {
    return async (ctx: AutocompleteCommandContext): Promise<Choice[]> => {
        try {
            return (await handler(ctx)).slice(0, 25);
        } catch (error) {
            logger.warning(`Autocomplete for /${ctx.interaction.commandName} failed: ${error.message}`);
            return [];
        }
    };
}
