import type { ChatInputCommandContext } from "commandkit";
import { MessageFlags } from "discord.js";
import embedGenerator from "../../../utils/helpers/embedGenerator";
import * as directory from "../../../utils/radio/directory";
import { policyLinks, supportLink } from "../../../utils/links";

// Works in DMs too: no contexts restriction
$: SlashCommand("How to use the radio");
export default async function help({ interaction }: ChatInputCommandContext) {
    const stats = directory.stats();
    const embed = embedGenerator.info({
        title: "📻 Global Radio",
        description: [
            `Real radio, received over the air by **${stats.kiwisdr} KiwiSDR** and **${stats.openwebrx} OpenWebRX** public receivers around the world, plus ~50 000 internet stations. Join a voice channel, then:`,
            "",
            "**Over the air**",
            "`/fm 101.1` — an FM station near you: its internet stream when I know it (better sound), else over the air (📡 button to switch)",
            "`/am 680` — AM band (mediumwave), longwave (`/am 198`) or shortwave broadcasts (`/am 9395`)",
            "`/tune 14.2 MHz` — any frequency and mode: shortwave, ham, CB, airband, marine, weather... and digital voice (DMR, D-Star, YSF...), DAB+, DRM, HD Radio",
            "`/decode start` — what digital signals say: FT8, APRS, ships (AIS), NAVTEX, Morse, SSTV pictures, weather fax (no voice channel needed)",
            "`/preset` — famous signals: UVB-76, time stations, aviation weather...",
            "`/seek` · `/scan start` — next station up/down the band, or hop through every signal (also ⏪ ◀️ ▶️ ⏩ 🔎 buttons)",
            "`/waterfall` — a picture of the spectrum around what's playing",
            "`/sat listen ISS` · `/sat pictures` — recordings of real satellite passes and Meteor weather pictures, posted in the chat (SatNOGS, no voice channel needed)",
            "`/receivers 6070` — which receivers cover a frequency (with their track record)",
            "",
            "**What to listen to**",
            "`/whatson now` — shortwave/AM broadcasts on the air right now (by band, language, station)",
            "`/whatson frequency 9395` — the day's schedule on a frequency",
            "`/conditions` — day/night, space weather and which bands are open where you are",
            "",
            "**Internet radio**",
            "`/stream <name or URL>` — play a station by name",
            "`/stations nearby` / `/stations search` — browse and pick from a list",
            "",
            "**Everything else**",
            "`/location set <city>` — so FM/AM/VHF use receivers near you (a city is enough: it shows in now-playing messages)",
            "`/favorite add` · `/favorite play` — save stations and frequencies (or press ⭐)",
            "`/history` — what this server played recently, one click to replay",
            "`/nowplaying` · `/volume` · `/stop`",
            "`/mydata view` · `/mydata erase` — see or delete what the bot stores about you",
            "",
            "Frequencies: `6070 kHz`, `6.07 MHz`, `198k`. Without a unit, whole numbers are kHz and numbers with decimals are MHz.",
            "Shortwave changes with the time of day: low frequencies (under 10 MHz) carry best at night, high ones during the day.",
            [supportLink("Questions, bugs or ideas? Join the {link}."), policyLinks()].some(Boolean) ? "" : null,
            supportLink("Questions, bugs or ideas? Join the {link}."),
            policyLinks(),
        ].filter((line) => line !== null).join("\n"),
    });
    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}
