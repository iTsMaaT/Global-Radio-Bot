# Global Radio Bot

Discord bot that plays **real radio** in voice channels: longwave, mediumwave (AM), shortwave, CB, ham bands, FM, airband, marine and anything else public receivers can hear, plus ~50 000 internet radio stations.

## Where the audio comes from

| Source | Covers | How |
| --- | --- | --- |
| [KiwiSDR](http://kiwisdr.com/public/) receivers (~800) | 0–30 MHz: LW, MW/AM, shortwave, CB, HF ham | Live list from `rx.linkfanel.net` (with user counts), websocket audio |
| [OpenWebRX](https://www.receiverbook.de/map) receivers (~400) | Whatever their SDR covers: often FM broadcast, airband, 2 m/70 cm, marine, weather... | Listed by receiverbook.de, each one probed for its band profiles (`status.json`), websocket audio (IMA ADPCM) |
| [Radio Browser](https://www.radio-browser.info) | ~50 000 internet stations | Search by name, genre, country, language or location |
| [Wikidata](https://www.wikidata.org) | Which station is on which FM frequency near you | Used to find the right internet stream when no receiver is near you |
| [EiBi](http://www.eibispace.de) | Shortwave / AM broadcast schedules | Season CSV (`sked-b26.csv`...), stored in `data/bot.db`, refreshed weekly |
| [NOAA SWPC](https://www.swpc.noaa.gov) | Solar flux, Kp index, radio blackout / storm scales | For `/conditions`, cached 15 minutes |

Receivers are picked by distance from the listener (FM and VHF/UHF only use receivers within 120/250 km), or by signal-to-noise ratio when no location is known, adjusted by each receiver's track record with the bot (successes, failures, drops: `receiver_stats` in `data/bot.db`). The bot connects to the 3 best candidates at once and keeps the best one that answers, and moves on to the next receiver when one drops (full, time limit, silence...).

**Digital**: many OpenWebRX receivers (especially OpenWebRX+) decode digital signals themselves. `/tune` plays digital voice (DMR, D-Star, YSF, NXDN, M17, FreeDV) and digital broadcasts (DAB+, DRM, HD Radio) from receivers that have the decoder, showing who's talking or the DAB programme list. `/decode` shows what data signals say (FT8, FT4, WSPR, JS8, APRS, AIS, NAVTEX, RTTY, Morse) and posts SSTV pictures and weather faxes as images. A receiver only tells which decoders it has once connected, so the bot remembers it (`receiver_modes` in `data/bot.db`) and skips receivers without the decoder from then on.

**FM**: over the air through an OpenWebRX receiver near you when there is one (switching its band profile if nobody else is using it). Otherwise, the station's internet stream, matched by frequency + location (Radio Browser), official website or call sign (Wikidata).

See [SUPPORTED_SIGNALS.md](SUPPORTED_SIGNALS.md) for every kind of signal the bot can play or decode, with its limits, and [AI_DISCLOSURE.md](AI_DISCLOSURE.md) for how the bot was made.

## Commands

| Command | |
| --- | --- |
| `/fm 101.1 [location]` | FM station near you: its internet stream when the bot is sure which one it is (better sound, no receiver slot used), else over the air. 📡 **Over the air** switches to the real signal |
| `/am 680 [location]` | AM band, longwave (`/am 198`) or shortwave broadcast (`/am 9395`); bare numbers are kHz |
| `/tune <frequency> [mode] [location] [receiver]` | Any frequency and mode (AM, SAM, USB, LSB, CW, NFM, WFM, and through OpenWebRX: DMR, D-Star, YSF, NXDN, M17, FreeDV, DRM, DAB+, HD Radio). `6070 kHz`, `14.2 MHz`, `198k`, `121.5` |
| `/decode start <mode> [frequency] [minutes] [location]` · `/decode stop` | Decode data signals into a live message: FT8/FT4/WSPR/JS8 (call signs, countries, distances), APRS, AIS, NAVTEX, RTTY, Morse; SSTV and weather fax are posted as pictures. No voice channel needed, one per server |
| `/preset <signal>` | 75 famous signals in 8 categories: mystery & military (UVB-76, The Pip, HFGCS), time signals (WWV, WWVH, CHU, BPM, RWM, DCF77, MSF), aviation (VOLMETs, oceanic ATC), maritime, broadcast (clear-channel AM, shortwave), ham radio, CB, local VHF/UHF. Type a category to filter. |
| `/receivers <frequency> [mode] [location]` | Which receivers cover a frequency, closest first, with their track record |
| `/seek [direction] [step]` | Next signal up/down the band (or just one channel with `step`), on the same receiver |
| `/scan start [seconds] [direction]` · `/scan stop` | Hop from signal to signal, staying a while on each |
| `/waterfall [width]` | Picture of the spectrum around what's playing (a few seconds of the receiver's waterfall) |
| `/whatson now [band] [language] [station]` · `/whatson frequency [frequency]` | Broadcast schedules (EiBi): what's on now, or a frequency's day; pick one to tune it |
| `/conditions [location]` | Day/night, grey line, sunrise/sunset, solar flux, Kp, and a rough open/closed estimate per band |
| `/favorite add/play/list/remove` | Your saved stations and frequencies (streams also show up in `/stream`'s autocomplete) |
| `/history` | What the server played recently, with a menu to play it again |
| `/stream <name or URL> [country]` | Internet station (autocomplete) or any stream URL |
| `/stations nearby [location] [name] [radius]` / `/stations search [name] [genre] [country] [language]` | List stations, pick one from the menu |
| `/location set/show/clear` | Save your location (city, `lat, lon` or Maidenhead grid). A city is enough: its name appears in now-playing messages |
| `/nowplaying` · `/volume` · `/stop` | Now playing has buttons: stop, volume, refresh, ⭐ save; for receivers also ⏪ seek, ◀️ ▶️ step, ⏩ seek, other receiver, 🌊 waterfall, 🔎 scan. It also shows what EiBi says is scheduled on the frequency |
| `/mydata view` · `/mydata erase` | What the bot stores about you (location, favorites, history entries), and deleting all of it |
| `/help` · `/ping` | |
| `/block add/remove/list` | Bot owner only (`OWNER_ID` and `SUPERUSER_WHITELIST`; hidden from non-admins): block a user, server, receiver or stream domain. Applies right away: the bot leaves a blocked server, listeners move off a blocked receiver, blocked streams stop |

Without a unit, whole numbers are kHz (`198`, `6070`) except 76–108 (FM), and numbers under 30 or with decimals are MHz (`14.2`, `101.1`, `162.55`).

The bot leaves when nobody has been in its channel for a minute (`radio.leaveWhenAloneAfter`). After two hours on a receiver (`radio.receiverSessionLimitMinutes`), FM switches to the station's internet stream when it's known for sure, and anything else asks "Still listening?" and stops after 5 minutes without an answer (`radio.stillListeningTimeoutMinutes`).

## Setup

Needs Node.js 24+. Audio goes through FFmpeg's libraries in process ([node-av](https://github.com/seydx/node-av)): `npm i` downloads them for your platform, no FFmpeg install needed.

The bot is written in TypeScript on [CommandKit](https://commandkit.dev), with slash commands declared through the [YangonKit](https://github.com/retrouser955/yangonkit) plugin (`$: SlashCommand()` / `$param()`).

```
npm i
cp .env.example_full .env   # then fill in TOKEN (and OWNER_ID), SERVER=prod or dev
npm run build
npm start                   # or `npm run dev` to run from source with hot reload
```

`npm run typecheck` and `npm run lint` check the code. CommandKit registers the slash commands globally when the bot starts.

Layout: `src/app.ts` creates the client, `src/app/commands/(category)/` holds one file per slash command, `src/app/events/<event>/` the Discord event handlers, `src/app/commands/+global-middleware.ts` the checks every command goes through (startup, superuser mode, blacklist, bot permissions, cooldowns) and the error reply. Per-command cooldowns and required permissions are the `settings` export of each command file. `src/runtime/` has the process signals and console commands, `src/utils/` everything else.

In the Discord developer portal, no privileged intents are needed (Guilds + Guild Voice States only). Invite with the `bot` and `applications.commands` scopes and the View Channel, Send Messages, Connect and Speak permissions.

Console commands (type in the terminal running the bot): `info`, `receivers` (reload the receiver lists now), `shutdown`.

### Without Discord

`src/utils/radio/cli.ts` lists receivers and records any frequency to a WAV file through the same receiver selection (for development and testing; recording isn't available in Discord). It runs the built copy, so `npm run build` first:

```
npm run receivers -- 101.1 --location "Toronto"
npm run record -- 4625 30 --mode usb
npm run record -- 98.1 20 --location "Toronto" --out chfi.wav
```

## Configuration

`src/utils/config/config.jsonc`, section `radio`: volumes, receiver list URLs and refresh intervals, how far an FM/VHF receiver may be (`maxLocalDistanceKm`), the OpenWebRX profile switching policy (`openWebRx.profileSwitch`: `alone` / `always` / `never`), the audio filter applied to receiver audio, how much a receiver's track record counts (`reliabilityWeightKm`), seek sensitivity (`seek`), scan dwell time, favorites/history limits, the EiBi URL, `/decode` limits and disabled decoders (`decode`), and so on.

Data is stored in `data/bot.db` (SQLite, via Node's built-in `node:sqlite`): saved user locations, favorites, per-server history (deleted after `radio.historyRetentionDays`, 90 by default, and when the bot is removed from a server), receiver track records, the EiBi schedule and the probed OpenWebRX receiver cache (so restarts don't wait for probing). Old `users.json` / `openwebrx.json` files are imported automatically on first start and renamed to `*.json.migrated`.

## Responsible use

- **Receivers belong to volunteers.** They pay for the equipment, the internet connection and the electricity. Keep the default limits (`maxSlotsPerReceiver`, `maxReceiverConnections`, `decode.maxSessions`), and if you run your own copy, set your own `receiverIdent` and `userAgent` with a way to reach you.
- **Know what you may listen to.** Broadcast, amateur and CB radio can be received almost everywhere. Some countries forbid listening to or passing on other traffic, such as airband, marine, business or public-safety radio, and relaying it to a Discord server counts as passing it on. You are responsible for following the laws where you, the bot and your listeners are. See [SUPPORTED_SIGNALS.md](SUPPORTED_SIGNALS.md).
- **Internet streams are copyrighted.** Relaying a station to your own server is like listening together. Running a large public instance that redistributes commercial stations can draw takedown requests.
- **Users' locations are personal data.** `/location set` stores a user's location in `data/bot.db` to pick nearby receivers. A short version of it (place, region, country) appears in public messages, such as "received near Montreal, Quebec, Canada" in the now-playing message, so tell users to save a city rather than an address. `/location clear` deletes it, and `/mydata erase` deletes everything stored about a user. Never publish the `data/` folder.
- **Don't use it to harass, track or intercept people.** Encrypted traffic, pagers and phone calls are deliberately not supported.

## Running a public instance

1. In `config.jsonc`, set `radio.userAgent` and `radio.receiverIdent` to your bot's name with a way to reach you.
2. Fill in the placeholders in [PRIVACY.md](PRIVACY.md) and [TERMS.md](TERMS.md) (operator, contact, log retention), host them (a public GitHub repository works), and put their links in `privacyPolicyUrl` / `termsUrl` and in the Discord Developer Portal (General Information). Discord asks for both before verifying a bot (needed past 100 servers).
3. Invite link permissions: **View Channels, Send Messages, Embed Links, Connect, Speak** (Attach Files for `/waterfall` and `/decode` pictures). Nothing else.
4. Keep the limits low to start (`maxSessions` 50, `maxReceiverConnections` 40, `keepFreeKiwiSlots` 1, `receiverSessionLimitMinutes` 120) and raise them once you see how it's used. Leave `allowPrivateStreamUrls` off: stream URLs (typed in `/stream` or listed in Radio Browser) that lead to localhost or a private network are refused, redirects included, and FFmpeg may only use http(s).
5. Set `supportServerUrl` so `/help` and error messages point people to your server. If a receiver owner asks you to stop using their receiver, `/block add receiver <url>`.
6. Run it under a process manager that restarts it (pm2, systemd, Docker), keep your console logs no longer than PRIVACY.md says, and back up `data/bot.db`.

## Etiquette

KiwiSDR and OpenWebRX receivers are run by volunteers and have few slots (a KiwiSDR has 4–8). The bot shows up as `GlobalRadioBot` in their user list (`radio.receiverIdent`), only switches an OpenWebRX band profile when nobody else is listening (by default), leaves at least one KiwiSDR slot free for people (`keepFreeKiwiSlots`, judged from the receiver list, which can be up to 10 minutes old), limits how long it holds a receiver (`receiverSessionLimitMinutes`) and leaves empty channels. FM plays the station's internet stream first when the bot is sure which one it is (`fmPreferStream`). Servers listening to the same frequency share one receiver connection, and the bot uses at most one slot per receiver (`maxSlotsPerReceiver`) and 40 connections in all (`maxReceiverConnections`). Seek and DAB programme changes are disabled on a connection while another server shares it. Many receivers have time limits: the bot then moves to the next receiver on its own.

## Limits

- Shortwave and AM depend on propagation: low frequencies carry at night, high ones during the day. A receiver near you may hear nothing on a frequency that a receiver elsewhere hears fine: use `/receivers` and the `receiver` option, or the "Other receiver" button.
- FM over the air only works where someone runs an OpenWebRX receiver with an FM profile (mostly Europe and North America); elsewhere FM falls back to internet streams, which need the station to be in Radio Browser.
- Digital modes only work through OpenWebRX receivers whose owner installed the decoder, which is a minority (DAB and HD Radio especially). DAB+, HD Radio and DRM are experimental: DMR and the data decoders were tested on live receivers, these three weren't confirmed to work. KiwiSDRs are never used for them. Digital voice is silent between transmissions, and encrypted traffic can't be decoded. Pagers, ISM sensors and aircraft data links are not offered.
- Seek and scan stay on the current receiver (and, on OpenWebRX, its current band profile) and judge signals by its S-meter; on SSB and in noisy places they stop on noise or miss weak stations. `/conditions` is a rough model, not a forecast.
- The KiwiSDR relay `proxy.kiwisdr.com` (about half of the KiwiSDRs) wasn't reachable during development; when it fails the bot tries those receivers last for 30 minutes.
