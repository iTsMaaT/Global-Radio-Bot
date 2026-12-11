// Set once the bot finished starting (src/app/events/clientReady): commands answer "still starting" until then
let initialized = false;

export function isInitialized(): boolean {
    return initialized;
}

export function markInitialized() {
    initialized = true;
}
