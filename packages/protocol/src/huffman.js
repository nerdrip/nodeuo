// UO outgoing-packet Huffman compression.
//
// Server -> Client packets are Huffman compressed using a static canonical UO
// codebook (257 entries: 256 byte values + terminator). Client -> Server
// packets are NOT compressed.
//
// Encoder ported from ServUO Server/Network/Compression.cs (GPL-2.0).
// Decoder builds a binary tree from the same encoding table so that the two
// stay consistent by construction.

/**
 * Flat codebook: 257 pairs of (bitCount, bitValue). Indices 0..255 correspond
 * to byte values; index 256 is the terminator.
 *
 * Taken verbatim from ServUO's _huffmanTable (Server/Network/Compression.cs).
 * @type {ReadonlyArray<number>}
 */
export const HUFFMAN_TABLE = Object.freeze([
  // byte -> (bitCount, bitValue)
  0x2, 0x000, 0x5, 0x01F, 0x6, 0x022, 0x7, 0x034, 0x7, 0x075, 0x6, 0x028, 0x6, 0x03B, 0x7, 0x032, 0x8, 0x0E0, 0x8,
  0x062, 0x7, 0x056, 0x8, 0x079, 0x9, 0x19D, 0x8, 0x097, 0x6, 0x02A, 0x7, 0x057, 0x8, 0x071, 0x8, 0x05B, 0x9, 0x1CC,
  0x8, 0x0A7, 0x7, 0x025, 0x7, 0x04F, 0x8, 0x066, 0x8, 0x07D, 0x9, 0x191, 0x9, 0x1CE, 0x7, 0x03F, 0x9, 0x090, 0x8,
  0x059, 0x8, 0x07B, 0x8, 0x091, 0x8, 0x0C6, 0x6, 0x02D, 0x9, 0x186, 0x8, 0x06F, 0x9, 0x093, 0xA, 0x1CC, 0x8, 0x05A,
  0xA, 0x1AE, 0xA, 0x1C0, 0x9, 0x148, 0x9, 0x14A, 0x9, 0x082, 0xA, 0x19F, 0x9, 0x171, 0x9, 0x120, 0x9, 0x0E7, 0xA,
  0x1F3, 0x9, 0x14B, 0x9, 0x100, 0x9, 0x190, 0x6, 0x013, 0x9, 0x161, 0x9, 0x125, 0x9, 0x133, 0x9, 0x195, 0x9, 0x173,
  0x9, 0x1CA, 0x9, 0x086, 0x9, 0x1E9, 0x9, 0x0DB, 0x9, 0x1EC, 0x9, 0x08B, 0x9, 0x085, 0x5, 0x00A, 0x8, 0x096, 0x8,
  0x09C, 0x9, 0x1C3, 0x9, 0x19C, 0x9, 0x08F, 0x9, 0x18F, 0x9, 0x091, 0x9, 0x087, 0x9, 0x0C6, 0x9, 0x177, 0x9, 0x089,
  0x9, 0x0D6, 0x9, 0x08C, 0x9, 0x1EE, 0x9, 0x1EB, 0x9, 0x084, 0x9, 0x164, 0x9, 0x175, 0x9, 0x1CD, 0x8, 0x05E, 0x9,
  0x088, 0x9, 0x12B, 0x9, 0x172, 0x9, 0x10A, 0x9, 0x08D, 0x9, 0x13A, 0x9, 0x11C, 0xA, 0x1E1, 0xA, 0x1E0, 0x9, 0x187,
  0xA, 0x1DC, 0xA, 0x1DF, 0x7, 0x074, 0x9, 0x19F, 0x8, 0x08D, 0x8, 0x0E4, 0x7, 0x079, 0x9, 0x0EA, 0x9, 0x0E1, 0x8,
  0x040, 0x7, 0x041, 0x9, 0x10B, 0x9, 0x0B0, 0x8, 0x06A, 0x8, 0x0C1, 0x7, 0x071, 0x7, 0x078, 0x8, 0x0B1, 0x9, 0x14C,
  0x7, 0x043, 0x8, 0x076, 0x7, 0x066, 0x7, 0x04D, 0x9, 0x08A, 0x6, 0x02F, 0x8, 0x0C9, 0x9, 0x0CE, 0x9, 0x149, 0x9,
  0x160, 0xA, 0x1BA, 0xA, 0x19E, 0xA, 0x39F, 0x9, 0x0E5, 0x9, 0x194, 0x9, 0x184, 0x9, 0x126, 0x7, 0x030, 0x8, 0x06C,
  0x9, 0x121, 0x9, 0x1E8, 0xA, 0x1C1, 0xA, 0x11D, 0xA, 0x163, 0xA, 0x385, 0xA, 0x3DB, 0xA, 0x17D, 0xA, 0x106, 0xA,
  0x397, 0xA, 0x24E, 0x7, 0x02E, 0x8, 0x098, 0xA, 0x33C, 0xA, 0x32E, 0xA, 0x1E9, 0x9, 0x0BF, 0xA, 0x3DF, 0xA, 0x1DD,
  0xA, 0x32D, 0xA, 0x2ED, 0xA, 0x30B, 0xA, 0x107, 0xA, 0x2E8, 0xA, 0x3DE, 0xA, 0x125, 0xA, 0x1E8, 0x9, 0x0E9, 0xA,
  0x1CD, 0xA, 0x1B5, 0x9, 0x165, 0xA, 0x232, 0xA, 0x2E1, 0xB, 0x3AE, 0xB, 0x3C6, 0xB, 0x3E2, 0xA, 0x205, 0xA, 0x29A,
  0xA, 0x248, 0xA, 0x2CD, 0xA, 0x23B, 0xB, 0x3C5, 0xA, 0x251, 0xA, 0x2E9, 0xA, 0x252, 0x9, 0x1EA, 0xB, 0x3A0, 0xB,
  0x391, 0xA, 0x23C, 0xB, 0x392, 0xB, 0x3D5, 0xA, 0x233, 0xA, 0x2CC, 0xB, 0x390, 0xA, 0x1BB, 0xB, 0x3A1, 0xB, 0x3C4,
  0xA, 0x211, 0xA, 0x203, 0x9, 0x12A, 0xA, 0x231, 0xB, 0x3E0, 0xA, 0x29B, 0xB, 0x3D7, 0xA, 0x202, 0xB, 0x3AD, 0xA,
  0x213, 0xA, 0x253, 0xA, 0x32C, 0xA, 0x23D, 0xA, 0x23F, 0xA, 0x32F, 0xA, 0x11C, 0xA, 0x384, 0xA, 0x31C, 0xA, 0x17C,
  0xA, 0x30A, 0xA, 0x2E0, 0xA, 0x276, 0xA, 0x250, 0xB, 0x3E3, 0xA, 0x396, 0xA, 0x18F, 0xA, 0x204, 0xA, 0x206, 0xA,
  0x230, 0xA, 0x265, 0xA, 0x212, 0xA, 0x23E, 0xB, 0x3AC, 0xB, 0x393, 0xB, 0x3E1, 0xA, 0x1DE, 0xB, 0x3D6, 0xA, 0x31D,
  0xB, 0x3E5, 0xB, 0x3E4, 0xA, 0x207, 0xB, 0x3C7, 0xA, 0x277, 0xB, 0x3D4, 0x8, 0x0C0, 0xA, 0x162, 0xA, 0x3DA, 0xA,
  0x124, 0xA, 0x1B4, 0xA, 0x264, 0xA, 0x33D, 0xA, 0x1D1, 0xA, 0x1AF, 0xA, 0x39E, 0xA, 0x24F, 0xB, 0x373, 0xA, 0x249,
  0xB, 0x372, 0x9, 0x167, 0xA, 0x210, 0xA, 0x23A, 0xA, 0x1B8, 0xB, 0x3AF, 0xA, 0x18E, 0xA, 0x2EC, 0x7, 0x062, 0x4,
  0x00D,
]);

// Index of the terminator entry inside the flat table.
const TERMINATOR_INDEX = 0x200; // == 256 * 2
const MAX_CODE_BITS = Math.max(...HUFFMAN_TABLE.filter((_, i) => i % 2 === 0));

/**
 * Huffman-compress `input` into a new Uint8Array.
 *
 * The stream ends with a byte-aligned terminator. Encoded output above
 * the 64 KiB limit returns an empty array, matching ServUO's `length = 0`
 * overflow contract.
 *
 * @param {Uint8Array} input raw payload (server -> client)
 * @returns {Uint8Array} compressed bytes, or zero-length on overflow
 */
export function huffmanCompress(input) {
  // Queued socket writes retain the whole backing store of the returned view.
  const bits = input.length * MAX_CODE_BITS + HUFFMAN_TABLE[TERMINATOR_INDEX];
  const MAX_OUT = Math.min(0x10000, Math.ceil(bits / 8));
  const output = new Uint8Array(MAX_OUT);
  const table = HUFFMAN_TABLE;

  let bitCount = 0;
  let bitValue = 0;
  let outPos = 0;

  for (let i = 0; i < input.length; i++) {
    const entry = input[i] << 1;
    const codeLen = table[entry];
    const codeVal = table[entry + 1];

    bitCount += codeLen;
    bitValue = ((bitValue << codeLen) | codeVal) >>> 0;

    while (bitCount >= 8) {
      bitCount -= 8;
      if (outPos >= MAX_OUT) return new Uint8Array(0); // overflow
      output[outPos++] = (bitValue >>> bitCount) & 0xff;
    }
  }

  // Terminator code.
  const termLen = table[TERMINATOR_INDEX];
  const termVal = table[TERMINATOR_INDEX + 1];
  bitCount += termLen;
  bitValue = ((bitValue << termLen) | termVal) >>> 0;

  // Align to byte boundary by padding with zero bits.
  if ((bitCount & 7) !== 0) {
    const pad = 8 - (bitCount & 7);
    bitValue = (bitValue << pad) >>> 0;
    bitCount += pad;
  }

  while (bitCount >= 8) {
    bitCount -= 8;
    if (outPos >= MAX_OUT) return new Uint8Array(0);
    output[outPos++] = (bitValue >>> bitCount) & 0xff;
  }

  return output.subarray(0, outPos);
}

// ---------------------------------------------------------------------------
// Decoder — builds a binary decode tree from the same encoding table so that
// encoder and decoder cannot drift apart.
// ---------------------------------------------------------------------------

/**
 * Decode tree nodes live in a flat Int32Array of (left, right) pairs.
 * - Positive value     → child node index (times 2)
 * - Negative value     → -(leaf symbol), where symbol 0..255 is byte value,
 *                        and symbol 256 is the terminator.
 * - Zero               → unassigned (should never be traversed for a valid
 *                        bitstream; indicates a malformed input).
 *
 * Building the tree is O(table size × max code length) = trivial.
 */
function buildDecodeTree() {
  // Upper bound on nodes: 2 * 257 is enough (one node per prefix bit on the
  // worst path). We grow as needed.
  const tree = [0, 0]; // root pair
  const table = HUFFMAN_TABLE;

  for (let sym = 0; sym <= 256; sym++) {
    const idx = sym << 1;
    const codeLen = table[idx];
    const codeVal = table[idx + 1];
    // symbol 0 stored as -0 would collide with "unassigned"; we offset by 1
    // internally and subtract on decode. Symbol 256 -> -257.
    const leafMarker = -(sym + 1);

    let node = 0; // current pair index (0 = root)
    for (let bit = codeLen - 1; bit >= 0; bit--) {
      const b = (codeVal >>> bit) & 1;
      const childSlot = node + b;
      if (bit === 0) {
        // Last bit -> install the leaf marker here.
        if (tree[childSlot] !== 0) {
          throw new Error(`Huffman table collision at symbol ${sym}`);
        }
        tree[childSlot] = leafMarker;
      } else {
        // Intermediate bit -> follow or create a child pair.
        let next = tree[childSlot];
        if (next === 0) {
          next = tree.length; // index of new pair
          tree.push(0, 0);
          tree[childSlot] = next;
        } else if (next < 0) {
          throw new Error(`Huffman prefix conflict at symbol ${sym}`);
        }
        node = next;
      }
    }
  }

  return new Int32Array(tree);
}

const DECODE_TREE = buildDecodeTree();

/**
 * Huffman-decode a server->client byte stream.
 *
 * UO encoders (ours and ServUO) emit ONE Huffman-coded buffer per packet:
 * symbols + terminator (4 bits, 0x00D = sym 256) + zero-padding to the next
 * byte boundary. When several packets are concatenated in a single TCP write,
 * the resulting stream contains multiple [bits...|terminator|pad] groups
 * back-to-back. To recover all of them, on terminator we drop any remaining
 * bits in the *current* byte (they're padding) and resume decoding fresh from
 * the next byte. If the input ends partway through a symbol, the partial bits
 * are discarded.
 *
 * @param {Uint8Array} input compressed bytes
 * @returns {Uint8Array} decoded bytes
 */
export class UOHuffmanStreamDecoder {
  constructor() {
    // A TCP read boundary is unrelated to a Huffman packet boundary. Keep the
    // current decode-tree node between pushes so a symbol split across two
    // reads is decoded exactly once. Packet terminators are byte-aligned by
    // the canonical encoder, therefore no separate bit reservoir is needed.
    this.node = 0;
    this.bytesIn = 0;
    this.bytesOut = 0;
    this.packets = 0;
  }

  /** Decode one arbitrary fragment of the server -> client TCP stream. */
  push(input) {
    const source = input instanceof Uint8Array ? input : new Uint8Array(input ?? 0);
    const tree = DECODE_TREE;
    // Worst-case expansion is 8 output bits per 2 input bits = 4x. A small
    // pad also covers output already implied by a partial prefix from the
    // previous fragment.
    const out = new Uint8Array(source.length * 4 + 16);
    let outPos = 0;
    let node = this.node;

    for (let i = 0; i < source.length; i++) {
      const byte = source[i];
      for (let bit = 7; bit >= 0; bit--) {
        const child = tree[node + ((byte >>> bit) & 1)];
        if (child > 0) {
          node = child;
          continue;
        }
        if (child === 0) {
          this.node = 0;
          throw new Error('Huffman decode: traversed into unassigned node (malformed stream)');
        }
        const sym = -child - 1;
        if (sym === 256) {
          // The rest of this byte is canonical zero padding. Resume at the
          // root on the next byte, which may begin another compressed packet.
          node = 0;
          this.packets++;
          break;
        }
        out[outPos++] = sym;
        node = 0;
      }
    }

    this.node = node;
    this.bytesIn += source.length;
    this.bytesOut += outPos;
    return out.subarray(0, outPos);
  }

  reset() { this.node = 0; }

  snapshot() {
    return {
      bytesIn: this.bytesIn,
      bytesOut: this.bytesOut,
      packets: this.packets,
      partialSymbol: this.node !== 0,
    };
  }
}

export function huffmanDecompress(input) {
  return new UOHuffmanStreamDecoder().push(input);
}
