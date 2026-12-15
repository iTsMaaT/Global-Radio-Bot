# Supported signals

What Global Radio Bot can play or decode, where it comes from, and the limits of each kind of signal.

The bot doesn't own any radio equipment. Over-the-air audio comes from **public receivers run by volunteers**:

- **KiwiSDR**, about 800 receivers, covering 0–30 MHz
- **OpenWebRX**, about 400 receivers, covering whatever their owner set up

Internet stations come from **Radio Browser**.

A few things apply to every over-the-air signal:

- **Receivers are shared.** A KiwiSDR has 4–8 slots, so a full receiver is skipped and the bot tries the next one. Servers listening to the same frequency share one connection, and the bot uses at most one slot per receiver.
- **Many receivers have time limits.** When one cuts the bot off, it moves to another receiver on its own. You'll see "Switched to…" in the channel.
- **Propagation decides what can be heard.** Low frequencies carry far at night, high ones during the day. `/conditions` gives a rough idea of which bands are open where you are.
- **Laws differ by country.** Listening to broadcast, amateur and CB radio is legal almost everywhere. Some countries (the UK and Germany, for example) forbid listening to or passing on other traffic, such as airband, marine or business radio.

## Over the air

### Longwave and mediumwave (AM broadcast)

| | |
| --- | --- |
| Frequencies | 148.5–283.5 kHz (longwave), 520–1710 kHz (mediumwave) |
| Commands | `/am 680`, `/tune 198k`, `/preset` (clear-channel stations) |
| Receivers | KiwiSDR, closest to you |

- Mostly local during the day. At night, strong stations carry hundreds or thousands of km, and channels get crowded.
- Channels are 10 kHz apart in the Americas and 9 kHz elsewhere. The step and seek buttons follow your region.
- Many European longwave and mediumwave stations have shut down. `/whatson` shows what's scheduled.
- Set your location with `/location set`, so the bot uses a receiver near you instead of a random one.

### Shortwave broadcast

| | |
| --- | --- |
| Frequencies | Broadcast bands from 120 m (2.3 MHz) to 11 m (26 MHz) |
| Commands | `/am 9395`, `/tune`, `/whatson now`, `/whatson frequency` |
| Receivers | KiwiSDR worldwide |

- International broadcasters, religious stations, hobby stations and propagation-dependent DX.
- `/whatson` uses the EiBi schedule (about 9,000 entries per season, refreshed weekly). Schedules change, so a listed station can be off the air.
- What you hear depends heavily on the time of day and the receiver. Try the "Other receiver" button if a frequency is silent.

### Time signals, aviation and maritime weather, military channels

| | |
| --- | --- |
| Examples | WWV / WWVH / CHU / BPM / RWM (time), DCF77 / MSF (radio clocks), VOLMET aviation weather, oceanic air traffic control, US Coast Guard weather, UVB-76, HFGCS |
| Commands | `/preset`, filterable by category: `time`, `aviation`, `maritime`, `mystery` |
| Receivers | KiwiSDR, picked near the transmitter |

- Presets pick a receiver close to the transmitter, not close to you, so you hear the signal clearly.
- Some are only active at times: aviation weather is read around the clock, military channels are mostly quiet, and SAQ Grimeton is on the air only a few days a year.

### Ham radio (HF) and CB

| | |
| --- | --- |
| Frequencies | Amateur bands 160 m to 10 m (1.8–29.7 MHz), CB 26.965–27.405 MHz |
| Modes | USB / LSB (voice), CW (Morse), AM / FM |
| Commands | `/tune 14.2 MHz`, `/preset` (category `ham` or `cb`), `/seek`, `/scan` |
| Receivers | KiwiSDR |

- The mode is picked automatically: LSB below 10 MHz, USB above, AM on CB. You can override it with the `mode` option.
- Seek and scan work best on AM and FM. On sideband they judge signals by the S-meter, so they may stop on noise or skip weak voices.
- CB reaches far only when the 11 m band is open (high solar activity, daytime).

### FM broadcast

| | |
| --- | --- |
| Frequencies | 87.5–108 MHz (also 76–95 MHz in Japan, 65.8–74 MHz OIRT) |
| Commands | `/fm 101.1` |
| Receivers | OpenWebRX within 120 km of you |

- FM is local. The bot uses an OpenWebRX receiver near you only if one has an FM band profile, which mostly means Europe and North America.
- **If no receiver is close enough,** the bot plays the station's internet stream instead, found by frequency and your location (Radio Browser, Wikidata).
- The bot only switches an OpenWebRX receiver's band profile when nobody else is listening. That's configurable.
- RDS (station name, song title) is not shown.

### VHF / UHF: airband, marine, weather radio, 2 m / 70 cm ham, walkie-talkies

| | |
| --- | --- |
| Examples | Airband 118–137 MHz (AM), marine VHF channel 16, NOAA Weather Radio, 2 m and 70 cm ham repeaters, PMR446, FRS / GMRS |
| Commands | `/tune 121.5`, `/preset` (category `local`), `/seek`, `/scan` |
| Receivers | OpenWebRX within 250 km of you |

- Line of sight: a receiver has to be near you to hear the same things. **Your location is required** (`location` option or `/location set`).
- Coverage depends entirely on which bands local receiver owners set up. Use `/receivers <frequency>` to see what's available.
- Airband, marine and other non-broadcast traffic is restricted in some countries (see above).

### Digital voice

| | |
| --- | --- |
| Modes | DMR, D-Star, Yaesu Fusion (YSF), NXDN, M17, FreeDV |
| Commands | `/tune 438.2125 mode:DMR` |
| Receivers | OpenWebRX with the right decoder installed |

- The receiver decodes it. Only some OpenWebRX receivers (mostly OpenWebRX+) have these decoders. The bot learns which ones do as it connects and skips the others.
- **Silent between transmissions.** The bot keeps the channel open and plays silence until someone talks.
- The now-playing message shows the last talker (call sign, name, talkgroup) when the signal carries it. Press 🔄 to update it.
- Encrypted traffic can't be decoded.
- Many receivers bookmark local DMR and D-Star ham repeaters, which are good places to start. Business-radio DMR channels are illegal to listen to in some countries.

### Digital broadcast (experimental)

| | |
| --- | --- |
| Modes | DAB+, DRM (digital shortwave), HD Radio |
| Commands | `/tune 178.352 mode:DAB+` |
| Receivers | OpenWebRX with the decoder installed and a band profile on that channel |

- **Experimental:** implemented following the OpenWebRX protocol, but not confirmed to work on live receivers during development.
- **DAB+:** tune the center of a block (for example 5C = 178.352 MHz, 12D = 229.072 MHz). The bot starts the first programme, and a menu lets you pick another.
- Very few public receivers have these decoders and a matching band profile.

## Decoded data (`/decode`)

`/decode start <mode>` asks an OpenWebRX receiver to decode a data signal and shows the result in a message that updates live. No voice channel is needed.

- Runs for 5 minutes by default (20 for weather fax, up to 30).
- One decode per server, and a few at once across the whole bot.

| Mode | What it is | Default frequency | Notes |
| --- | --- | --- | --- |
| **FT8** | Ham digital contacts: call signs, grid squares, reports | 14074 kHz by day, 7074 kHz at night | Shows country flags, distance from the receiver, farthest station. Decodes every 15 s. Tested live |
| **FT4** | Faster FT8 variant | 14080 / 7047.5 kHz | Mostly during contests |
| **WSPR** | Low-power propagation beacons | 14095.6 / 7038.6 kHz | Decodes every 2 minutes |
| **JS8Call** | Keyboard chat between hams | 14078 / 7078 kHz | |
| **APRS** | Ham position reports, weather stations, digipeaters | 144.390 MHz (Americas), 144.800 MHz (elsewhere) | Local VHF: location required. Shows distance from the receiver |
| **AIS** | Ships' identity and position | 161.975 MHz | Local VHF: needs a receiver near a coast or big river |
| **NAVTEX** | Navigation warnings and weather for ships, as text | 518 kHz | Each coast station sends in turn, so give it time |
| **RTTY** | Teleprinter (German Weather Service reports) | 10100.8 kHz | 50 baud, 450 Hz shift |
| **Morse (CW)** | Morse code as text | none: give the frequency | Works best on clean, slow signals and beacons |
| **SSTV** | Slow-scan TV pictures, posted as PNG | 14230 kHz (ISS: 145.8 MHz during events) | A picture takes 1–2 minutes. Weak or fading signals give noisy pictures |
| **Weather fax** | Weather maps, posted as PNG | 7880 kHz (Europe), 6340.5 kHz (Americas) | A chart takes 10–20 minutes and only starts at scheduled times |

- **Only OpenWebRX receivers with the decoder can be used,** and nothing comes out while nobody transmits.
- FT8 and SSTV were confirmed live, and APRS from raw receiver output. Weather fax and NAVTEX were not confirmed live during development (no transmission started while testing).
- Server admins can turn decoders off in the config (`radio.decode.disabled`).

## Satellites (`/sat`)

[SatNOGS](https://network.satnogs.org) is a network of volunteer ground stations that record satellite passes and publish them. `/sat listen` posts the latest recording of a satellite as an audio file, and `/sat pictures` posts the pictures a ground station decoded. Both answer in the chat: no voice channel is needed.

| Satellite | What you hear / see |
| --- | --- |
| **ISS** | FM voice repeater, APRS packets, crew contacts with schools; SSTV pictures during events |
| **SO-50, AO-91, AO-85, AO-27, PO-101** | FM voice repeaters: hams talking through the satellite for a few minutes |
| **AO-7, FO-29, AO-73** | Linear transponders: SSB and CW contacts, telemetry |
| **Meteor-M N2-3, N2-4** | Weather pictures (LRPT). The audio is just digital noise: use `/sat pictures` |
| Any other satellite | Give its NORAD catalog number |

- **These are recordings of past passes, not live.** A pass lasts about 5–15 minutes, usually a 1–5 MB file. When the recording is too big to attach in that server, the bot links to it on SatNOGS instead.
- With your location (`/location set` or the `location` option), the bot picks the ground station closest to you among the last day's passes. Otherwise it picks the newest recording.
- Only passes a volunteer marked as good, with a signal on the waterfall, are played. Even then, some recordings are mostly noise with short bursts of signal.
- Weather pictures only exist when a ground station with the right setup decoded the pass.

## Internet radio

| | |
| --- | --- |
| Source | [Radio Browser](https://www.radio-browser.info), about 50,000 stations |
| Commands | `/stream <name or URL>`, `/stations nearby`, `/stations search`, `/favorite` |

- Search by name, genre, country, language or location, or paste a stream URL.
- The song title is shown when the stream sends it (ICY metadata).
- Also used as the FM fallback when no receiver is near you.
- Station links break over time. If a stream fails, the bot says so and you can pick another one.

## Not supported

| | Why |
| --- | --- |
| Encrypted radio (most police, military and trunked business systems) | Can't be decoded, and breaking encryption is illegal |
| Pagers (POCSAG / FLEX) | Messages often contain medical and personal details. Decoding them is illegal in many countries |
| Phone calls, cordless phones, cellular | Out of the receivers' range, digital, and illegal to intercept almost everywhere |
| Analog and digital TV, satellite TV | Out of range or far too wide for these receivers |
| Aircraft data (ACARS, VDL2, HFDL, ADS-B), ISM sensors, smart meters | Not offered, for privacy and legal reasons (ADS-B also needs dedicated receivers) |
| Trunked radio systems (P25, TETRA) | Mostly encrypted or public-safety traffic, restricted in many countries |
| Recording in Discord | Not built: recordings make copyright and privacy problems permanent and easy to spread. A command-line tool (`npm run record`) can save a frequency to a WAV file for development and testing |
| Anything no public receiver hears | The bot can only relay what volunteers' receivers pick up |
