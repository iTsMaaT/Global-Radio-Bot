/// <reference types="yangonkit" />
import type { AutocompleteCommandContext } from "commandkit";
import type { APIApplicationCommandStringOption, ApplicationCommandOptionType } from "discord.js";

declare global {
    /**
     * A string option with an autocomplete handler. YangonKit's own typings intersect Discord's `autocomplete: boolean`
     * with the handler type, which no function satisfies; this overload accepts the handler.
     */
    function $param<R extends boolean = false>(
        type: ApplicationCommandOptionType.String,
        options: Omit<APIApplicationCommandStringOption, "type" | "name" | "required" | "autocomplete" | "choices"> & {
            required?: R;
            autocomplete: (ctx: AutocompleteCommandContext) => { name: string; value: string }[] | void | Promise<{ name: string; value: string }[] | void>;
        },
    ): R extends true ? string : string | undefined;
}
