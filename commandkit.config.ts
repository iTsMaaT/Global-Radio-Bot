import { defineConfig } from "commandkit/config";
import { yangonKit } from "yangonkit";

export default defineConfig({
    plugins: [yangonKit()],
    // Bot permissions are checked per channel by src/app/commands/+global-middleware.ts
    disablePermissionsMiddleware: true,
    // Slash commands only
    disablePrefixCommands: true,
});
