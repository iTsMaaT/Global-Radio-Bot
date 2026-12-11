import zlib from "node:zlib";

/**
 * Minimal PNG encoder (8-bit RGB, no interlacing): enough for waterfall pictures without an image library.
 */

/**
 * @param type
 * @param data
 */
function chunk(type: string, data: Buffer): Buffer {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
}

/**
 * @param width
 * @param height
 * @param rgb width * height * 3 bytes, row by row
 */
function encodePng(width: number, height: number, rgb: Uint8Array): Buffer {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header[8] = 8; // bit depth
    header[9] = 2; // RGB
    // Every row starts with filter type 0 (none)
    const raw = Buffer.alloc((width * 3 + 1) * height);
    for (let y = 0; y < height; y++) {
        const offset = y * (width * 3 + 1);
        raw[offset] = 0;
        raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), offset + 1);
    }
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk("IHDR", header),
        chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
        chunk("IEND", Buffer.alloc(0)),
    ]);
}

/**
 * An RGB picture to draw on.
 */
class Canvas {
    declare width: number;
    declare height: number;
    declare pixels: Uint8Array<ArrayBuffer>;

    /**
     * @param width
     * @param height
     */
    constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
        this.pixels = new Uint8Array(width * height * 3);
    }

    /**
     * @param x
     * @param y
     * @param color
     * @param [alpha] 0-1
     */
    set(x: number, y: number, [r, g, b]: [number, number, number], alpha: number = 1) {
        x = Math.round(x);
        y = Math.round(y);
        if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
        const i = (y * this.width + x) * 3;
        this.pixels[i] = this.pixels[i] * (1 - alpha) + r * alpha;
        this.pixels[i + 1] = this.pixels[i + 1] * (1 - alpha) + g * alpha;
        this.pixels[i + 2] = this.pixels[i + 2] * (1 - alpha) + b * alpha;
    }

    /**
     * @param x
     * @param y
     * @param width
     * @param height
     * @param color
     * @param [alpha]
     */
    fill(x: number, y: number, width: number, height: number, color: [number, number, number], alpha: number = 1) {
        for (let dy = 0; dy < height; dy++)
            for (let dx = 0; dx < width; dx++) this.set(x + dx, y + dy, color, alpha);
    }

    /**
     * Draws text with a 3x5 pixel font (digits, ".", "k", "M", "H", "z", "-", " ").
     * @param text
     * @param x Left
     * @param y Top
     * @param color
     * @param [scale]
     */
    text(text: string, x: number, y: number, color: [number, number, number], scale: number = 2) {
        let cursor = x;
        for (const char of text) {
            const glyph = FONT[char] ?? FONT[" "];
            for (let row = 0; row < 5; row++) {
                for (let column = 0; column < 3; column++)
                    if (glyph[row] & (4 >> column)) this.fill(cursor + column * scale, y + row * scale, scale, scale, color);
            }
            cursor += 4 * scale;
        }
    }

    /**
     * @param text
     * @param [scale]
     * @returns Width in pixels
     */
    static textWidth(text: string, scale: number = 2): number {
        return text.length * 4 * scale - scale;
    }

    /** @returns */
    toPng(): Buffer {
        return encodePng(this.width, this.height, this.pixels);
    }
}

// 3 bits per row (left = 4), 5 rows
const FONT: Record<string, number[]> = {
    "0": [7, 5, 5, 5, 7], "1": [2, 6, 2, 2, 7], "2": [7, 1, 7, 4, 7], "3": [7, 1, 3, 1, 7], "4": [5, 5, 7, 1, 1],
    "5": [7, 4, 7, 1, 7], "6": [7, 4, 7, 5, 7], "7": [7, 1, 1, 2, 2], "8": [7, 5, 7, 5, 7], "9": [7, 5, 7, 1, 7],
    ".": [0, 0, 0, 0, 2], "-": [0, 0, 7, 0, 0], " ": [0, 0, 0, 0, 0],
    "k": [4, 5, 6, 5, 5], "M": [5, 7, 7, 5, 5], "H": [5, 5, 7, 5, 5], "z": [0, 7, 1, 2, 7],
};

export { encodePng, Canvas };
