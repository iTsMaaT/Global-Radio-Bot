import { EmbedBuilder, type APIEmbed, type UserResolvable } from "discord.js";
import { client } from "../client";
import config from "../config/configUtils";
const colors = config.get("defaultEmbedColors");
const TITLE_LIMIT = 256;
const DESCRIPTION_LIMIT = 4096;
const MENTION = /<(#|@[!&]?)\d+>/;

/** A title or description (picked by length), or embed fields */
type EmbedInput = string | (APIEmbed & { timestamp?: number | Date });

/**
 * Generates different types of embedded messages.
 */

class EmbedGenerator extends EmbedBuilder {
    /**
     * Create an error embed.
     * @param data - The data for the embed.
     * @returns The created error embed.
     */
    error(data: EmbedInput): EmbedGenerator {
        return this.create(data, (typeof data === "object" && data.color) || colors.error);
    }

    /**
     * Create a success embed.
     * @param data - The data for the embed.
     * @returns The created success embed.
     */
    success(data: EmbedInput): EmbedGenerator {
        return this.create(data, (typeof data === "object" && data.color) || colors.success);
    }

    /**
     * Create a warning embed.
     * @param data - The data for the embed.
     * @returns The created warning embed.
     */
    warning(data: EmbedInput): EmbedGenerator {
        return this.create(data, (typeof data === "object" && data.color) || colors.warning);
    }

    /**
     * Create an info embed.
     * @param data - The data for the embed.
     * @returns The created info embed.
     */
    info(data: EmbedInput): EmbedGenerator {
        return this.create(data, (typeof data === "object" && data.color) || colors.info);
    }

    /**
     * Create an embed with the given data and color.
     * @param data - The data for the embed.
     * @param color - The color for the embed.
     * @returns The created embed.
     */
    create(data: EmbedInput, color: number): EmbedGenerator {
        // A string becomes the title, unless it's too long for one (256 max) or has a mention (titles show them raw)
        if (typeof data == "string") {
            data = data.length > TITLE_LIMIT || MENTION.test(data)
                ? { description: data.length > DESCRIPTION_LIMIT ? `${data.slice(0, DESCRIPTION_LIMIT - 1)}…` : data }
                : { title: data };
        }
        return new EmbedGenerator(data)
            .setColor(color)
            .setTimestamp(data.timestamp || new Date());
    }

    /**
     * Set the author of the embed.
     * @param user - The user object to set as the author.
     * @returns The EmbedGenerator instance.
     */
    withAuthor(user?: UserResolvable | null): EmbedGenerator {
        let author;
        if (!client) return this;

        if (user) 
            author = client.users.resolve(user);
        else
            author = client.user;
        
        if (!author) return this;
        return this.setAuthor({
            name: author.username,
            iconURL: author.displayAvatarURL(),
        });
    }
}

const embedGenerator = new EmbedGenerator();
Object.freeze(embedGenerator);
export default embedGenerator;
