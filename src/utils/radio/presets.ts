/**
 * Well known signals for /preset, grouped by category. In each category, signals on the air around the clock come first.
 * "near" picks receivers close to the transmitter instead of close to the listener.
 */
export type Category = "mystery" | "time" | "aviation" | "maritime" | "broadcast" | "amateur" | "cb" | "local";
export type Preset = {
    id: string;
    name: string;
    category: Category;
    /** As typed in /tune */
    frequency: string;
    mode: import("./bands").Mode;
    description: string;
    near?: { lat: number, lon: number };
    /** Needs the listener's location (VHF/UHF) */
    local?: boolean;
};


/** "tag" is the short prefix shown in /preset's autocomplete: typing the start of it lists that category */
const CATEGORIES: Record<Category, { name: string, tag: string, emoji: string }> = {
    mystery: { name: "Mystery & military", tag: "Mystery", emoji: "🕵️" },
    time: { name: "Time signals", tag: "Time", emoji: "⏱️" },
    aviation: { name: "Aviation", tag: "Aviation", emoji: "✈️" },
    maritime: { name: "Maritime", tag: "Maritime", emoji: "⚓" },
    broadcast: { name: "Broadcast", tag: "Broadcast", emoji: "📻" },
    amateur: { name: "Ham radio", tag: "Ham", emoji: "🎙️" },
    cb: { name: "CB radio", tag: "CB", emoji: "🚚" },
    local: { name: "Local VHF/UHF", tag: "Local", emoji: "📡" },
};

const MOSCOW = { lat: 55.8, lon: 37.6 };
const FORT_COLLINS = { lat: 40.7, lon: -105.0 };
const KAUAI = { lat: 22.0, lon: -159.8 };
const OTTAWA = { lat: 45.3, lon: -75.8 };
const SHANNON = { lat: 52.7, lon: -8.9 };
const NEW_YORK = { lat: 40.7, lon: -73.8 };


const PRESETS: Preset[] = [
    // Mystery & military
    { id: "uvb76", category: "mystery", name: "UVB-76 \"The Buzzer\"", frequency: "4625 kHz", mode: "usb", near: { lat: 59.0, lon: 30.0 }, description: "Russian military channel buzzing since the 1970s, with the occasional voice message." },
    { id: "pip", category: "mystery", name: "\"The Pip\"", frequency: "3756 kHz", mode: "usb", near: MOSCOW, description: "Russian military channel beeping non-stop (mostly at night; daytime on 5448 kHz)." },
    { id: "pip-day", category: "mystery", name: "\"The Pip\" (daytime)", frequency: "5448 kHz", mode: "usb", near: MOSCOW, description: "Daytime frequency of The Pip." },
    { id: "squeaky", category: "mystery", name: "\"The Squeaky Wheel\"", frequency: "5473 kHz", mode: "usb", near: MOSCOW, description: "Russian military channel with a repeating squeaky tone." },
    { id: "hfgcs", category: "mystery", name: "US Air Force HFGCS (8992 kHz)", frequency: "8992 kHz", mode: "usb", near: { lat: 38.8, lon: -76.9 }, description: "US military Global HF System: coded Emergency Action Messages read in the phonetic alphabet, and aircraft phone patches." },
    { id: "hfgcs-11", category: "mystery", name: "US Air Force HFGCS (11175 kHz)", frequency: "11175 kHz", mode: "usb", near: { lat: 38.8, lon: -76.9 }, description: "HFGCS daytime frequency." },
    { id: "saq", category: "mystery", name: "SAQ Grimeton (17.2 kHz)", frequency: "17.2 kHz", mode: "cw", near: { lat: 57.1, lon: 12.4 }, description: "The last working Alexanderson alternator (1924), a UNESCO site in Sweden sending Morse. Only on the air a few days a year: Alexanderson Day (around July 1st) and Christmas Eve." },

    // Time signals
    { id: "wwv", category: "time", name: "WWV time signal (10 MHz)", frequency: "10000 kHz", mode: "am", near: FORT_COLLINS, description: "NIST time station in Fort Collins, Colorado: ticks every second and a voice announcement every minute." },
    { id: "wwv-15", category: "time", name: "WWV time signal (15 MHz)", frequency: "15000 kHz", mode: "am", near: FORT_COLLINS, description: "WWV on 15 MHz, best during the day." },
    { id: "wwv-5", category: "time", name: "WWV time signal (5 MHz)", frequency: "5000 kHz", mode: "am", near: FORT_COLLINS, description: "WWV on 5 MHz, best at night." },
    { id: "wwv-20", category: "time", name: "WWV time signal (20 MHz)", frequency: "20000 kHz", mode: "am", near: FORT_COLLINS, description: "WWV on 20 MHz, around midday when the sun is active." },
    { id: "wwv-2", category: "time", name: "WWV time signal (2.5 MHz)", frequency: "2500 kHz", mode: "am", near: FORT_COLLINS, description: "WWV on 2.5 MHz, a night-time signal." },
    { id: "wwvh", category: "time", name: "WWVH Hawaii time signal (10 MHz)", frequency: "10000 kHz", mode: "am", near: KAUAI, description: "WWV's sister station on Kauai, with a female voice (WWV's is male). Both share the frequency: some places hear them together." },
    { id: "wwvh-15", category: "time", name: "WWVH Hawaii time signal (15 MHz)", frequency: "15000 kHz", mode: "am", near: KAUAI, description: "WWVH on 15 MHz." },
    { id: "chu", category: "time", name: "CHU Canada time signal (7.85 MHz)", frequency: "7850 kHz", mode: "am", near: OTTAWA, description: "National Research Council time station in Ottawa, announcing the time in English and French." },
    { id: "chu-3", category: "time", name: "CHU Canada time signal (3.33 MHz)", frequency: "3330 kHz", mode: "am", near: OTTAWA, description: "CHU on 3.33 MHz." },
    { id: "chu-14", category: "time", name: "CHU Canada time signal (14.67 MHz)", frequency: "14670 kHz", mode: "am", near: OTTAWA, description: "CHU on 14.67 MHz." },
    { id: "bpm", category: "time", name: "BPM China time signal (10 MHz)", frequency: "10000 kHz", mode: "am", near: { lat: 34.9, lon: 109.5 }, description: "National Time Service Center in Shaanxi: ticks and a Chinese voice announcement." },
    { id: "rwm", category: "time", name: "RWM Moscow time signal (9996 kHz)", frequency: "9996 kHz", mode: "am", near: { lat: 55.7, lon: 38.2 }, description: "Russian time station: pulses every second, no voice (also 4996 and 14996 kHz)." },
    { id: "rwm-5", category: "time", name: "RWM Moscow time signal (4996 kHz)", frequency: "4996 kHz", mode: "am", near: { lat: 55.7, lon: 38.2 }, description: "RWM on 4996 kHz, best at night." },
    { id: "dcf77", category: "time", name: "DCF77 Germany (77.5 kHz)", frequency: "77.5 kHz", mode: "cw", near: { lat: 50.0, lon: 9.0 }, description: "The longwave signal that sets radio-controlled clocks in Europe: one dip in the tone per second, a missing one before each minute." },
    { id: "msf", category: "time", name: "MSF United Kingdom (60 kHz)", frequency: "60 kHz", mode: "cw", near: { lat: 54.9, lon: -3.3 }, description: "The UK's radio clock signal from Anthorn: on-off pulses every second." },

    // Aviation
    { id: "shannon-volmet", category: "aviation", name: "Shannon VOLMET (5505 kHz)", frequency: "5505 kHz", mode: "usb", near: SHANNON, description: "Irish aviation weather broadcast for transatlantic flights, read around the clock." },
    { id: "shannon-volmet-8", category: "aviation", name: "Shannon VOLMET (8957 kHz)", frequency: "8957 kHz", mode: "usb", near: SHANNON, description: "Shannon VOLMET daytime frequency (also 3413 kHz at night and 13264 kHz)." },
    { id: "newyork-volmet", category: "aviation", name: "New York VOLMET (6604 kHz)", frequency: "6604 kHz", mode: "usb", near: NEW_YORK, description: "Aviation weather for North Atlantic flights." },
    { id: "newyork-volmet-10", category: "aviation", name: "New York VOLMET (10051 kHz)", frequency: "10051 kHz", mode: "usb", near: NEW_YORK, description: "New York VOLMET daytime frequency (also 3485 and 13270 kHz)." },
    { id: "raf-volmet", category: "aviation", name: "RAF VOLMET (5450 kHz)", frequency: "5450 kHz", mode: "usb", near: { lat: 51.7, lon: -1.6 }, description: "Royal Air Force weather broadcast for military airfields, around the clock." },
    { id: "honolulu-volmet", category: "aviation", name: "Honolulu VOLMET (8828 kHz)", frequency: "8828 kHz", mode: "usb", near: { lat: 21.3, lon: -157.9 }, description: "Pacific aviation weather (also 2863, 6679 and 13282 kHz)." },
    { id: "shanwick", category: "aviation", name: "Shanwick / Gander oceanic (8891 kHz)", frequency: "8891 kHz", mode: "usb", near: SHANNON, description: "Air traffic control for flights crossing the North Atlantic: position reports from airliners, busiest at the evening and morning rush." },

    // Maritime
    { id: "2182", category: "maritime", name: "Maritime distress (2182 kHz)", frequency: "2182 kHz", mode: "usb", description: "International maritime distress and calling frequency on mediumwave (quiet most of the time)." },
    { id: "uscg-weather", category: "maritime", name: "US Coast Guard offshore weather (8764 kHz)", frequency: "8764 kHz", mode: "usb", near: { lat: 36.7, lon: -76.0 }, description: "Synthesized-voice forecasts for the Atlantic and Gulf from Chesapeake (NMN), at scheduled times (also 4426 and 6501 kHz)." },
    { id: "uscg-weather-6", category: "maritime", name: "US Coast Guard offshore weather (6501 kHz)", frequency: "6501 kHz", mode: "usb", near: { lat: 36.7, lon: -76.0 }, description: "NMN offshore forecasts, night-time frequency." },

    // Broadcast
    { id: "wwcr", category: "broadcast", name: "WWCR 4840 kHz Nashville", frequency: "4840 kHz", mode: "am", near: { lat: 36.2, lon: -86.8 }, description: "Commercial shortwave broadcaster in Tennessee: talk and religious programs, mostly at night." },
    { id: "wrmi", category: "broadcast", name: "WRMI 9395 kHz Florida", frequency: "9395 kHz", mode: "am", near: { lat: 27.5, lon: -80.9 }, description: "Shortwave broadcaster in Florida airing many programs (schedules vary)." },
    { id: "wbcq", category: "broadcast", name: "WBCQ 7490 kHz Maine", frequency: "7490 kHz", mode: "am", near: { lat: 46.1, lon: -67.9 }, description: "\"The Planet\": independent shortwave station with talk and music shows, evenings in the Americas." },
    { id: "rhc", category: "broadcast", name: "Radio Havana Cuba 6000 kHz", frequency: "6000 kHz", mode: "am", near: { lat: 23.0, lon: -82.4 }, description: "Cuba's international service, in Spanish and English, evenings and nights in the Americas." },
    { id: "channel292", category: "broadcast", name: "Channel 292 (6070 kHz Germany)", frequency: "6070 kHz", mode: "am", near: { lat: 49.0, lon: 12.1 }, description: "Small German shortwave transmitter renting airtime to hobby broadcasters: music and DX shows." },
    { id: "kbc", category: "broadcast", name: "The Mighty KBC 6095 kHz", frequency: "6095 kHz", mode: "am", near: { lat: 52.0, lon: 11.6 }, description: "Pop and rock oldies on shortwave from Europe, mainly on weekends (Saturday evening / night UTC)." },
    { id: "caroline", category: "broadcast", name: "Radio Caroline 648 kHz", frequency: "648 kHz", mode: "am", near: { lat: 52.1, lon: 1.6 }, description: "The former pirate station, now licensed on mediumwave in Suffolk: album rock." },
    { id: "wsm", category: "broadcast", name: "WSM 650 AM Nashville", frequency: "650 kHz", mode: "am", near: { lat: 36.0, lon: -86.8 }, description: "Clear-channel AM station, home of the Grand Ole Opry." },
    { id: "wlw", category: "broadcast", name: "WLW 700 AM Cincinnati", frequency: "700 kHz", mode: "am", near: { lat: 39.3, lon: -84.3 }, description: "\"The Big One\", a 50 kW clear-channel AM station." },
    { id: "kfi", category: "broadcast", name: "KFI 640 AM Los Angeles", frequency: "640 kHz", mode: "am", near: { lat: 33.9, lon: -118.0 }, description: "50 kW clear-channel AM station." },
    { id: "wabc", category: "broadcast", name: "WABC 770 AM New York", frequency: "770 kHz", mode: "am", near: { lat: 40.9, lon: -74.1 }, description: "50 kW clear-channel AM station." },
    { id: "wgn", category: "broadcast", name: "WGN 720 AM Chicago", frequency: "720 kHz", mode: "am", near: { lat: 42.0, lon: -88.0 }, description: "50 kW clear-channel news and talk station." },
    { id: "kdka", category: "broadcast", name: "KDKA 1020 AM Pittsburgh", frequency: "1020 kHz", mode: "am", near: { lat: 40.6, lon: -79.9 }, description: "One of the first commercial radio stations (1920), still a 50 kW clear channel." },
    { id: "wbz", category: "broadcast", name: "WBZ 1030 AM Boston", frequency: "1030 kHz", mode: "am", near: { lat: 42.3, lon: -70.9 }, description: "50 kW news station heard along the whole East Coast at night." },
    { id: "wsb", category: "broadcast", name: "WSB 750 AM Atlanta", frequency: "750 kHz", mode: "am", near: { lat: 33.8, lon: -84.3 }, description: "\"Welcome South, Brother\": 50 kW clear-channel news and talk." },
    { id: "wwl", category: "broadcast", name: "WWL 870 AM New Orleans", frequency: "870 kHz", mode: "am", near: { lat: 29.8, lon: -90.0 }, description: "50 kW clear-channel station covering the Gulf Coast." },
    { id: "kmox", category: "broadcast", name: "KMOX 1120 AM St. Louis", frequency: "1120 kHz", mode: "am", near: { lat: 38.7, lon: -90.1 }, description: "50 kW clear-channel news and sports station." },
    { id: "wcco", category: "broadcast", name: "WCCO 830 AM Minneapolis", frequency: "830 kHz", mode: "am", near: { lat: 45.2, lon: -93.4 }, description: "50 kW clear-channel station of the Upper Midwest." },
    { id: "koa", category: "broadcast", name: "KOA 850 AM Denver", frequency: "850 kHz", mode: "am", near: { lat: 39.5, lon: -104.8 }, description: "50 kW clear channel heard across the western US at night." },

    // Ham radio
    { id: "ham-20m", category: "amateur", name: "Ham radio voice (20 m)", frequency: "14200 kHz", mode: "usb", description: "Middle of the busiest amateur voice band: worldwide contacts during the day. Use /tune or the step buttons to move around." },
    { id: "ham-40m", category: "amateur", name: "Ham radio voice (40 m)", frequency: "7150 kHz", mode: "lsb", description: "Amateur voice band, busiest in the evening." },
    { id: "ham-80m", category: "amateur", name: "Ham radio voice (80 m)", frequency: "3750 kHz", mode: "lsb", description: "Amateur voice band, busy at night." },
    { id: "ham-160m", category: "amateur", name: "Ham radio voice (160 m)", frequency: "1900 kHz", mode: "lsb", description: "\"Top band\": amateur voice just above the AM band, at night only." },
    { id: "ham-17m", category: "amateur", name: "Ham radio voice (17 m)", frequency: "18130 kHz", mode: "usb", description: "Small amateur band with long-distance contacts during the day and no contests." },
    { id: "ham-15m", category: "amateur", name: "Ham radio voice (15 m)", frequency: "21300 kHz", mode: "usb", description: "Amateur voice band, open during the day when the sun is active." },
    { id: "ham-10m", category: "amateur", name: "Ham radio voice (10 m)", frequency: "28450 kHz", mode: "usb", description: "Amateur voice band: dead or wide open worldwide depending on the sunspot cycle." },
    { id: "ham-10m-fm", category: "amateur", name: "Ham radio FM calling (29.6 MHz)", frequency: "29600 kHz", mode: "nfm", description: "10 m FM calling frequency: FM contacts across oceans when the band is open." },
    { id: "ham-cw", category: "amateur", name: "Morse code (40 m)", frequency: "7030 kHz", mode: "cw", description: "Morse code section of the 40 m band." },
    { id: "ncdxf", category: "amateur", name: "NCDXF beacons (14100 kHz)", frequency: "14100 kHz", mode: "cw", description: "18 beacons around the world take turns every 10 seconds, sending their call sign in Morse: which ones you hear tells you where 20 m is open." },
    { id: "ft8", category: "amateur", name: "FT8 digital (20 m)", frequency: "14074 kHz", mode: "usb", description: "The most popular amateur digital mode: what a band full of computers chatting sounds like (the bot doesn't decode it)." },

    // CB
    { id: "cb19", category: "cb", name: "CB channel 19", frequency: "27185 kHz", mode: "am", description: "The truckers' channel in North America, also used for calling in much of Europe (activity depends on propagation)." },
    { id: "cb9", category: "cb", name: "CB channel 9 (emergency)", frequency: "27065 kHz", mode: "am", description: "CB emergency channel." },
    { id: "cb38", category: "cb", name: "CB channel 38 (LSB)", frequency: "27385 kHz", mode: "lsb", description: "Where CB sideband operators gather for long-distance contacts." },

    // Local VHF/UHF
    { id: "marine16", category: "local", name: "Marine VHF channel 16", frequency: "156.8 MHz", mode: "nfm", local: true, description: "International maritime distress and calling channel (needs a receiver near a coast)." },
    { id: "noaa", category: "local", name: "NOAA Weather Radio (162.55 MHz)", frequency: "162.55 MHz", mode: "nfm", local: true, description: "US/Canada weather broadcasts (also 162.400-162.525 MHz depending on the area)." },
    { id: "noaa-400", category: "local", name: "NOAA Weather Radio (162.40 MHz)", frequency: "162.4 MHz", mode: "nfm", local: true, description: "Another common NOAA / Environment Canada weather radio channel." },
    { id: "iss", category: "local", name: "ISS voice downlink", frequency: "145.8 MHz", mode: "nfm", local: true, description: "International Space Station downlink: only active during passes, school contacts and SSTV events." },
    { id: "air-guard", category: "local", name: "Aviation emergency (121.5 MHz)", frequency: "121.5 MHz", mode: "am", local: true, description: "Aircraft emergency frequency, mostly quiet (and test calls)." },
    { id: "mil-guard", category: "local", name: "Military aviation emergency (243 MHz)", frequency: "243 MHz", mode: "am", local: true, description: "Military counterpart of 121.5 MHz, mostly quiet." },
    { id: "ham-2m-na", category: "local", name: "Ham radio 2 m calling (146.52 MHz)", frequency: "146.52 MHz", mode: "nfm", local: true, description: "National FM simplex calling frequency in North America." },
    { id: "ham-2m-eu", category: "local", name: "Ham radio 2 m calling (145.50 MHz)", frequency: "145.5 MHz", mode: "nfm", local: true, description: "FM simplex calling frequency in Europe and much of the world." },
    { id: "pmr446", category: "local", name: "PMR446 channel 1", frequency: "446.00625 MHz", mode: "nfm", local: true, description: "Licence-free walkie-talkies in Europe: hikers, events, kids." },
    { id: "frs1", category: "local", name: "FRS / GMRS channel 1", frequency: "462.5625 MHz", mode: "nfm", local: true, description: "Family walkie-talkies in North America." },
];

/**
 * @param id
 */
function getPreset(id: string): Preset | undefined {
    return PRESETS.find((preset) => preset.id === id)
        ?? PRESETS.find((preset) => preset.name.toLowerCase() === id.trim().toLowerCase());
}

/**
 * True when a typed word is the start of the category's tag, key or a word of its name ("ti" -> time, "milit" -> mystery)
 * @param category
 * @param word
 */
function categoryStartsWith(category: Category, word: string): boolean {
    const { name, tag } = CATEGORIES[category];
    return [category, tag, ...name.split(/[^a-z0-9]+/i)].some((candidate) => candidate && candidate.toLowerCase().startsWith(word));
}

/**
 * Up to 25 presets matching a query. Without a query, a mix of every category.
 * When the first word starts a category's name ("time", "ham 40m", "broad"), that whole category comes first
 * (filtered by the other words), so typing a category reveals the presets the 25 choice limit hid.
 * Other matches on name, frequency or description follow.
 * @param query
 */
function searchPresets(query: string): Preset[] {
    const needle = query.trim().toLowerCase();
    if (!needle) {
        // Round-robin over the categories so the first page shows a bit of everything
        const groups = Object.keys(CATEGORIES).map((category) => PRESETS.filter((preset) => preset.category === category));
        const mixed = [];
        for (let i = 0; mixed.length < 25 && groups.some((group) => i < group.length); i++)
            for (const group of groups) if (group[i] && mixed.length < 25) mixed.push(group[i]);
        return mixed;
    }
    const [first, ...rest] = needle.split(/\s+/);
    const searchable = (preset: Preset) => `${preset.name} ${preset.frequency} ${preset.mode} ${preset.description} ${CATEGORIES[preset.category].name} ${CATEGORIES[preset.category].tag} ${preset.category}`.toLowerCase();
    const byCategory = PRESETS.filter((preset) => categoryStartsWith(preset.category, first) && rest.every((word) => searchable(preset).includes(word)));
    const byText = PRESETS.filter((preset) => [first, ...rest].every((word) => searchable(preset).includes(word)));
    // Name matches before description matches ("time" -> time signals before descriptions mentioning "night-time")
    const inName = (preset: Preset) => [first, ...rest].every((word) => preset.name.toLowerCase().includes(word));
    return [...new Set([...byCategory, ...byText.filter(inName), ...byText])].slice(0, 25);
}

/**
 * "⏱️ Time · WWV time signal (10 MHz)"
 * @param preset
 */
function presetLabel(preset: Preset): string {
    const { emoji, tag } = CATEGORIES[preset.category];
    return `${emoji} ${tag} · ${preset.name}`;
}

export { PRESETS, CATEGORIES, getPreset, searchPresets, presetLabel };
