import fs from "node:fs";
import path from "node:path";

/**
 * Represents the base configuration object.
 */
export type BaseConfig = Record<string, any>;
class Config {
    declare configFilePath: string;
    declare envConfig: { OWNER_ID: string | undefined; STATUS_CHANNEL_ID: string | undefined; GLOBAL_BLACKLIST: string[]; SUPERUSER_WHITELIST: string[]; };
    declare baseConfig: any;
    declare config: any;

    constructor() {
        // Resolved from the project root: this file runs from the build output, not from src/
        this.configFilePath = process.env.CONFIG_FILEPATH || path.resolve(process.cwd(), "src/utils/config/config.jsonc");
        
        this.envConfig = {
            OWNER_ID: process.env.OWNER_ID,
            STATUS_CHANNEL_ID: process.env.STATUS_CHANNEL_ID,
            GLOBAL_BLACKLIST: process.env.GLOBAL_BLACKLIST?.split(",").map(s => s.trim()).filter(Boolean) || [],
            SUPERUSER_WHITELIST: process.env.SUPERUSER_WHITELIST?.split(",").map(s => s.trim()).filter(Boolean) || [],
        };
        this.loadBaseConfig();
    }

    /**
     * Strip comments from a JSON string.
     * @param jsonString
     */
    stripJsonComments(jsonString: string): string {
        let insideString = false;
        let insideSingleLineComment = false;
        let insideMultiLineComment = false;
        let result = "";
        let prevChar = "";
        
        for (let i = 0; i < jsonString.length; i++) {
            const currentChar = jsonString[i];
            const nextChar = jsonString[i + 1];
      
            if (insideSingleLineComment) {
                if (currentChar === "\n" || currentChar === "\r") {
                    insideSingleLineComment = false;
                    result += currentChar;
                }
                continue;
            }
      
            if (insideMultiLineComment) {
                if (currentChar === "*" && nextChar === "/") {
                    insideMultiLineComment = false;
                    i++; // Skip '/'
                }
                continue;
            }
      
            if (insideString) {
                if (currentChar === "\"" && prevChar !== "\\") 
                    insideString = false;
            
                result += currentChar;
            } else if (currentChar === "\"" && !insideString) {
                insideString = true;
                result += currentChar;
            } else if (currentChar === "/" && nextChar === "/") {
                insideSingleLineComment = true;
                i++; // Skip nextChar
            } else if (currentChar === "/" && nextChar === "*") {
                insideMultiLineComment = true;
                i++; // Skip nextChar
            } else {
                result += currentChar;
            }
      
            prevChar = currentChar;
        }
      
        return result;
    }      

    /**
     * Load the base configuration from a JSON file.
     * @private
     */
    loadBaseConfig() {
        const fileContent = fs.readFileSync(this.configFilePath, "utf-8");
        const strippedFileContent = this.stripJsonComments(fileContent);
        this.baseConfig = JSON.parse(strippedFileContent);
        this.config = { ...this.baseConfig, ...this.envConfig };
    }   

    /**
     * Reload the configuration from the file.
     */
    reload(): Config {
    
        this.loadBaseConfig();
        return this;
    }

    /**
     * Get the value of a specific configuration key.
     * @param key
     */
    get(key: keyof BaseConfig): any {
        if (this.config["warnForConfigNotInBaseConfig"] && !(key in this.baseConfig) && !(key in this.envConfig)) 
            console.warn(`The key "${key}" does not exist in the base configuration.`);

        return this.config[key];
    }

    /**
     * Set the value of a specific configuration key in memory.
     * @param key
     * @param value
     */
    set(key: keyof BaseConfig, value: any): Config {
        this.config[key] = value;
        // this.reload();
        return this;
    }

    /**
     * Reset a specific configuration key to its original value in memory.
     * @param key
     */
    reset(key: keyof BaseConfig): Config {
        if (key in this.baseConfig) 
            this.config[key] = this.baseConfig[key];
        else 
            this.config[key] = undefined;
    
        return this;
    }

    /**
     * Reset all configuration keys to their original values in memory.
     */
    resetAll(): Config {
        this.config = { ...this.baseConfig };
        return this;
    }

    /**
     * Check if a specific configuration key exists.
     * @param key
     */
    has(key: keyof BaseConfig): boolean {
        return key in this.config;
    }

    /**
     * Get all configuration key-value pairs.
     */
    getAll(): BaseConfig {
        return this.config;
    }

    /**
     * Get all configuration keys.
     */
    getAllBaseConfig(): BaseConfig {
        return this.baseConfig;
    }
    
    /**
     * Remove a specific key from the configuration.
     * @param key
     */
    delete(key: keyof BaseConfig): Config {
        if (key in this.config) 
            delete this.config[key];
        else 
            throw new Error(`Key "${key}" does not exist in the configuration.`);

        return this;
    }
}

// Singleton instance
const configInstance = new Config();

export default configInstance;
