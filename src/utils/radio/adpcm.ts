/**
 * IMA ADPCM decoder with OpenWebRX's sync frames: "SYNC" + int16 step index + int16 predictor,
 * then 1000 bytes (2000 samples) of nibbles, repeated. State carries over between websocket messages.
 */

const INDEX_TABLE = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8];
const STEP_TABLE = [
    7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45,
    50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307,
    337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066,
    2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899,
    15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];
const SYNC = [0x53, 0x59, 0x4e, 0x43]; // "SYNC"

class ImaAdpcmDecoder {
    declare stepIndex: any;
    declare predictor: any;
    declare step: number;
    declare synchronized: any;
    declare syncCounter: number;
    declare phase: number;
    declare syncBuffer: Buffer<ArrayBuffer>;
    declare syncBufferIndex: number;

    constructor() {
        this.reset();
    }

    reset() {
        this.stepIndex = 0;
        this.predictor = 0;
        this.step = 0;
        this.synchronized = 0;
        this.syncCounter = 0;
        this.phase = 0;
        this.syncBuffer = Buffer.alloc(4);
        this.syncBufferIndex = 0;
    }

    /**
     * @param nibble
     */
    decodeNibble(nibble: number): number {
        this.stepIndex = Math.min(Math.max(this.stepIndex + INDEX_TABLE[nibble], 0), 88);
        let diff = this.step >> 3;
        if (nibble & 1) diff += this.step >> 2;
        if (nibble & 2) diff += this.step >> 1;
        if (nibble & 4) diff += this.step;
        if (nibble & 8) diff = -diff;
        this.predictor = Math.min(Math.max(this.predictor + diff, -32768), 32767);
        this.step = STEP_TABLE[this.stepIndex];
        return this.predictor;
    }

    /**
     * Plain IMA ADPCM, no sync frames (OpenWebRX waterfall lines).
     * @param data
     * @returns 16-bit little-endian PCM
     */
    decode(data: Uint8Array): Buffer {
        const output = Buffer.alloc(data.length * 4);
        for (let i = 0; i < data.length; i++) {
            output.writeInt16LE(this.decodeNibble(data[i] & 0x0f), i * 4);
            output.writeInt16LE(this.decodeNibble(data[i] >> 4), i * 4 + 2);
        }
        return output;
    }

    /**
     * @param data
     * @returns 16-bit little-endian PCM
     */
    decodeWithSync(data: Uint8Array): Buffer {
        const output = Buffer.alloc(data.length * 4);
        let offset = 0;
        for (let i = 0; i < data.length; i++) {
            const byte = data[i];
            if (this.phase === 0) {
                if (byte !== SYNC[this.synchronized++]) this.synchronized = byte === SYNC[0] ? 1 : 0;
                if (this.synchronized === 4) {
                    this.syncBufferIndex = 0;
                    this.phase = 1;
                }
            } else if (this.phase === 1) {
                this.syncBuffer[this.syncBufferIndex++] = byte;
                if (this.syncBufferIndex === 4) {
                    this.stepIndex = this.syncBuffer.readInt16LE(0);
                    this.predictor = this.syncBuffer.readInt16LE(2);
                    this.syncCounter = 1000;
                    this.phase = 2;
                }
            } else {
                output.writeInt16LE(this.decodeNibble(byte & 0x0f), offset);
                output.writeInt16LE(this.decodeNibble(byte >> 4), offset + 2);
                offset += 4;
                if (this.syncCounter-- === 0) {
                    this.synchronized = 0;
                    this.phase = 0;
                }
            }
        }
        return output.subarray(0, offset);
    }
}

export { ImaAdpcmDecoder };
