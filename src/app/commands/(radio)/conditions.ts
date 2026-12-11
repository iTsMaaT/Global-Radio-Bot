import type { ChatInputCommandContext } from "commandkit";
import { ApplicationCommandOptionType, InteractionContextType } from "discord.js";
import type { CommandSettings } from "../../../utils/commandSettings";
import embedGenerator from "../../../utils/helpers/embedGenerator";
import * as propagation from "../../../utils/radio/conditions";
import { RadioSession } from "../../../utils/radio/session";
import { shortLabel } from "../../../utils/radio/geo";
import { listenerPlace, runPlayCommand, UserError, clip } from "../../../utils/radio/play";

export const settings: CommandSettings = { cooldown: 5000 };

const STATUS: Record<string, string> = {
    good: "🟢 open",
    fair: "🟡 fair",
    poor: "🔴 closed",
    local: "📍 local stations only (daytime)",
};

$: SlashCommand("Shortwave propagation now: day/night, space weather, and which bands are likely open", { contexts: [InteractionContextType.Guild] });
export default async function conditions({ interaction }: ChatInputCommandContext) {
    const location = $param(ApplicationCommandOptionType.String, { description: "Where to check (city, \"lat, lon\" or grid). Defaults to your /location", max_length: 200 });

    await runPlayCommand(interaction, async () => {
        // Else where the receiver that's playing is
        const source = interaction.guildId ? RadioSession.get(interaction.guildId)?.source : null;
        const place = await listenerPlace(interaction, location) ?? (source?.type === "sdr" ? source.place : null);
        if (!place) throw new UserError("Tell me where to check with the `location` option, or save your location once with `/location set`.");

        const now = new Date();
        const report = await propagation.outlook(place, now);
        const { weather, elevation, sun } = report;
        const phase = elevation > 6 ? "☀️ Daytime" : elevation > -6 ? "🌅 Grey line (twilight)" : "🌙 Night";
        const time = (ms?: number | null) => ms ? `<t:${Math.floor(ms / 1000)}:t> (<t:${Math.floor(ms / 1000)}:R>)` : "—";
        const sunLine = sun.polar
            ? sun.polar === "day" ? "Midnight sun: no sunset today." : "Polar night: no sunrise today."
            : `Next sunrise ${time(sun.sunrise)} · sunset ${time(sun.sunset)}`;

        const scales = weather.scales;
        const space = [
            `Solar flux **${weather.sfi ?? "?"}**`,
            `Kp **${weather.kp ?? "?"}** (${propagation.describeKp(weather.kp)})`,
            scales ? `Radio blackout **R${scales.r}** · Geomagnetic storm **G${scales.g}**` : null,
        ].filter(Boolean).join(" · ");

        const tips: string[] = [];
        if (elevation > -6 && elevation < 6) tips.push("Near the grey line, low bands (160/80/40 m, tropical bands) can reach unusually far.");
        if (elevation <= -6) tips.push("Night: mediumwave (AM) stations hundreds of km away come in by skywave, and the low shortwave bands carry best.");
        if (elevation > 6 && (weather.sfi ?? 0) >= 120) tips.push("High solar flux: the upper bands (15-10 m, 19-13 m broadcast) should be lively in daylight.");
        if ((scales?.r ?? 0) >= 1 && elevation > 0) tips.push("A solar flare is absorbing the lower HF bands on the daylit side (radio blackout).");
        if ((weather.kp ?? 0) >= 5) tips.push("Geomagnetic storm: expect fading and noise, especially on paths near the poles.");

        const embed = embedGenerator.info({
            title: clip(`📡 Propagation near ${shortLabel(place.label)}`, 256),
            description: `${phase}: the sun is ${Math.abs(elevation).toFixed(0)}° ${elevation >= 0 ? "above" : "below"} the horizon.\n${sunLine}`,
        }).addFields(
            { name: "Space weather", value: space },
            { name: "Usable range (rough)", value: `about **${report.luf.toFixed(1)} – ${report.muf.toFixed(0)} MHz** for 3000 km paths` },
            { name: "Bands", value: report.bands.map((band) => `${STATUS[band.status]} · **${band.name}**`).join("\n") },
        );
        if (tips.length) embed.addFields({ name: "Tips", value: tips.join("\n") });
        embed.setFooter({ text: "A simple estimate from the sun's position and NOAA SWPC data. Try /whatson now to see what's on the air." });
        return { embeds: [embed] };
    });
}
