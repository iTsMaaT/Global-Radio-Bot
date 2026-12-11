// Node accepts null here (it's a no-op); @types/node doesn't list it
declare function clearTimeout(timeout: NodeJS.Timeout | string | number | null | undefined): void;
declare function clearInterval(timeout: NodeJS.Timeout | string | number | null | undefined): void;

// SQLite rows aren't typed at compile time: every query reads columns it knows, so rows come back as `any`
declare module "node:sqlite" {
    interface StatementSync {
        get(...anonymousParameters: import("node:sqlite").SQLInputValue[]): any;
        all(...anonymousParameters: import("node:sqlite").SQLInputValue[]): any[];
    }
}

// app.ts keeps the original console methods here before routing console.* through the bot's logger
interface Console {
    logger: (...data: unknown[]) => void;
    warner: (...data: unknown[]) => void;
}
