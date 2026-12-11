import type { LoadedCommand } from "commandkit";

/**
 * Per-command options read by src/app/commands/+global-middleware.ts. A command file exports them as `settings`.
 */
export type CommandSettings = {
    /** Milliseconds before the same user can run it again (default: config baseCommandCooldown) */
    cooldown?: number;
    /** Commands in the same group share a cooldown (e.g. everything that starts playing) */
    cooldownGroup?: string;
    /** Channel permissions the bot needs on top of View Channel and Send Messages */
    botPermissions?: bigint[];
};

export function settingsOf(command: LoadedCommand): CommandSettings {
    return (command.data as { settings?: CommandSettings }).settings ?? {};
}
