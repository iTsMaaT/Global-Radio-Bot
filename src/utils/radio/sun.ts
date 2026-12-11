/**
 * Sun position and sunrise/sunset (NOAA's simplified equations, good to about a minute).
 */

const rad = (degrees: number) => (degrees * Math.PI) / 180;
const deg = (radians: number) => (radians * 180) / Math.PI;

/**
 * Equation of time (minutes) and declination (radians) for a moment.
 * @param date
 */
function solarTerms(date: Date): { eqTime: number, declination: number } {
    const start = Date.UTC(date.getUTCFullYear(), 0, 1);
    const dayOfYear = Math.floor((date.getTime() - start) / 86400000);
    const hours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
    const daysInYear = date.getUTCFullYear() % 4 === 0 ? 366 : 365;
    const gamma = ((2 * Math.PI) / daysInYear) * (dayOfYear + (hours - 12) / 24);
    const eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma)
        - 0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma));
    const declination = 0.006918 - 0.399912 * Math.cos(gamma) + 0.070257 * Math.sin(gamma) - 0.006758 * Math.cos(2 * gamma)
        + 0.000907 * Math.sin(2 * gamma) - 0.002697 * Math.cos(3 * gamma) + 0.00148 * Math.sin(3 * gamma);
    return { eqTime, declination };
}

/**
 * Sun elevation above the horizon.
 * @param date
 * @param lat
 * @param lon
 * @returns Degrees (negative: below the horizon)
 */
function solarElevation(date: Date, lat: number, lon: number): number {
    const { eqTime, declination } = solarTerms(date);
    const minutes = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
    const trueSolarTime = minutes + eqTime + 4 * lon;
    const hourAngle = rad(trueSolarTime / 4 - 180);
    const cosZenith = Math.sin(rad(lat)) * Math.sin(declination) + Math.cos(rad(lat)) * Math.cos(declination) * Math.cos(hourAngle);
    return 90 - deg(Math.acos(Math.max(-1, Math.min(1, cosZenith))));
}

/**
 * Sunrise and sunset of one UTC day.
 * @param dayStart Midnight UTC (ms)
 * @param lat
 * @param lon
 * @returns Times in ms, or polar day / night
 */
function sunTimesOn(dayStart: number, lat: number, lon: number): { sunrise: number, sunset: number } | "day" | "night" {
    const { eqTime, declination } = solarTerms(new Date(dayStart + 12 * 3600000));
    const cosHourAngle = Math.cos(rad(90.833)) / (Math.cos(rad(lat)) * Math.cos(declination)) - Math.tan(rad(lat)) * Math.tan(declination);
    if (cosHourAngle > 1) return "night";
    if (cosHourAngle < -1) return "day";
    const hourAngle = deg(Math.acos(cosHourAngle));
    return {
        sunrise: dayStart + (720 - 4 * (lon + hourAngle) - eqTime) * 60000,
        sunset: dayStart + (720 - 4 * (lon - hourAngle) - eqTime) * 60000,
    };
}

/**
 * The next sunrise and sunset after a moment.
 * @param date
 * @param lat
 * @param lon
 */
function nextSunEvents(date: Date, lat: number, lon: number): { sunrise: number | null, sunset: number | null, polar: "day" | "night" | null } {
    const now = date.getTime();
    const today = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
    const events: { sunrise: number | null, sunset: number | null, polar: "day" | "night" | null } = { sunrise: null, sunset: null, polar: null };
    for (let day = -1; day <= 2; day++) {
        const times = sunTimesOn(today + day * 86400000, lat, lon);
        if (typeof times === "string") {
            if (day === 0) events.polar = times;
            continue;
        }
        if (times.sunrise > now && events.sunrise === null) events.sunrise = times.sunrise;
        if (times.sunset > now && events.sunset === null) events.sunset = times.sunset;
    }
    return events;
}

export { solarElevation, nextSunEvents };
