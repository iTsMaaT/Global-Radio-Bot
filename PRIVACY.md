# Privacy Policy

_Last updated: December 10, 2026_

This policy covers the public instance of Global Radio Bot (“the bot”), run by **iTsMaaT**. Questions or requests: **https://github.com/iTsMaaT/Global-Radio-Bot**.

## What the bot stores

| Data | When | Kept until |
|---|---|---|
| Your Discord user ID and **saved location** (the place name and its coordinates) | You use `/location set` | You run `/location clear` or `/mydata erase` |
| Your **favorites** (station names, stream links, frequencies) | You use `/favorite add` or press ⭐ | You remove them, or run `/mydata erase` |
| **Server history**: server ID, your user ID, what was played and when | You start playing something on a server | 90 days, or until it drops out of the server's last 50 entries, or until you run `/mydata erase`, or until the bot is removed from that server |

If you or your server are **blocked** for breaking the [Terms of Service](TERMS.md), the user or server ID and the reason are kept until the block is lifted.

`/mydata view` shows everything stored about you. `/mydata erase` deletes all of it.

## What the bot does not collect

- **Voice:** the bot joins voice channels deafened. It never receives, listens to or records what people say.
- **Messages:** the bot does not read message content.
- It does not sell or share your data, and it shows no ads.

## What other people can see

- **Now-playing messages** are posted in the channel where a command was used. When the bot uses your location (FM, AM, VHF), they show the **nearby city or area**, not your exact coordinates. Use a city rather than your street address.
- **`/history`** shows, to that server's members, what was played and who started it.

## Services the bot talks to

To do its job, the bot sends some data to these services:

- **OpenStreetMap Nominatim** gets a location you type, to turn it into coordinates.
- **Wikidata** and **Radio Browser** (radio-browser.info) get a frequency and an approximate position, to find the stations broadcasting there. Radio Browser is also told when one of its stations is played.
- **Public KiwiSDR and OpenWebRX receivers**, run by volunteers, get the frequency to tune. They see the bot's server, not you.
- **Internet radio stations** see the bot's server connecting to their stream, not you.
- **SatNOGS** (network.satnogs.org) gets the satellite asked for with `/sat`. Your location isn't sent: the bot picks the ground station closest to you itself.

No Discord user ID is sent to these services.

## Logs

For troubleshooting, the bot writes each command to its server log, with your username, user ID, the server and the options you typed.

## Your rights

You can see and delete your data at any time with `/mydata view` and `/mydata erase`. For anything else, such as a copy of your data or a question about this policy, contact **[contact]**. You must be old enough to use Discord, according to Discord's Terms of Service.

## Changes

If this policy changes, the date at the top changes too. Important changes are announced in **https://discord.gg/pqKE2QZrFM**.
