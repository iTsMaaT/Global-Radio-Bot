import { getJson } from "./http";

/**
 * Wikidata knows the frequency, location, website and sometimes the stream of many broadcast stations.
 * Used to identify which station is on a frequency near the listener.
 */
export type WikidataStation = {
    /** Q-id */
    id: string;
    name: string;
    /** km from the search point */
    distance: number;
    website: string | null;
    stream: string | null;
};

const ENDPOINT = "https://query.wikidata.org/sparql";
const UNITS: Record<string, number> = {
    "http://www.wikidata.org/entity/Q732707": 1e6, // megahertz
    "http://www.wikidata.org/entity/Q2143992": 1e3, // kilohertz
    "http://www.wikidata.org/entity/Q39369": 1, // hertz
};

/**
 * Stations broadcasting on a frequency within a radius of a point.
 * @param hz
 * @param location
 * @param radiusKm
 * @returns Closest first
 */
async function stationsOnFrequency(hz: number, { lat, lon }: { lat: number, lon: number }, radiusKm: number): Promise<WikidataStation[]> {
    const query = `SELECT ?s ?sLabel ?amount ?unit ?dist ?web ?stream WHERE {
  SERVICE wikibase:around { ?s wdt:P625 ?loc . bd:serviceParam wikibase:center "Point(${lon} ${lat})"^^geo:wktLiteral . bd:serviceParam wikibase:radius "${Math.round(radiusKm)}" . bd:serviceParam wikibase:distance ?dist . }
  ?s p:P2144/psv:P2144 [ wikibase:quantityAmount ?amount ; wikibase:quantityUnit ?unit ] .
  OPTIONAL { ?s wdt:P856 ?web . }
  OPTIONAL { ?s wdt:P963 ?stream . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,fr,es,de,it,pt,nl,mul" . }
} LIMIT 3000`;
    const url = `${ENDPOINT}?format=json&query=${encodeURIComponent(query)}`;
    const options = { timeout: 20000, headers: { Accept: "application/sparql-results+json" } };
    // The query service throws the odd 502/503 under load: one retry
    const result = await getJson(url, options).catch(async (error) => {
        if (!/HTTP 5\d\d/.test(error.message)) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1500));
        return getJson(url, options);
    });

    const stations = new Map<string, WikidataStation>();
    for (const row of result.results?.bindings ?? []) {
        const factor = UNITS[row.unit?.value];
        if (!factor) continue;
        // Within 50 kHz: FM channels are 100-200 kHz apart
        if (Math.abs(Number(row.amount.value) * factor - hz) > 50e3) continue;
        const id = row.s.value.split("/").pop();
        const existing = stations.get(id);
        stations.set(id, {
            id,
            name: row.sLabel?.value ?? id,
            distance: Number(row.dist.value),
            website: existing?.website ?? row.web?.value ?? null,
            stream: existing?.stream ?? row.stream?.value ?? null,
        });
    }
    return [...stations.values()].sort((a, b) => a.distance - b.distance);
}

export { stationsOnFrequency };
