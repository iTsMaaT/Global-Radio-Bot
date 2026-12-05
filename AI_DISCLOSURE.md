# AI disclosure

Global Radio Bot was written with **Claude**, an AI model made by [Anthropic](https://www.anthropic.com), using Claude Code. The repository owner directed the work: they chose the features, made the design decisions and decided what went in.

## Inspiration

The bot is inspired by [WD-40](https://github.com/iTsMaaT/WD-40) by iTsMaaT, and follows its project layout: slash commands and events in folders, a JSONC config, the logger and the embed helpers.

## What Claude wrote

All of the radio-specific code was written by Claude, including:

- the receiver clients: KiwiSDR and OpenWebRX websocket protocols, IMA ADPCM audio and waterfall decoding
- receiver discovery, ranking, failover and the track record of each receiver
- the radio commands (`/tune`, `/fm`, `/am`, `/preset`, `/decode`, `/whatson`, `/conditions`, `/waterfall`...) and their buttons and menus
- seek and scan, favorites, history, the EiBi schedule import, the propagation model and the PNG waterfall renderer
- digital voice, digital broadcast and data decoding through OpenWebRX
- the SQLite storage (`data/bot.db`)
- the documentation, including this file

## How it was checked

During development, Claude tested features against live public receivers and real data sources (KiwiSDR, OpenWebRX, NOAA, EiBi, Radio Browser), ran mocked Discord interactions and linted the code. Some features could not be confirmed live and are marked as experimental in [SUPPORTED_SIGNALS.md](SUPPORTED_SIGNALS.md). AI-written code can contain mistakes: please report problems as issues.
