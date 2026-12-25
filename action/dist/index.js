import { execFileSync } from 'child_process';
import { existsSync, readFileSync, appendFileSync } from 'fs';
import * as nc from 'crypto';

// Built from action/src. Do not edit.

var crypto2 = nc && typeof nc === "object" && "webcrypto" in nc ? nc.webcrypto : nc && typeof nc === "object" && "randomBytes" in nc ? nc : void 0;

// ../node_modules/@noble/hashes/esm/utils.js
function isBytes(a) {
  return a instanceof Uint8Array || ArrayBuffer.isView(a) && a.constructor.name === "Uint8Array";
}
function anumber(n) {
  if (!Number.isSafeInteger(n) || n < 0)
    throw new Error("positive integer expected, got " + n);
}
function abytes(b, ...lengths) {
  if (!isBytes(b))
    throw new Error("Uint8Array expected");
  if (lengths.length > 0 && !lengths.includes(b.length))
    throw new Error("Uint8Array expected of length " + lengths + ", got length=" + b.length);
}
function aexists(instance, checkFinished = true) {
  if (instance.destroyed)
    throw new Error("Hash instance has been destroyed");
  if (checkFinished && instance.finished)
    throw new Error("Hash#digest() has already been called");
}
function aoutput(out, instance) {
  abytes(out);
  const min = instance.outputLen;
  if (out.length < min) {
    throw new Error("digestInto() expects output buffer of length at least " + min);
  }
}
function u32(arr) {
  return new Uint32Array(arr.buffer, arr.byteOffset, Math.floor(arr.byteLength / 4));
}
function clean(...arrays) {
  for (let i = 0; i < arrays.length; i++) {
    arrays[i].fill(0);
  }
}
function createView(arr) {
  return new DataView(arr.buffer, arr.byteOffset, arr.byteLength);
}
function rotr(word, shift) {
  return word << 32 - shift | word >>> shift;
}
var isLE = /* @__PURE__ */ (() => new Uint8Array(new Uint32Array([287454020]).buffer)[0] === 68)();
function byteSwap(word) {
  return word << 24 & 4278190080 | word << 8 & 16711680 | word >>> 8 & 65280 | word >>> 24 & 255;
}
function byteSwap32(arr) {
  for (let i = 0; i < arr.length; i++) {
    arr[i] = byteSwap(arr[i]);
  }
  return arr;
}
var swap32IfBE = isLE ? (u) => u : byteSwap32;
var hasHexBuiltin = /* @__PURE__ */ (() => (
  // @ts-ignore
  typeof Uint8Array.from([]).toHex === "function" && typeof Uint8Array.fromHex === "function"
))();
var hexes = /* @__PURE__ */ Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));
function bytesToHex(bytes) {
  abytes(bytes);
  if (hasHexBuiltin)
    return bytes.toHex();
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += hexes[bytes[i]];
  }
  return hex;
}
var asciis = { _0: 48, _9: 57, A: 65, F: 70, a: 97, f: 102 };
function asciiToBase16(ch) {
  if (ch >= asciis._0 && ch <= asciis._9)
    return ch - asciis._0;
  if (ch >= asciis.A && ch <= asciis.F)
    return ch - (asciis.A - 10);
  if (ch >= asciis.a && ch <= asciis.f)
    return ch - (asciis.a - 10);
  return;
}
function hexToBytes(hex) {
  if (typeof hex !== "string")
    throw new Error("hex string expected, got " + typeof hex);
  if (hasHexBuiltin)
    return Uint8Array.fromHex(hex);
  const hl = hex.length;
  const al = hl / 2;
  if (hl % 2)
    throw new Error("hex string expected, got unpadded hex of length " + hl);
  const array = new Uint8Array(al);
  for (let ai = 0, hi = 0; ai < al; ai++, hi += 2) {
    const n1 = asciiToBase16(hex.charCodeAt(hi));
    const n2 = asciiToBase16(hex.charCodeAt(hi + 1));
    if (n1 === void 0 || n2 === void 0) {
      const char = hex[hi] + hex[hi + 1];
      throw new Error('hex string expected, got non-hex character "' + char + '" at index ' + hi);
    }
    array[ai] = n1 * 16 + n2;
  }
  return array;
}
function utf8ToBytes(str) {
  if (typeof str !== "string")
    throw new Error("string expected");
  return new Uint8Array(new TextEncoder().encode(str));
}
function toBytes(data2) {
  if (typeof data2 === "string")
    data2 = utf8ToBytes(data2);
  abytes(data2);
  return data2;
}
function concatBytes(...arrays) {
  let sum = 0;
  for (let i = 0; i < arrays.length; i++) {
    const a = arrays[i];
    abytes(a);
    sum += a.length;
  }
  const res = new Uint8Array(sum);
  for (let i = 0, pad = 0; i < arrays.length; i++) {
    const a = arrays[i];
    res.set(a, pad);
    pad += a.length;
  }
  return res;
}
var Hash = class {
};
function createHasher(hashCons) {
  const hashC = (msg) => hashCons().update(toBytes(msg)).digest();
  const tmp = hashCons();
  hashC.outputLen = tmp.outputLen;
  hashC.blockLen = tmp.blockLen;
  hashC.create = () => hashCons();
  return hashC;
}
function randomBytes(bytesLength = 32) {
  if (crypto2 && typeof crypto2.getRandomValues === "function") {
    return crypto2.getRandomValues(new Uint8Array(bytesLength));
  }
  if (crypto2 && typeof crypto2.randomBytes === "function") {
    return Uint8Array.from(crypto2.randomBytes(bytesLength));
  }
  throw new Error("crypto.getRandomValues must be defined");
}

// ../node_modules/@noble/hashes/esm/_md.js
function setBigUint64(view2, byteOffset, value, isLE2) {
  if (typeof view2.setBigUint64 === "function")
    return view2.setBigUint64(byteOffset, value, isLE2);
  const _32n2 = BigInt(32);
  const _u32_max = BigInt(4294967295);
  const wh = Number(value >> _32n2 & _u32_max);
  const wl = Number(value & _u32_max);
  const h = isLE2 ? 4 : 0;
  const l = isLE2 ? 0 : 4;
  view2.setUint32(byteOffset + h, wh, isLE2);
  view2.setUint32(byteOffset + l, wl, isLE2);
}
function Chi(a, b, c) {
  return a & b ^ ~a & c;
}
function Maj(a, b, c) {
  return a & b ^ a & c ^ b & c;
}
var HashMD = class extends Hash {
  constructor(blockLen, outputLen, padOffset, isLE2) {
    super();
    this.finished = false;
    this.length = 0;
    this.pos = 0;
    this.destroyed = false;
    this.blockLen = blockLen;
    this.outputLen = outputLen;
    this.padOffset = padOffset;
    this.isLE = isLE2;
    this.buffer = new Uint8Array(blockLen);
    this.view = createView(this.buffer);
  }
  update(data2) {
    aexists(this);
    data2 = toBytes(data2);
    abytes(data2);
    const { view: view2, buffer, blockLen } = this;
    const len = data2.length;
    for (let pos = 0; pos < len; ) {
      const take = Math.min(blockLen - this.pos, len - pos);
      if (take === blockLen) {
        const dataView = createView(data2);
        for (; blockLen <= len - pos; pos += blockLen)
          this.process(dataView, pos);
        continue;
      }
      buffer.set(data2.subarray(pos, pos + take), this.pos);
      this.pos += take;
      pos += take;
      if (this.pos === blockLen) {
        this.process(view2, 0);
        this.pos = 0;
      }
    }
    this.length += data2.length;
    this.roundClean();
    return this;
  }
  digestInto(out) {
    aexists(this);
    aoutput(out, this);
    this.finished = true;
    const { buffer, view: view2, blockLen, isLE: isLE2 } = this;
    let { pos } = this;
    buffer[pos++] = 128;
    clean(this.buffer.subarray(pos));
    if (this.padOffset > blockLen - pos) {
      this.process(view2, 0);
      pos = 0;
    }
    for (let i = pos; i < blockLen; i++)
      buffer[i] = 0;
    setBigUint64(view2, blockLen - 8, BigInt(this.length * 8), isLE2);
    this.process(view2, 0);
    const oview = createView(out);
    const len = this.outputLen;
    if (len % 4)
      throw new Error("_sha2: outputLen should be aligned to 32bit");
    const outLen = len / 4;
    const state = this.get();
    if (outLen > state.length)
      throw new Error("_sha2: outputLen bigger than state");
    for (let i = 0; i < outLen; i++)
      oview.setUint32(4 * i, state[i], isLE2);
  }
  digest() {
    const { buffer, outputLen } = this;
    this.digestInto(buffer);
    const res = buffer.slice(0, outputLen);
    this.destroy();
    return res;
  }
  _cloneInto(to) {
    to || (to = new this.constructor());
    to.set(...this.get());
    const { blockLen, buffer, length, finished, destroyed, pos } = this;
    to.destroyed = destroyed;
    to.finished = finished;
    to.length = length;
    to.pos = pos;
    if (length % blockLen)
      to.buffer.set(buffer);
    return to;
  }
  clone() {
    return this._cloneInto();
  }
};
var SHA256_IV = /* @__PURE__ */ Uint32Array.from([
  1779033703,
  3144134277,
  1013904242,
  2773480762,
  1359893119,
  2600822924,
  528734635,
  1541459225
]);
var SHA512_IV = /* @__PURE__ */ Uint32Array.from([
  1779033703,
  4089235720,
  3144134277,
  2227873595,
  1013904242,
  4271175723,
  2773480762,
  1595750129,
  1359893119,
  2917565137,
  2600822924,
  725511199,
  528734635,
  4215389547,
  1541459225,
  327033209
]);

// ../node_modules/@noble/hashes/esm/_u64.js
var U32_MASK64 = /* @__PURE__ */ BigInt(2 ** 32 - 1);
var _32n = /* @__PURE__ */ BigInt(32);
function fromBig(n, le = false) {
  if (le)
    return { h: Number(n & U32_MASK64), l: Number(n >> _32n & U32_MASK64) };
  return { h: Number(n >> _32n & U32_MASK64) | 0, l: Number(n & U32_MASK64) | 0 };
}
function split(lst, le = false) {
  const len = lst.length;
  let Ah = new Uint32Array(len);
  let Al = new Uint32Array(len);
  for (let i = 0; i < len; i++) {
    const { h, l } = fromBig(lst[i], le);
    [Ah[i], Al[i]] = [h, l];
  }
  return [Ah, Al];
}
var shrSH = (h, _l, s) => h >>> s;
var shrSL = (h, l, s) => h << 32 - s | l >>> s;
var rotrSH = (h, l, s) => h >>> s | l << 32 - s;
var rotrSL = (h, l, s) => h << 32 - s | l >>> s;
var rotrBH = (h, l, s) => h << 64 - s | l >>> s - 32;
var rotrBL = (h, l, s) => h >>> s - 32 | l << 64 - s;
var rotlSH = (h, l, s) => h << s | l >>> 32 - s;
var rotlSL = (h, l, s) => l << s | h >>> 32 - s;
var rotlBH = (h, l, s) => l << s - 32 | h >>> 64 - s;
var rotlBL = (h, l, s) => h << s - 32 | l >>> 64 - s;
function add(Ah, Al, Bh, Bl) {
  const l = (Al >>> 0) + (Bl >>> 0);
  return { h: Ah + Bh + (l / 2 ** 32 | 0) | 0, l: l | 0 };
}
var add3L = (Al, Bl, Cl) => (Al >>> 0) + (Bl >>> 0) + (Cl >>> 0);
var add3H = (low, Ah, Bh, Ch) => Ah + Bh + Ch + (low / 2 ** 32 | 0) | 0;
var add4L = (Al, Bl, Cl, Dl) => (Al >>> 0) + (Bl >>> 0) + (Cl >>> 0) + (Dl >>> 0);
var add4H = (low, Ah, Bh, Ch, Dh) => Ah + Bh + Ch + Dh + (low / 2 ** 32 | 0) | 0;
var add5L = (Al, Bl, Cl, Dl, El) => (Al >>> 0) + (Bl >>> 0) + (Cl >>> 0) + (Dl >>> 0) + (El >>> 0);
var add5H = (low, Ah, Bh, Ch, Dh, Eh) => Ah + Bh + Ch + Dh + Eh + (low / 2 ** 32 | 0) | 0;

// ../node_modules/@noble/hashes/esm/sha2.js
var SHA256_K = /* @__PURE__ */ Uint32Array.from([
  1116352408,
  1899447441,
  3049323471,
  3921009573,
  961987163,
  1508970993,
  2453635748,
  2870763221,
  3624381080,
  310598401,
  607225278,
  1426881987,
  1925078388,
  2162078206,
  2614888103,
  3248222580,
  3835390401,
  4022224774,
  264347078,
  604807628,
  770255983,
  1249150122,
  1555081692,
  1996064986,
  2554220882,
  2821834349,
  2952996808,
  3210313671,
  3336571891,
  3584528711,
  113926993,
  338241895,
  666307205,
  773529912,
  1294757372,
  1396182291,
  1695183700,
  1986661051,
  2177026350,
  2456956037,
  2730485921,
  2820302411,
  3259730800,
  3345764771,
  3516065817,
  3600352804,
  4094571909,
  275423344,
  430227734,
  506948616,
  659060556,
  883997877,
  958139571,
  1322822218,
  1537002063,
  1747873779,
  1955562222,
  2024104815,
  2227730452,
  2361852424,
  2428436474,
  2756734187,
  3204031479,
  3329325298
]);
var SHA256_W = /* @__PURE__ */ new Uint32Array(64);
var SHA256 = class extends HashMD {
  constructor(outputLen = 32) {
    super(64, outputLen, 8, false);
    this.A = SHA256_IV[0] | 0;
    this.B = SHA256_IV[1] | 0;
    this.C = SHA256_IV[2] | 0;
    this.D = SHA256_IV[3] | 0;
    this.E = SHA256_IV[4] | 0;
    this.F = SHA256_IV[5] | 0;
    this.G = SHA256_IV[6] | 0;
    this.H = SHA256_IV[7] | 0;
  }
  get() {
    const { A, B, C, D, E, F, G, H } = this;
    return [A, B, C, D, E, F, G, H];
  }
  // prettier-ignore
  set(A, B, C, D, E, F, G, H) {
    this.A = A | 0;
    this.B = B | 0;
    this.C = C | 0;
    this.D = D | 0;
    this.E = E | 0;
    this.F = F | 0;
    this.G = G | 0;
    this.H = H | 0;
  }
  process(view2, offset) {
    for (let i = 0; i < 16; i++, offset += 4)
      SHA256_W[i] = view2.getUint32(offset, false);
    for (let i = 16; i < 64; i++) {
      const W15 = SHA256_W[i - 15];
      const W2 = SHA256_W[i - 2];
      const s0 = rotr(W15, 7) ^ rotr(W15, 18) ^ W15 >>> 3;
      const s1 = rotr(W2, 17) ^ rotr(W2, 19) ^ W2 >>> 10;
      SHA256_W[i] = s1 + SHA256_W[i - 7] + s0 + SHA256_W[i - 16] | 0;
    }
    let { A, B, C, D, E, F, G, H } = this;
    for (let i = 0; i < 64; i++) {
      const sigma1 = rotr(E, 6) ^ rotr(E, 11) ^ rotr(E, 25);
      const T1 = H + sigma1 + Chi(E, F, G) + SHA256_K[i] + SHA256_W[i] | 0;
      const sigma0 = rotr(A, 2) ^ rotr(A, 13) ^ rotr(A, 22);
      const T2 = sigma0 + Maj(A, B, C) | 0;
      H = G;
      G = F;
      F = E;
      E = D + T1 | 0;
      D = C;
      C = B;
      B = A;
      A = T1 + T2 | 0;
    }
    A = A + this.A | 0;
    B = B + this.B | 0;
    C = C + this.C | 0;
    D = D + this.D | 0;
    E = E + this.E | 0;
    F = F + this.F | 0;
    G = G + this.G | 0;
    H = H + this.H | 0;
    this.set(A, B, C, D, E, F, G, H);
  }
  roundClean() {
    clean(SHA256_W);
  }
  destroy() {
    this.set(0, 0, 0, 0, 0, 0, 0, 0);
    clean(this.buffer);
  }
};
var K512 = /* @__PURE__ */ (() => split([
  "0x428a2f98d728ae22",
  "0x7137449123ef65cd",
  "0xb5c0fbcfec4d3b2f",
  "0xe9b5dba58189dbbc",
  "0x3956c25bf348b538",
  "0x59f111f1b605d019",
  "0x923f82a4af194f9b",
  "0xab1c5ed5da6d8118",
  "0xd807aa98a3030242",
  "0x12835b0145706fbe",
  "0x243185be4ee4b28c",
  "0x550c7dc3d5ffb4e2",
  "0x72be5d74f27b896f",
  "0x80deb1fe3b1696b1",
  "0x9bdc06a725c71235",
  "0xc19bf174cf692694",
  "0xe49b69c19ef14ad2",
  "0xefbe4786384f25e3",
  "0x0fc19dc68b8cd5b5",
  "0x240ca1cc77ac9c65",
  "0x2de92c6f592b0275",
  "0x4a7484aa6ea6e483",
  "0x5cb0a9dcbd41fbd4",
  "0x76f988da831153b5",
  "0x983e5152ee66dfab",
  "0xa831c66d2db43210",
  "0xb00327c898fb213f",
  "0xbf597fc7beef0ee4",
  "0xc6e00bf33da88fc2",
  "0xd5a79147930aa725",
  "0x06ca6351e003826f",
  "0x142929670a0e6e70",
  "0x27b70a8546d22ffc",
  "0x2e1b21385c26c926",
  "0x4d2c6dfc5ac42aed",
  "0x53380d139d95b3df",
  "0x650a73548baf63de",
  "0x766a0abb3c77b2a8",
  "0x81c2c92e47edaee6",
  "0x92722c851482353b",
  "0xa2bfe8a14cf10364",
  "0xa81a664bbc423001",
  "0xc24b8b70d0f89791",
  "0xc76c51a30654be30",
  "0xd192e819d6ef5218",
  "0xd69906245565a910",
  "0xf40e35855771202a",
  "0x106aa07032bbd1b8",
  "0x19a4c116b8d2d0c8",
  "0x1e376c085141ab53",
  "0x2748774cdf8eeb99",
  "0x34b0bcb5e19b48a8",
  "0x391c0cb3c5c95a63",
  "0x4ed8aa4ae3418acb",
  "0x5b9cca4f7763e373",
  "0x682e6ff3d6b2b8a3",
  "0x748f82ee5defb2fc",
  "0x78a5636f43172f60",
  "0x84c87814a1f0ab72",
  "0x8cc702081a6439ec",
  "0x90befffa23631e28",
  "0xa4506cebde82bde9",
  "0xbef9a3f7b2c67915",
  "0xc67178f2e372532b",
  "0xca273eceea26619c",
  "0xd186b8c721c0c207",
  "0xeada7dd6cde0eb1e",
  "0xf57d4f7fee6ed178",
  "0x06f067aa72176fba",
  "0x0a637dc5a2c898a6",
  "0x113f9804bef90dae",
  "0x1b710b35131c471b",
  "0x28db77f523047d84",
  "0x32caab7b40c72493",
  "0x3c9ebe0a15c9bebc",
  "0x431d67c49c100d4c",
  "0x4cc5d4becb3e42b6",
  "0x597f299cfc657e2a",
  "0x5fcb6fab3ad6faec",
  "0x6c44198c4a475817"
].map((n) => BigInt(n))))();
var SHA512_Kh = /* @__PURE__ */ (() => K512[0])();
var SHA512_Kl = /* @__PURE__ */ (() => K512[1])();
var SHA512_W_H = /* @__PURE__ */ new Uint32Array(80);
var SHA512_W_L = /* @__PURE__ */ new Uint32Array(80);
var SHA512 = class extends HashMD {
  constructor(outputLen = 64) {
    super(128, outputLen, 16, false);
    this.Ah = SHA512_IV[0] | 0;
    this.Al = SHA512_IV[1] | 0;
    this.Bh = SHA512_IV[2] | 0;
    this.Bl = SHA512_IV[3] | 0;
    this.Ch = SHA512_IV[4] | 0;
    this.Cl = SHA512_IV[5] | 0;
    this.Dh = SHA512_IV[6] | 0;
    this.Dl = SHA512_IV[7] | 0;
    this.Eh = SHA512_IV[8] | 0;
    this.El = SHA512_IV[9] | 0;
    this.Fh = SHA512_IV[10] | 0;
    this.Fl = SHA512_IV[11] | 0;
    this.Gh = SHA512_IV[12] | 0;
    this.Gl = SHA512_IV[13] | 0;
    this.Hh = SHA512_IV[14] | 0;
    this.Hl = SHA512_IV[15] | 0;
  }
  // prettier-ignore
  get() {
    const { Ah, Al, Bh, Bl, Ch, Cl, Dh, Dl, Eh, El, Fh, Fl, Gh, Gl, Hh, Hl } = this;
    return [Ah, Al, Bh, Bl, Ch, Cl, Dh, Dl, Eh, El, Fh, Fl, Gh, Gl, Hh, Hl];
  }
  // prettier-ignore
  set(Ah, Al, Bh, Bl, Ch, Cl, Dh, Dl, Eh, El, Fh, Fl, Gh, Gl, Hh, Hl) {
    this.Ah = Ah | 0;
    this.Al = Al | 0;
    this.Bh = Bh | 0;
    this.Bl = Bl | 0;
    this.Ch = Ch | 0;
    this.Cl = Cl | 0;
    this.Dh = Dh | 0;
    this.Dl = Dl | 0;
    this.Eh = Eh | 0;
    this.El = El | 0;
    this.Fh = Fh | 0;
    this.Fl = Fl | 0;
    this.Gh = Gh | 0;
    this.Gl = Gl | 0;
    this.Hh = Hh | 0;
    this.Hl = Hl | 0;
  }
  process(view2, offset) {
    for (let i = 0; i < 16; i++, offset += 4) {
      SHA512_W_H[i] = view2.getUint32(offset);
      SHA512_W_L[i] = view2.getUint32(offset += 4);
    }
    for (let i = 16; i < 80; i++) {
      const W15h = SHA512_W_H[i - 15] | 0;
      const W15l = SHA512_W_L[i - 15] | 0;
      const s0h = rotrSH(W15h, W15l, 1) ^ rotrSH(W15h, W15l, 8) ^ shrSH(W15h, W15l, 7);
      const s0l = rotrSL(W15h, W15l, 1) ^ rotrSL(W15h, W15l, 8) ^ shrSL(W15h, W15l, 7);
      const W2h = SHA512_W_H[i - 2] | 0;
      const W2l = SHA512_W_L[i - 2] | 0;
      const s1h = rotrSH(W2h, W2l, 19) ^ rotrBH(W2h, W2l, 61) ^ shrSH(W2h, W2l, 6);
      const s1l = rotrSL(W2h, W2l, 19) ^ rotrBL(W2h, W2l, 61) ^ shrSL(W2h, W2l, 6);
      const SUMl = add4L(s0l, s1l, SHA512_W_L[i - 7], SHA512_W_L[i - 16]);
      const SUMh = add4H(SUMl, s0h, s1h, SHA512_W_H[i - 7], SHA512_W_H[i - 16]);
      SHA512_W_H[i] = SUMh | 0;
      SHA512_W_L[i] = SUMl | 0;
    }
    let { Ah, Al, Bh, Bl, Ch, Cl, Dh, Dl, Eh, El, Fh, Fl, Gh, Gl, Hh, Hl } = this;
    for (let i = 0; i < 80; i++) {
      const sigma1h = rotrSH(Eh, El, 14) ^ rotrSH(Eh, El, 18) ^ rotrBH(Eh, El, 41);
      const sigma1l = rotrSL(Eh, El, 14) ^ rotrSL(Eh, El, 18) ^ rotrBL(Eh, El, 41);
      const CHIh = Eh & Fh ^ ~Eh & Gh;
      const CHIl = El & Fl ^ ~El & Gl;
      const T1ll = add5L(Hl, sigma1l, CHIl, SHA512_Kl[i], SHA512_W_L[i]);
      const T1h = add5H(T1ll, Hh, sigma1h, CHIh, SHA512_Kh[i], SHA512_W_H[i]);
      const T1l = T1ll | 0;
      const sigma0h = rotrSH(Ah, Al, 28) ^ rotrBH(Ah, Al, 34) ^ rotrBH(Ah, Al, 39);
      const sigma0l = rotrSL(Ah, Al, 28) ^ rotrBL(Ah, Al, 34) ^ rotrBL(Ah, Al, 39);
      const MAJh = Ah & Bh ^ Ah & Ch ^ Bh & Ch;
      const MAJl = Al & Bl ^ Al & Cl ^ Bl & Cl;
      Hh = Gh | 0;
      Hl = Gl | 0;
      Gh = Fh | 0;
      Gl = Fl | 0;
      Fh = Eh | 0;
      Fl = El | 0;
      ({ h: Eh, l: El } = add(Dh | 0, Dl | 0, T1h | 0, T1l | 0));
      Dh = Ch | 0;
      Dl = Cl | 0;
      Ch = Bh | 0;
      Cl = Bl | 0;
      Bh = Ah | 0;
      Bl = Al | 0;
      const All = add3L(T1l, sigma0l, MAJl);
      Ah = add3H(All, T1h, sigma0h, MAJh);
      Al = All | 0;
    }
    ({ h: Ah, l: Al } = add(this.Ah | 0, this.Al | 0, Ah | 0, Al | 0));
    ({ h: Bh, l: Bl } = add(this.Bh | 0, this.Bl | 0, Bh | 0, Bl | 0));
    ({ h: Ch, l: Cl } = add(this.Ch | 0, this.Cl | 0, Ch | 0, Cl | 0));
    ({ h: Dh, l: Dl } = add(this.Dh | 0, this.Dl | 0, Dh | 0, Dl | 0));
    ({ h: Eh, l: El } = add(this.Eh | 0, this.El | 0, Eh | 0, El | 0));
    ({ h: Fh, l: Fl } = add(this.Fh | 0, this.Fl | 0, Fh | 0, Fl | 0));
    ({ h: Gh, l: Gl } = add(this.Gh | 0, this.Gl | 0, Gh | 0, Gl | 0));
    ({ h: Hh, l: Hl } = add(this.Hh | 0, this.Hl | 0, Hh | 0, Hl | 0));
    this.set(Ah, Al, Bh, Bl, Ch, Cl, Dh, Dl, Eh, El, Fh, Fl, Gh, Gl, Hh, Hl);
  }
  roundClean() {
    clean(SHA512_W_H, SHA512_W_L);
  }
  destroy() {
    clean(this.buffer);
    this.set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  }
};
var sha256 = /* @__PURE__ */ createHasher(() => new SHA256());
var sha512 = /* @__PURE__ */ createHasher(() => new SHA512());

// ../node_modules/@noble/curves/esm/utils.js
var _0n = /* @__PURE__ */ BigInt(0);
var _1n = /* @__PURE__ */ BigInt(1);
function _abool2(value, title = "") {
  if (typeof value !== "boolean") {
    const prefix = title && `"${title}"`;
    throw new Error(prefix + "expected boolean, got type=" + typeof value);
  }
  return value;
}
function _abytes2(value, length, title = "") {
  const bytes = isBytes(value);
  const len = value?.length;
  const needsLen = length !== void 0;
  if (!bytes || needsLen && len !== length) {
    const prefix = title && `"${title}" `;
    const ofLen = needsLen ? ` of length ${length}` : "";
    const got = bytes ? `length=${len}` : `type=${typeof value}`;
    throw new Error(prefix + "expected Uint8Array" + ofLen + ", got " + got);
  }
  return value;
}
function hexToNumber(hex) {
  if (typeof hex !== "string")
    throw new Error("hex string expected, got " + typeof hex);
  return hex === "" ? _0n : BigInt("0x" + hex);
}
function bytesToNumberBE(bytes) {
  return hexToNumber(bytesToHex(bytes));
}
function bytesToNumberLE(bytes) {
  abytes(bytes);
  return hexToNumber(bytesToHex(Uint8Array.from(bytes).reverse()));
}
function numberToBytesBE(n, len) {
  return hexToBytes(n.toString(16).padStart(len * 2, "0"));
}
function numberToBytesLE(n, len) {
  return numberToBytesBE(n, len).reverse();
}
function ensureBytes(title, hex, expectedLength) {
  let res;
  if (typeof hex === "string") {
    try {
      res = hexToBytes(hex);
    } catch (e) {
      throw new Error(title + " must be hex string or Uint8Array, cause: " + e);
    }
  } else if (isBytes(hex)) {
    res = Uint8Array.from(hex);
  } else {
    throw new Error(title + " must be hex string or Uint8Array");
  }
  const len = res.length;
  if (typeof expectedLength === "number" && len !== expectedLength)
    throw new Error(title + " of length " + expectedLength + " expected, got " + len);
  return res;
}
function copyBytes(bytes) {
  return Uint8Array.from(bytes);
}
var isPosBig = (n) => typeof n === "bigint" && _0n <= n;
function inRange(n, min, max) {
  return isPosBig(n) && isPosBig(min) && isPosBig(max) && min <= n && n < max;
}
function aInRange(title, n, min, max) {
  if (!inRange(n, min, max))
    throw new Error("expected valid " + title + ": " + min + " <= n < " + max + ", got " + n);
}
function bitLen(n) {
  let len;
  for (len = 0; n > _0n; n >>= _1n, len += 1)
    ;
  return len;
}
var bitMask = (n) => (_1n << BigInt(n)) - _1n;
function _validateObject(object, fields, optFields = {}) {
  if (!object || typeof object !== "object")
    throw new Error("expected valid options object");
  function checkField(fieldName, expectedType, isOpt) {
    const val = object[fieldName];
    if (isOpt && val === void 0)
      return;
    const current = typeof val;
    if (current !== expectedType || val === null)
      throw new Error(`param "${fieldName}" is invalid: expected ${expectedType}, got ${current}`);
  }
  Object.entries(fields).forEach(([k, v]) => checkField(k, v, false));
  Object.entries(optFields).forEach(([k, v]) => checkField(k, v, true));
}
function memoized(fn) {
  const map = /* @__PURE__ */ new WeakMap();
  return (arg, ...args) => {
    const val = map.get(arg);
    if (val !== void 0)
      return val;
    const computed = fn(arg, ...args);
    map.set(arg, computed);
    return computed;
  };
}

// ../node_modules/@noble/curves/esm/abstract/modular.js
var _0n2 = BigInt(0);
var _1n2 = BigInt(1);
var _2n = /* @__PURE__ */ BigInt(2);
var _3n = /* @__PURE__ */ BigInt(3);
var _4n = /* @__PURE__ */ BigInt(4);
var _5n = /* @__PURE__ */ BigInt(5);
var _7n = /* @__PURE__ */ BigInt(7);
var _8n = /* @__PURE__ */ BigInt(8);
var _9n = /* @__PURE__ */ BigInt(9);
var _16n = /* @__PURE__ */ BigInt(16);
function mod(a, b) {
  const result = a % b;
  return result >= _0n2 ? result : b + result;
}
function pow2(x, power, modulo) {
  let res = x;
  while (power-- > _0n2) {
    res *= res;
    res %= modulo;
  }
  return res;
}
function invert(number, modulo) {
  if (number === _0n2)
    throw new Error("invert: expected non-zero number");
  if (modulo <= _0n2)
    throw new Error("invert: expected positive modulus, got " + modulo);
  let a = mod(number, modulo);
  let b = modulo;
  let x = _0n2, u = _1n2;
  while (a !== _0n2) {
    const q = b / a;
    const r = b % a;
    const m = x - u * q;
    b = a, a = r, x = u, u = m;
  }
  const gcd = b;
  if (gcd !== _1n2)
    throw new Error("invert: does not exist");
  return mod(x, modulo);
}
function assertIsSquare(Fp2, root, n) {
  if (!Fp2.eql(Fp2.sqr(root), n))
    throw new Error("Cannot find square root");
}
function sqrt3mod4(Fp2, n) {
  const p1div4 = (Fp2.ORDER + _1n2) / _4n;
  const root = Fp2.pow(n, p1div4);
  assertIsSquare(Fp2, root, n);
  return root;
}
function sqrt5mod8(Fp2, n) {
  const p5div8 = (Fp2.ORDER - _5n) / _8n;
  const n2 = Fp2.mul(n, _2n);
  const v = Fp2.pow(n2, p5div8);
  const nv = Fp2.mul(n, v);
  const i = Fp2.mul(Fp2.mul(nv, _2n), v);
  const root = Fp2.mul(nv, Fp2.sub(i, Fp2.ONE));
  assertIsSquare(Fp2, root, n);
  return root;
}
function sqrt9mod16(P) {
  const Fp_ = Field(P);
  const tn = tonelliShanks(P);
  const c1 = tn(Fp_, Fp_.neg(Fp_.ONE));
  const c2 = tn(Fp_, c1);
  const c3 = tn(Fp_, Fp_.neg(c1));
  const c4 = (P + _7n) / _16n;
  return (Fp2, n) => {
    let tv1 = Fp2.pow(n, c4);
    let tv2 = Fp2.mul(tv1, c1);
    const tv3 = Fp2.mul(tv1, c2);
    const tv4 = Fp2.mul(tv1, c3);
    const e1 = Fp2.eql(Fp2.sqr(tv2), n);
    const e2 = Fp2.eql(Fp2.sqr(tv3), n);
    tv1 = Fp2.cmov(tv1, tv2, e1);
    tv2 = Fp2.cmov(tv4, tv3, e2);
    const e3 = Fp2.eql(Fp2.sqr(tv2), n);
    const root = Fp2.cmov(tv1, tv2, e3);
    assertIsSquare(Fp2, root, n);
    return root;
  };
}
function tonelliShanks(P) {
  if (P < _3n)
    throw new Error("sqrt is not defined for small field");
  let Q = P - _1n2;
  let S = 0;
  while (Q % _2n === _0n2) {
    Q /= _2n;
    S++;
  }
  let Z = _2n;
  const _Fp = Field(P);
  while (FpLegendre(_Fp, Z) === 1) {
    if (Z++ > 1e3)
      throw new Error("Cannot find square root: probably non-prime P");
  }
  if (S === 1)
    return sqrt3mod4;
  let cc = _Fp.pow(Z, Q);
  const Q1div2 = (Q + _1n2) / _2n;
  return function tonelliSlow(Fp2, n) {
    if (Fp2.is0(n))
      return n;
    if (FpLegendre(Fp2, n) !== 1)
      throw new Error("Cannot find square root");
    let M = S;
    let c = Fp2.mul(Fp2.ONE, cc);
    let t = Fp2.pow(n, Q);
    let R = Fp2.pow(n, Q1div2);
    while (!Fp2.eql(t, Fp2.ONE)) {
      if (Fp2.is0(t))
        return Fp2.ZERO;
      let i = 1;
      let t_tmp = Fp2.sqr(t);
      while (!Fp2.eql(t_tmp, Fp2.ONE)) {
        i++;
        t_tmp = Fp2.sqr(t_tmp);
        if (i === M)
          throw new Error("Cannot find square root");
      }
      const exponent = _1n2 << BigInt(M - i - 1);
      const b = Fp2.pow(c, exponent);
      M = i;
      c = Fp2.sqr(b);
      t = Fp2.mul(t, c);
      R = Fp2.mul(R, b);
    }
    return R;
  };
}
function FpSqrt(P) {
  if (P % _4n === _3n)
    return sqrt3mod4;
  if (P % _8n === _5n)
    return sqrt5mod8;
  if (P % _16n === _9n)
    return sqrt9mod16(P);
  return tonelliShanks(P);
}
var isNegativeLE = (num, modulo) => (mod(num, modulo) & _1n2) === _1n2;
var FIELD_FIELDS = [
  "create",
  "isValid",
  "is0",
  "neg",
  "inv",
  "sqrt",
  "sqr",
  "eql",
  "add",
  "sub",
  "mul",
  "pow",
  "div",
  "addN",
  "subN",
  "mulN",
  "sqrN"
];
function validateField(field) {
  const initial = {
    ORDER: "bigint",
    MASK: "bigint",
    BYTES: "number",
    BITS: "number"
  };
  const opts = FIELD_FIELDS.reduce((map, val) => {
    map[val] = "function";
    return map;
  }, initial);
  _validateObject(field, opts);
  return field;
}
function FpPow(Fp2, num, power) {
  if (power < _0n2)
    throw new Error("invalid exponent, negatives unsupported");
  if (power === _0n2)
    return Fp2.ONE;
  if (power === _1n2)
    return num;
  let p = Fp2.ONE;
  let d = num;
  while (power > _0n2) {
    if (power & _1n2)
      p = Fp2.mul(p, d);
    d = Fp2.sqr(d);
    power >>= _1n2;
  }
  return p;
}
function FpInvertBatch(Fp2, nums, passZero = false) {
  const inverted = new Array(nums.length).fill(passZero ? Fp2.ZERO : void 0);
  const multipliedAcc = nums.reduce((acc, num, i) => {
    if (Fp2.is0(num))
      return acc;
    inverted[i] = acc;
    return Fp2.mul(acc, num);
  }, Fp2.ONE);
  const invertedAcc = Fp2.inv(multipliedAcc);
  nums.reduceRight((acc, num, i) => {
    if (Fp2.is0(num))
      return acc;
    inverted[i] = Fp2.mul(acc, inverted[i]);
    return Fp2.mul(acc, num);
  }, invertedAcc);
  return inverted;
}
function FpLegendre(Fp2, n) {
  const p1mod2 = (Fp2.ORDER - _1n2) / _2n;
  const powered = Fp2.pow(n, p1mod2);
  const yes = Fp2.eql(powered, Fp2.ONE);
  const zero = Fp2.eql(powered, Fp2.ZERO);
  const no = Fp2.eql(powered, Fp2.neg(Fp2.ONE));
  if (!yes && !zero && !no)
    throw new Error("invalid Legendre symbol result");
  return yes ? 1 : zero ? 0 : -1;
}
function nLength(n, nBitLength) {
  if (nBitLength !== void 0)
    anumber(nBitLength);
  const _nBitLength = nBitLength !== void 0 ? nBitLength : n.toString(2).length;
  const nByteLength = Math.ceil(_nBitLength / 8);
  return { nBitLength: _nBitLength, nByteLength };
}
function Field(ORDER, bitLenOrOpts, isLE2 = false, opts = {}) {
  if (ORDER <= _0n2)
    throw new Error("invalid field: expected ORDER > 0, got " + ORDER);
  let _nbitLength = void 0;
  let _sqrt = void 0;
  let modFromBytes = false;
  let allowedLengths = void 0;
  if (typeof bitLenOrOpts === "object" && bitLenOrOpts != null) {
    if (opts.sqrt || isLE2)
      throw new Error("cannot specify opts in two arguments");
    const _opts = bitLenOrOpts;
    if (_opts.BITS)
      _nbitLength = _opts.BITS;
    if (_opts.sqrt)
      _sqrt = _opts.sqrt;
    if (typeof _opts.isLE === "boolean")
      isLE2 = _opts.isLE;
    if (typeof _opts.modFromBytes === "boolean")
      modFromBytes = _opts.modFromBytes;
    allowedLengths = _opts.allowedLengths;
  } else {
    if (typeof bitLenOrOpts === "number")
      _nbitLength = bitLenOrOpts;
    if (opts.sqrt)
      _sqrt = opts.sqrt;
  }
  const { nBitLength: BITS, nByteLength: BYTES2 } = nLength(ORDER, _nbitLength);
  if (BYTES2 > 2048)
    throw new Error("invalid field: expected ORDER of <= 2048 bytes");
  let sqrtP;
  const f = Object.freeze({
    ORDER,
    isLE: isLE2,
    BITS,
    BYTES: BYTES2,
    MASK: bitMask(BITS),
    ZERO: _0n2,
    ONE: _1n2,
    allowedLengths,
    create: (num) => mod(num, ORDER),
    isValid: (num) => {
      if (typeof num !== "bigint")
        throw new Error("invalid field element: expected bigint, got " + typeof num);
      return _0n2 <= num && num < ORDER;
    },
    is0: (num) => num === _0n2,
    // is valid and invertible
    isValidNot0: (num) => !f.is0(num) && f.isValid(num),
    isOdd: (num) => (num & _1n2) === _1n2,
    neg: (num) => mod(-num, ORDER),
    eql: (lhs, rhs) => lhs === rhs,
    sqr: (num) => mod(num * num, ORDER),
    add: (lhs, rhs) => mod(lhs + rhs, ORDER),
    sub: (lhs, rhs) => mod(lhs - rhs, ORDER),
    mul: (lhs, rhs) => mod(lhs * rhs, ORDER),
    pow: (num, power) => FpPow(f, num, power),
    div: (lhs, rhs) => mod(lhs * invert(rhs, ORDER), ORDER),
    // Same as above, but doesn't normalize
    sqrN: (num) => num * num,
    addN: (lhs, rhs) => lhs + rhs,
    subN: (lhs, rhs) => lhs - rhs,
    mulN: (lhs, rhs) => lhs * rhs,
    inv: (num) => invert(num, ORDER),
    sqrt: _sqrt || ((n) => {
      if (!sqrtP)
        sqrtP = FpSqrt(ORDER);
      return sqrtP(f, n);
    }),
    toBytes: (num) => isLE2 ? numberToBytesLE(num, BYTES2) : numberToBytesBE(num, BYTES2),
    fromBytes: (bytes, skipValidation = true) => {
      if (allowedLengths) {
        if (!allowedLengths.includes(bytes.length) || bytes.length > BYTES2) {
          throw new Error("Field.fromBytes: expected " + allowedLengths + " bytes, got " + bytes.length);
        }
        const padded = new Uint8Array(BYTES2);
        padded.set(bytes, isLE2 ? 0 : padded.length - bytes.length);
        bytes = padded;
      }
      if (bytes.length !== BYTES2)
        throw new Error("Field.fromBytes: expected " + BYTES2 + " bytes, got " + bytes.length);
      let scalar = isLE2 ? bytesToNumberLE(bytes) : bytesToNumberBE(bytes);
      if (modFromBytes)
        scalar = mod(scalar, ORDER);
      if (!skipValidation) {
        if (!f.isValid(scalar))
          throw new Error("invalid field element: outside of range 0..ORDER");
      }
      return scalar;
    },
    // TODO: we don't need it here, move out to separate fn
    invertBatch: (lst) => FpInvertBatch(f, lst),
    // We can't move this out because Fp6, Fp12 implement it
    // and it's unclear what to return in there.
    cmov: (a, b, c) => c ? b : a
  });
  return Object.freeze(f);
}

// ../node_modules/@noble/curves/esm/abstract/curve.js
var _0n3 = BigInt(0);
var _1n3 = BigInt(1);
function negateCt(condition, item) {
  const neg = item.negate();
  return condition ? neg : item;
}
function normalizeZ(c, points) {
  const invertedZs = FpInvertBatch(c.Fp, points.map((p) => p.Z));
  return points.map((p, i) => c.fromAffine(p.toAffine(invertedZs[i])));
}
function validateW(W, bits) {
  if (!Number.isSafeInteger(W) || W <= 0 || W > bits)
    throw new Error("invalid window size, expected [1.." + bits + "], got W=" + W);
}
function calcWOpts(W, scalarBits) {
  validateW(W, scalarBits);
  const windows = Math.ceil(scalarBits / W) + 1;
  const windowSize = 2 ** (W - 1);
  const maxNumber = 2 ** W;
  const mask = bitMask(W);
  const shiftBy = BigInt(W);
  return { windows, windowSize, mask, maxNumber, shiftBy };
}
function calcOffsets(n, window, wOpts) {
  const { windowSize, mask, maxNumber, shiftBy } = wOpts;
  let wbits = Number(n & mask);
  let nextN = n >> shiftBy;
  if (wbits > windowSize) {
    wbits -= maxNumber;
    nextN += _1n3;
  }
  const offsetStart = window * windowSize;
  const offset = offsetStart + Math.abs(wbits) - 1;
  const isZero = wbits === 0;
  const isNeg = wbits < 0;
  const isNegF = window % 2 !== 0;
  const offsetF = offsetStart;
  return { nextN, offset, isZero, isNeg, isNegF, offsetF };
}
function validateMSMPoints(points, c) {
  if (!Array.isArray(points))
    throw new Error("array expected");
  points.forEach((p, i) => {
    if (!(p instanceof c))
      throw new Error("invalid point at index " + i);
  });
}
function validateMSMScalars(scalars, field) {
  if (!Array.isArray(scalars))
    throw new Error("array of scalars expected");
  scalars.forEach((s, i) => {
    if (!field.isValid(s))
      throw new Error("invalid scalar at index " + i);
  });
}
var pointPrecomputes = /* @__PURE__ */ new WeakMap();
var pointWindowSizes = /* @__PURE__ */ new WeakMap();
function getW(P) {
  return pointWindowSizes.get(P) || 1;
}
function assert0(n) {
  if (n !== _0n3)
    throw new Error("invalid wNAF");
}
var wNAF = class {
  // Parametrized with a given Point class (not individual point)
  constructor(Point, bits) {
    this.BASE = Point.BASE;
    this.ZERO = Point.ZERO;
    this.Fn = Point.Fn;
    this.bits = bits;
  }
  // non-const time multiplication ladder
  _unsafeLadder(elm, n, p = this.ZERO) {
    let d = elm;
    while (n > _0n3) {
      if (n & _1n3)
        p = p.add(d);
      d = d.double();
      n >>= _1n3;
    }
    return p;
  }
  /**
   * Creates a wNAF precomputation window. Used for caching.
   * Default window size is set by `utils.precompute()` and is equal to 8.
   * Number of precomputed points depends on the curve size:
   * 2^(𝑊−1) * (Math.ceil(𝑛 / 𝑊) + 1), where:
   * - 𝑊 is the window size
   * - 𝑛 is the bitlength of the curve order.
   * For a 256-bit curve and window size 8, the number of precomputed points is 128 * 33 = 4224.
   * @param point Point instance
   * @param W window size
   * @returns precomputed point tables flattened to a single array
   */
  precomputeWindow(point, W) {
    const { windows, windowSize } = calcWOpts(W, this.bits);
    const points = [];
    let p = point;
    let base = p;
    for (let window = 0; window < windows; window++) {
      base = p;
      points.push(base);
      for (let i = 1; i < windowSize; i++) {
        base = base.add(p);
        points.push(base);
      }
      p = base.double();
    }
    return points;
  }
  /**
   * Implements ec multiplication using precomputed tables and w-ary non-adjacent form.
   * More compact implementation:
   * https://github.com/paulmillr/noble-secp256k1/blob/47cb1669b6e506ad66b35fe7d76132ae97465da2/index.ts#L502-L541
   * @returns real and fake (for const-time) points
   */
  wNAF(W, precomputes, n) {
    if (!this.Fn.isValid(n))
      throw new Error("invalid scalar");
    let p = this.ZERO;
    let f = this.BASE;
    const wo = calcWOpts(W, this.bits);
    for (let window = 0; window < wo.windows; window++) {
      const { nextN, offset, isZero, isNeg, isNegF, offsetF } = calcOffsets(n, window, wo);
      n = nextN;
      if (isZero) {
        f = f.add(negateCt(isNegF, precomputes[offsetF]));
      } else {
        p = p.add(negateCt(isNeg, precomputes[offset]));
      }
    }
    assert0(n);
    return { p, f };
  }
  /**
   * Implements ec unsafe (non const-time) multiplication using precomputed tables and w-ary non-adjacent form.
   * @param acc accumulator point to add result of multiplication
   * @returns point
   */
  wNAFUnsafe(W, precomputes, n, acc = this.ZERO) {
    const wo = calcWOpts(W, this.bits);
    for (let window = 0; window < wo.windows; window++) {
      if (n === _0n3)
        break;
      const { nextN, offset, isZero, isNeg } = calcOffsets(n, window, wo);
      n = nextN;
      if (isZero) {
        continue;
      } else {
        const item = precomputes[offset];
        acc = acc.add(isNeg ? item.negate() : item);
      }
    }
    assert0(n);
    return acc;
  }
  getPrecomputes(W, point, transform) {
    let comp = pointPrecomputes.get(point);
    if (!comp) {
      comp = this.precomputeWindow(point, W);
      if (W !== 1) {
        if (typeof transform === "function")
          comp = transform(comp);
        pointPrecomputes.set(point, comp);
      }
    }
    return comp;
  }
  cached(point, scalar, transform) {
    const W = getW(point);
    return this.wNAF(W, this.getPrecomputes(W, point, transform), scalar);
  }
  unsafe(point, scalar, transform, prev) {
    const W = getW(point);
    if (W === 1)
      return this._unsafeLadder(point, scalar, prev);
    return this.wNAFUnsafe(W, this.getPrecomputes(W, point, transform), scalar, prev);
  }
  // We calculate precomputes for elliptic curve point multiplication
  // using windowed method. This specifies window size and
  // stores precomputed values. Usually only base point would be precomputed.
  createCache(P, W) {
    validateW(W, this.bits);
    pointWindowSizes.set(P, W);
    pointPrecomputes.delete(P);
  }
  hasCache(elm) {
    return getW(elm) !== 1;
  }
};
function pippenger(c, fieldN, points, scalars) {
  validateMSMPoints(points, c);
  validateMSMScalars(scalars, fieldN);
  const plength = points.length;
  const slength = scalars.length;
  if (plength !== slength)
    throw new Error("arrays of points and scalars must have equal length");
  const zero = c.ZERO;
  const wbits = bitLen(BigInt(plength));
  let windowSize = 1;
  if (wbits > 12)
    windowSize = wbits - 3;
  else if (wbits > 4)
    windowSize = wbits - 2;
  else if (wbits > 0)
    windowSize = 2;
  const MASK = bitMask(windowSize);
  const buckets = new Array(Number(MASK) + 1).fill(zero);
  const lastBits = Math.floor((fieldN.BITS - 1) / windowSize) * windowSize;
  let sum = zero;
  for (let i = lastBits; i >= 0; i -= windowSize) {
    buckets.fill(zero);
    for (let j = 0; j < slength; j++) {
      const scalar = scalars[j];
      const wbits2 = Number(scalar >> BigInt(i) & MASK);
      buckets[wbits2] = buckets[wbits2].add(points[j]);
    }
    let resI = zero;
    for (let j = buckets.length - 1, sumI = zero; j > 0; j--) {
      sumI = sumI.add(buckets[j]);
      resI = resI.add(sumI);
    }
    sum = sum.add(resI);
    if (i !== 0)
      for (let j = 0; j < windowSize; j++)
        sum = sum.double();
  }
  return sum;
}
function createField(order, field, isLE2) {
  if (field) {
    if (field.ORDER !== order)
      throw new Error("Field.ORDER must match order: Fp == p, Fn == n");
    validateField(field);
    return field;
  } else {
    return Field(order, { isLE: isLE2 });
  }
}
function _createCurveFields(type, CURVE, curveOpts = {}, FpFnLE) {
  if (FpFnLE === void 0)
    FpFnLE = type === "edwards";
  if (!CURVE || typeof CURVE !== "object")
    throw new Error(`expected valid ${type} CURVE object`);
  for (const p of ["p", "n", "h"]) {
    const val = CURVE[p];
    if (!(typeof val === "bigint" && val > _0n3))
      throw new Error(`CURVE.${p} must be positive bigint`);
  }
  const Fp2 = createField(CURVE.p, curveOpts.Fp, FpFnLE);
  const Fn2 = createField(CURVE.n, curveOpts.Fn, FpFnLE);
  const _b = "d";
  const params = ["Gx", "Gy", "a", _b];
  for (const p of params) {
    if (!Fp2.isValid(CURVE[p]))
      throw new Error(`CURVE.${p} must be valid field element of CURVE.Fp`);
  }
  CURVE = Object.freeze(Object.assign({}, CURVE));
  return { CURVE, Fp: Fp2, Fn: Fn2 };
}

// ../node_modules/@noble/curves/esm/abstract/edwards.js
var _0n4 = BigInt(0);
var _1n4 = BigInt(1);
var _2n2 = BigInt(2);
var _8n2 = BigInt(8);
function isEdValidXY(Fp2, CURVE, x, y) {
  const x2 = Fp2.sqr(x);
  const y2 = Fp2.sqr(y);
  const left = Fp2.add(Fp2.mul(CURVE.a, x2), y2);
  const right = Fp2.add(Fp2.ONE, Fp2.mul(CURVE.d, Fp2.mul(x2, y2)));
  return Fp2.eql(left, right);
}
function edwards(params, extraOpts = {}) {
  const validated = _createCurveFields("edwards", params, extraOpts, extraOpts.FpFnLE);
  const { Fp: Fp2, Fn: Fn2 } = validated;
  let CURVE = validated.CURVE;
  const { h: cofactor } = CURVE;
  _validateObject(extraOpts, {}, { uvRatio: "function" });
  const MASK = _2n2 << BigInt(Fn2.BYTES * 8) - _1n4;
  const modP = (n) => Fp2.create(n);
  const uvRatio2 = extraOpts.uvRatio || ((u, v) => {
    try {
      return { isValid: true, value: Fp2.sqrt(Fp2.div(u, v)) };
    } catch (e) {
      return { isValid: false, value: _0n4 };
    }
  });
  if (!isEdValidXY(Fp2, CURVE, CURVE.Gx, CURVE.Gy))
    throw new Error("bad curve params: generator point");
  function acoord(title, n, banZero = false) {
    const min = banZero ? _1n4 : _0n4;
    aInRange("coordinate " + title, n, min, MASK);
    return n;
  }
  function aextpoint(other) {
    if (!(other instanceof Point))
      throw new Error("ExtendedPoint expected");
  }
  const toAffineMemo = memoized((p, iz) => {
    const { X, Y, Z } = p;
    const is0 = p.is0();
    if (iz == null)
      iz = is0 ? _8n2 : Fp2.inv(Z);
    const x = modP(X * iz);
    const y = modP(Y * iz);
    const zz = Fp2.mul(Z, iz);
    if (is0)
      return { x: _0n4, y: _1n4 };
    if (zz !== _1n4)
      throw new Error("invZ was invalid");
    return { x, y };
  });
  const assertValidMemo = memoized((p) => {
    const { a, d } = CURVE;
    if (p.is0())
      throw new Error("bad point: ZERO");
    const { X, Y, Z, T } = p;
    const X2 = modP(X * X);
    const Y2 = modP(Y * Y);
    const Z2 = modP(Z * Z);
    const Z4 = modP(Z2 * Z2);
    const aX2 = modP(X2 * a);
    const left = modP(Z2 * modP(aX2 + Y2));
    const right = modP(Z4 + modP(d * modP(X2 * Y2)));
    if (left !== right)
      throw new Error("bad point: equation left != right (1)");
    const XY = modP(X * Y);
    const ZT = modP(Z * T);
    if (XY !== ZT)
      throw new Error("bad point: equation left != right (2)");
    return true;
  });
  class Point {
    constructor(X, Y, Z, T) {
      this.X = acoord("x", X);
      this.Y = acoord("y", Y);
      this.Z = acoord("z", Z, true);
      this.T = acoord("t", T);
      Object.freeze(this);
    }
    static CURVE() {
      return CURVE;
    }
    static fromAffine(p) {
      if (p instanceof Point)
        throw new Error("extended point not allowed");
      const { x, y } = p || {};
      acoord("x", x);
      acoord("y", y);
      return new Point(x, y, _1n4, modP(x * y));
    }
    // Uses algo from RFC8032 5.1.3.
    static fromBytes(bytes, zip215 = false) {
      const len = Fp2.BYTES;
      const { a, d } = CURVE;
      bytes = copyBytes(_abytes2(bytes, len, "point"));
      _abool2(zip215, "zip215");
      const normed = copyBytes(bytes);
      const lastByte = bytes[len - 1];
      normed[len - 1] = lastByte & -129;
      const y = bytesToNumberLE(normed);
      const max = zip215 ? MASK : Fp2.ORDER;
      aInRange("point.y", y, _0n4, max);
      const y2 = modP(y * y);
      const u = modP(y2 - _1n4);
      const v = modP(d * y2 - a);
      let { isValid, value: x } = uvRatio2(u, v);
      if (!isValid)
        throw new Error("bad point: invalid y coordinate");
      const isXOdd = (x & _1n4) === _1n4;
      const isLastByteOdd = (lastByte & 128) !== 0;
      if (!zip215 && x === _0n4 && isLastByteOdd)
        throw new Error("bad point: x=0 and x_0=1");
      if (isLastByteOdd !== isXOdd)
        x = modP(-x);
      return Point.fromAffine({ x, y });
    }
    static fromHex(bytes, zip215 = false) {
      return Point.fromBytes(ensureBytes("point", bytes), zip215);
    }
    get x() {
      return this.toAffine().x;
    }
    get y() {
      return this.toAffine().y;
    }
    precompute(windowSize = 8, isLazy = true) {
      wnaf.createCache(this, windowSize);
      if (!isLazy)
        this.multiply(_2n2);
      return this;
    }
    // Useful in fromAffine() - not for fromBytes(), which always created valid points.
    assertValidity() {
      assertValidMemo(this);
    }
    // Compare one point to another.
    equals(other) {
      aextpoint(other);
      const { X: X1, Y: Y1, Z: Z1 } = this;
      const { X: X2, Y: Y2, Z: Z2 } = other;
      const X1Z2 = modP(X1 * Z2);
      const X2Z1 = modP(X2 * Z1);
      const Y1Z2 = modP(Y1 * Z2);
      const Y2Z1 = modP(Y2 * Z1);
      return X1Z2 === X2Z1 && Y1Z2 === Y2Z1;
    }
    is0() {
      return this.equals(Point.ZERO);
    }
    negate() {
      return new Point(modP(-this.X), this.Y, this.Z, modP(-this.T));
    }
    // Fast algo for doubling Extended Point.
    // https://hyperelliptic.org/EFD/g1p/auto-twisted-extended.html#doubling-dbl-2008-hwcd
    // Cost: 4M + 4S + 1*a + 6add + 1*2.
    double() {
      const { a } = CURVE;
      const { X: X1, Y: Y1, Z: Z1 } = this;
      const A = modP(X1 * X1);
      const B = modP(Y1 * Y1);
      const C = modP(_2n2 * modP(Z1 * Z1));
      const D = modP(a * A);
      const x1y1 = X1 + Y1;
      const E = modP(modP(x1y1 * x1y1) - A - B);
      const G = D + B;
      const F = G - C;
      const H = D - B;
      const X3 = modP(E * F);
      const Y3 = modP(G * H);
      const T3 = modP(E * H);
      const Z3 = modP(F * G);
      return new Point(X3, Y3, Z3, T3);
    }
    // Fast algo for adding 2 Extended Points.
    // https://hyperelliptic.org/EFD/g1p/auto-twisted-extended.html#addition-add-2008-hwcd
    // Cost: 9M + 1*a + 1*d + 7add.
    add(other) {
      aextpoint(other);
      const { a, d } = CURVE;
      const { X: X1, Y: Y1, Z: Z1, T: T1 } = this;
      const { X: X2, Y: Y2, Z: Z2, T: T2 } = other;
      const A = modP(X1 * X2);
      const B = modP(Y1 * Y2);
      const C = modP(T1 * d * T2);
      const D = modP(Z1 * Z2);
      const E = modP((X1 + Y1) * (X2 + Y2) - A - B);
      const F = D - C;
      const G = D + C;
      const H = modP(B - a * A);
      const X3 = modP(E * F);
      const Y3 = modP(G * H);
      const T3 = modP(E * H);
      const Z3 = modP(F * G);
      return new Point(X3, Y3, Z3, T3);
    }
    subtract(other) {
      return this.add(other.negate());
    }
    // Constant-time multiplication.
    multiply(scalar) {
      if (!Fn2.isValidNot0(scalar))
        throw new Error("invalid scalar: expected 1 <= sc < curve.n");
      const { p, f } = wnaf.cached(this, scalar, (p2) => normalizeZ(Point, p2));
      return normalizeZ(Point, [p, f])[0];
    }
    // Non-constant-time multiplication. Uses double-and-add algorithm.
    // It's faster, but should only be used when you don't care about
    // an exposed private key e.g. sig verification.
    // Does NOT allow scalars higher than CURVE.n.
    // Accepts optional accumulator to merge with multiply (important for sparse scalars)
    multiplyUnsafe(scalar, acc = Point.ZERO) {
      if (!Fn2.isValid(scalar))
        throw new Error("invalid scalar: expected 0 <= sc < curve.n");
      if (scalar === _0n4)
        return Point.ZERO;
      if (this.is0() || scalar === _1n4)
        return this;
      return wnaf.unsafe(this, scalar, (p) => normalizeZ(Point, p), acc);
    }
    // Checks if point is of small order.
    // If you add something to small order point, you will have "dirty"
    // point with torsion component.
    // Multiplies point by cofactor and checks if the result is 0.
    isSmallOrder() {
      return this.multiplyUnsafe(cofactor).is0();
    }
    // Multiplies point by curve order and checks if the result is 0.
    // Returns `false` is the point is dirty.
    isTorsionFree() {
      return wnaf.unsafe(this, CURVE.n).is0();
    }
    // Converts Extended point to default (x, y) coordinates.
    // Can accept precomputed Z^-1 - for example, from invertBatch.
    toAffine(invertedZ) {
      return toAffineMemo(this, invertedZ);
    }
    clearCofactor() {
      if (cofactor === _1n4)
        return this;
      return this.multiplyUnsafe(cofactor);
    }
    toBytes() {
      const { x, y } = this.toAffine();
      const bytes = Fp2.toBytes(y);
      bytes[bytes.length - 1] |= x & _1n4 ? 128 : 0;
      return bytes;
    }
    toHex() {
      return bytesToHex(this.toBytes());
    }
    toString() {
      return `<Point ${this.is0() ? "ZERO" : this.toHex()}>`;
    }
    // TODO: remove
    get ex() {
      return this.X;
    }
    get ey() {
      return this.Y;
    }
    get ez() {
      return this.Z;
    }
    get et() {
      return this.T;
    }
    static normalizeZ(points) {
      return normalizeZ(Point, points);
    }
    static msm(points, scalars) {
      return pippenger(Point, Fn2, points, scalars);
    }
    _setWindowSize(windowSize) {
      this.precompute(windowSize);
    }
    toRawBytes() {
      return this.toBytes();
    }
  }
  Point.BASE = new Point(CURVE.Gx, CURVE.Gy, _1n4, modP(CURVE.Gx * CURVE.Gy));
  Point.ZERO = new Point(_0n4, _1n4, _1n4, _0n4);
  Point.Fp = Fp2;
  Point.Fn = Fn2;
  const wnaf = new wNAF(Point, Fn2.BITS);
  Point.BASE.precompute(8);
  return Point;
}
function eddsa(Point, cHash, eddsaOpts = {}) {
  if (typeof cHash !== "function")
    throw new Error('"hash" function param is required');
  _validateObject(eddsaOpts, {}, {
    adjustScalarBytes: "function",
    randomBytes: "function",
    domain: "function",
    prehash: "function",
    mapToCurve: "function"
  });
  const { prehash } = eddsaOpts;
  const { BASE, Fp: Fp2, Fn: Fn2 } = Point;
  const randomBytes2 = eddsaOpts.randomBytes || randomBytes;
  const adjustScalarBytes2 = eddsaOpts.adjustScalarBytes || ((bytes) => bytes);
  const domain = eddsaOpts.domain || ((data2, ctx, phflag) => {
    _abool2(phflag, "phflag");
    if (ctx.length || phflag)
      throw new Error("Contexts/pre-hash are not supported");
    return data2;
  });
  function modN_LE(hash) {
    return Fn2.create(bytesToNumberLE(hash));
  }
  function getPrivateScalar(key) {
    const len = lengths.secretKey;
    key = ensureBytes("private key", key, len);
    const hashed = ensureBytes("hashed private key", cHash(key), 2 * len);
    const head = adjustScalarBytes2(hashed.slice(0, len));
    const prefix = hashed.slice(len, 2 * len);
    const scalar = modN_LE(head);
    return { head, prefix, scalar };
  }
  function getExtendedPublicKey(secretKey) {
    const { head, prefix, scalar } = getPrivateScalar(secretKey);
    const point = BASE.multiply(scalar);
    const pointBytes = point.toBytes();
    return { head, prefix, scalar, point, pointBytes };
  }
  function getPublicKey(secretKey) {
    return getExtendedPublicKey(secretKey).pointBytes;
  }
  function getContext(context) {
    return context === void 0 ? Uint8Array.of() : ensureBytes("context", context);
  }
  function hashDomainToScalar(context, ...msgs) {
    const msg = concatBytes(...msgs);
    return modN_LE(cHash(domain(msg, context, !!prehash)));
  }
  function sign(msg, secretKey, options = {}) {
    msg = ensureBytes("message", msg);
    const context = getContext(options.context);
    if (prehash)
      msg = prehash(msg);
    const { prefix, scalar, pointBytes } = getExtendedPublicKey(secretKey);
    const r = hashDomainToScalar(context, prefix, msg);
    const R = BASE.multiply(r).toBytes();
    const k = hashDomainToScalar(context, R, pointBytes, msg);
    const s = Fn2.create(r + k * scalar);
    if (!Fn2.isValid(s))
      throw new Error("sign failed: invalid s");
    const rs = concatBytes(R, Fn2.toBytes(s));
    return _abytes2(rs, lengths.signature, "result");
  }
  const verifyOpts = { zip215: true };
  function verify(sig, msg, publicKey, options = verifyOpts) {
    const { context, zip215 } = options;
    const len = lengths.signature;
    sig = ensureBytes("signature", sig, len);
    msg = ensureBytes("message", msg);
    publicKey = ensureBytes("publicKey", publicKey, lengths.publicKey);
    if (zip215 !== void 0)
      _abool2(zip215, "zip215");
    if (prehash)
      msg = prehash(msg);
    const mid = len / 2;
    const r = sig.subarray(0, mid);
    const s = bytesToNumberLE(sig.subarray(mid, len));
    let A, R, SB;
    try {
      A = Point.fromBytes(publicKey, zip215);
      R = Point.fromBytes(r, zip215);
      SB = BASE.multiplyUnsafe(s);
    } catch (error) {
      return false;
    }
    if (!zip215 && A.isSmallOrder())
      return false;
    const k = hashDomainToScalar(getContext(context), R.toBytes(), A.toBytes(), msg);
    const RkA = R.add(A.multiplyUnsafe(k));
    return RkA.subtract(SB).clearCofactor().is0();
  }
  const _size = Fp2.BYTES;
  const lengths = {
    secretKey: _size,
    publicKey: _size,
    signature: 2 * _size,
    seed: _size
  };
  function randomSecretKey(seed = randomBytes2(lengths.seed)) {
    return _abytes2(seed, lengths.seed, "seed");
  }
  function keygen(seed) {
    const secretKey = utils.randomSecretKey(seed);
    return { secretKey, publicKey: getPublicKey(secretKey) };
  }
  function isValidSecretKey(key) {
    return isBytes(key) && key.length === Fn2.BYTES;
  }
  function isValidPublicKey(key, zip215) {
    try {
      return !!Point.fromBytes(key, zip215);
    } catch (error) {
      return false;
    }
  }
  const utils = {
    getExtendedPublicKey,
    randomSecretKey,
    isValidSecretKey,
    isValidPublicKey,
    /**
     * Converts ed public key to x public key. Uses formula:
     * - ed25519:
     *   - `(u, v) = ((1+y)/(1-y), sqrt(-486664)*u/x)`
     *   - `(x, y) = (sqrt(-486664)*u/v, (u-1)/(u+1))`
     * - ed448:
     *   - `(u, v) = ((y-1)/(y+1), sqrt(156324)*u/x)`
     *   - `(x, y) = (sqrt(156324)*u/v, (1+u)/(1-u))`
     */
    toMontgomery(publicKey) {
      const { y } = Point.fromBytes(publicKey);
      const size = lengths.publicKey;
      const is25519 = size === 32;
      if (!is25519 && size !== 57)
        throw new Error("only defined for 25519 and 448");
      const u = is25519 ? Fp2.div(_1n4 + y, _1n4 - y) : Fp2.div(y - _1n4, y + _1n4);
      return Fp2.toBytes(u);
    },
    toMontgomerySecret(secretKey) {
      const size = lengths.secretKey;
      _abytes2(secretKey, size);
      const hashed = cHash(secretKey.subarray(0, size));
      return adjustScalarBytes2(hashed).subarray(0, size);
    },
    /** @deprecated */
    randomPrivateKey: randomSecretKey,
    /** @deprecated */
    precompute(windowSize = 8, point = Point.BASE) {
      return point.precompute(windowSize, false);
    }
  };
  return Object.freeze({
    keygen,
    getPublicKey,
    sign,
    verify,
    utils,
    Point,
    lengths
  });
}
function _eddsa_legacy_opts_to_new(c) {
  const CURVE = {
    a: c.a,
    d: c.d,
    p: c.Fp.ORDER,
    n: c.n,
    h: c.h,
    Gx: c.Gx,
    Gy: c.Gy
  };
  const Fp2 = c.Fp;
  const Fn2 = Field(CURVE.n, c.nBitLength, true);
  const curveOpts = { Fp: Fp2, Fn: Fn2, uvRatio: c.uvRatio };
  const eddsaOpts = {
    randomBytes: c.randomBytes,
    adjustScalarBytes: c.adjustScalarBytes,
    domain: c.domain,
    prehash: c.prehash,
    mapToCurve: c.mapToCurve
  };
  return { CURVE, curveOpts, hash: c.hash, eddsaOpts };
}
function _eddsa_new_output_to_legacy(c, eddsa2) {
  const Point = eddsa2.Point;
  const legacy = Object.assign({}, eddsa2, {
    ExtendedPoint: Point,
    CURVE: c,
    nBitLength: Point.Fn.BITS,
    nByteLength: Point.Fn.BYTES
  });
  return legacy;
}
function twistedEdwards(c) {
  const { CURVE, curveOpts, hash, eddsaOpts } = _eddsa_legacy_opts_to_new(c);
  const Point = edwards(CURVE, curveOpts);
  const EDDSA = eddsa(Point, hash, eddsaOpts);
  return _eddsa_new_output_to_legacy(c, EDDSA);
}
var _1n5 = BigInt(1);
var _2n3 = BigInt(2);
BigInt(3);
var _5n2 = BigInt(5);
var _8n3 = BigInt(8);
var ed25519_CURVE_p = BigInt("0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffed");
var ed25519_CURVE = /* @__PURE__ */ (() => ({
  p: ed25519_CURVE_p,
  n: BigInt("0x1000000000000000000000000000000014def9dea2f79cd65812631a5cf5d3ed"),
  h: _8n3,
  a: BigInt("0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffec"),
  d: BigInt("0x52036cee2b6ffe738cc740797779e89800700a4d4141d8ab75eb4dca135978a3"),
  Gx: BigInt("0x216936d3cd6e53fec0a4e231fdd6dc5c692cc7609525a7b2c9562d608f25d51a"),
  Gy: BigInt("0x6666666666666666666666666666666666666666666666666666666666666658")
}))();
function ed25519_pow_2_252_3(x) {
  const _10n = BigInt(10), _20n = BigInt(20), _40n = BigInt(40), _80n = BigInt(80);
  const P = ed25519_CURVE_p;
  const x2 = x * x % P;
  const b2 = x2 * x % P;
  const b4 = pow2(b2, _2n3, P) * b2 % P;
  const b5 = pow2(b4, _1n5, P) * x % P;
  const b10 = pow2(b5, _5n2, P) * b5 % P;
  const b20 = pow2(b10, _10n, P) * b10 % P;
  const b40 = pow2(b20, _20n, P) * b20 % P;
  const b80 = pow2(b40, _40n, P) * b40 % P;
  const b160 = pow2(b80, _80n, P) * b80 % P;
  const b240 = pow2(b160, _80n, P) * b80 % P;
  const b250 = pow2(b240, _10n, P) * b10 % P;
  const pow_p_5_8 = pow2(b250, _2n3, P) * x % P;
  return { pow_p_5_8, b2 };
}
function adjustScalarBytes(bytes) {
  bytes[0] &= 248;
  bytes[31] &= 127;
  bytes[31] |= 64;
  return bytes;
}
var ED25519_SQRT_M1 = /* @__PURE__ */ BigInt("19681161376707505956807079304988542015446066515923890162744021073123829784752");
function uvRatio(u, v) {
  const P = ed25519_CURVE_p;
  const v3 = mod(v * v * v, P);
  const v7 = mod(v3 * v3 * v, P);
  const pow = ed25519_pow_2_252_3(u * v7).pow_p_5_8;
  let x = mod(u * v3 * pow, P);
  const vx2 = mod(v * x * x, P);
  const root1 = x;
  const root2 = mod(x * ED25519_SQRT_M1, P);
  const useRoot1 = vx2 === u;
  const useRoot2 = vx2 === mod(-u, P);
  const noRoot = vx2 === mod(-u * ED25519_SQRT_M1, P);
  if (useRoot1)
    x = root1;
  if (useRoot2 || noRoot)
    x = root2;
  if (isNegativeLE(x, P))
    x = mod(-x, P);
  return { isValid: useRoot1 || useRoot2, value: x };
}
var Fp = /* @__PURE__ */ (() => Field(ed25519_CURVE.p, { isLE: true }))();
var ed25519Defaults = /* @__PURE__ */ (() => ({
  ...ed25519_CURVE,
  Fp,
  hash: sha512,
  adjustScalarBytes,
  // dom2
  // Ratio of u to v. Allows us to combine inversion and square root. Uses algo from RFC8032 5.1.3.
  // Constant-time, u/√v
  uvRatio
}))();
var ed25519 = /* @__PURE__ */ (() => twistedEdwards(ed25519Defaults))();

// ../node_modules/@noble/hashes/esm/sha3.js
var _0n6 = BigInt(0);
var _1n6 = BigInt(1);
var _2n4 = BigInt(2);
var _7n2 = BigInt(7);
var _256n = BigInt(256);
var _0x71n = BigInt(113);
var SHA3_PI = [];
var SHA3_ROTL = [];
var _SHA3_IOTA = [];
for (let round = 0, R = _1n6, x = 1, y = 0; round < 24; round++) {
  [x, y] = [y, (2 * x + 3 * y) % 5];
  SHA3_PI.push(2 * (5 * y + x));
  SHA3_ROTL.push((round + 1) * (round + 2) / 2 % 64);
  let t = _0n6;
  for (let j = 0; j < 7; j++) {
    R = (R << _1n6 ^ (R >> _7n2) * _0x71n) % _256n;
    if (R & _2n4)
      t ^= _1n6 << (_1n6 << /* @__PURE__ */ BigInt(j)) - _1n6;
  }
  _SHA3_IOTA.push(t);
}
var IOTAS = split(_SHA3_IOTA, true);
var SHA3_IOTA_H = IOTAS[0];
var SHA3_IOTA_L = IOTAS[1];
var rotlH = (h, l, s) => s > 32 ? rotlBH(h, l, s) : rotlSH(h, l, s);
var rotlL = (h, l, s) => s > 32 ? rotlBL(h, l, s) : rotlSL(h, l, s);
function keccakP(s, rounds = 24) {
  const B = new Uint32Array(5 * 2);
  for (let round = 24 - rounds; round < 24; round++) {
    for (let x = 0; x < 10; x++)
      B[x] = s[x] ^ s[x + 10] ^ s[x + 20] ^ s[x + 30] ^ s[x + 40];
    for (let x = 0; x < 10; x += 2) {
      const idx1 = (x + 8) % 10;
      const idx0 = (x + 2) % 10;
      const B0 = B[idx0];
      const B1 = B[idx0 + 1];
      const Th = rotlH(B0, B1, 1) ^ B[idx1];
      const Tl = rotlL(B0, B1, 1) ^ B[idx1 + 1];
      for (let y = 0; y < 50; y += 10) {
        s[x + y] ^= Th;
        s[x + y + 1] ^= Tl;
      }
    }
    let curH = s[2];
    let curL = s[3];
    for (let t = 0; t < 24; t++) {
      const shift = SHA3_ROTL[t];
      const Th = rotlH(curH, curL, shift);
      const Tl = rotlL(curH, curL, shift);
      const PI = SHA3_PI[t];
      curH = s[PI];
      curL = s[PI + 1];
      s[PI] = Th;
      s[PI + 1] = Tl;
    }
    for (let y = 0; y < 50; y += 10) {
      for (let x = 0; x < 10; x++)
        B[x] = s[y + x];
      for (let x = 0; x < 10; x++)
        s[y + x] ^= ~B[(x + 2) % 10] & B[(x + 4) % 10];
    }
    s[0] ^= SHA3_IOTA_H[round];
    s[1] ^= SHA3_IOTA_L[round];
  }
  clean(B);
}
var Keccak = class _Keccak extends Hash {
  // NOTE: we accept arguments in bytes instead of bits here.
  constructor(blockLen, suffix, outputLen, enableXOF = false, rounds = 24) {
    super();
    this.pos = 0;
    this.posOut = 0;
    this.finished = false;
    this.destroyed = false;
    this.enableXOF = false;
    this.blockLen = blockLen;
    this.suffix = suffix;
    this.outputLen = outputLen;
    this.enableXOF = enableXOF;
    this.rounds = rounds;
    anumber(outputLen);
    if (!(0 < blockLen && blockLen < 200))
      throw new Error("only keccak-f1600 function is supported");
    this.state = new Uint8Array(200);
    this.state32 = u32(this.state);
  }
  clone() {
    return this._cloneInto();
  }
  keccak() {
    swap32IfBE(this.state32);
    keccakP(this.state32, this.rounds);
    swap32IfBE(this.state32);
    this.posOut = 0;
    this.pos = 0;
  }
  update(data2) {
    aexists(this);
    data2 = toBytes(data2);
    abytes(data2);
    const { blockLen, state } = this;
    const len = data2.length;
    for (let pos = 0; pos < len; ) {
      const take = Math.min(blockLen - this.pos, len - pos);
      for (let i = 0; i < take; i++)
        state[this.pos++] ^= data2[pos++];
      if (this.pos === blockLen)
        this.keccak();
    }
    return this;
  }
  finish() {
    if (this.finished)
      return;
    this.finished = true;
    const { state, suffix, pos, blockLen } = this;
    state[pos] ^= suffix;
    if ((suffix & 128) !== 0 && pos === blockLen - 1)
      this.keccak();
    state[blockLen - 1] ^= 128;
    this.keccak();
  }
  writeInto(out) {
    aexists(this, false);
    abytes(out);
    this.finish();
    const bufferOut = this.state;
    const { blockLen } = this;
    for (let pos = 0, len = out.length; pos < len; ) {
      if (this.posOut >= blockLen)
        this.keccak();
      const take = Math.min(blockLen - this.posOut, len - pos);
      out.set(bufferOut.subarray(this.posOut, this.posOut + take), pos);
      this.posOut += take;
      pos += take;
    }
    return out;
  }
  xofInto(out) {
    if (!this.enableXOF)
      throw new Error("XOF is not possible for this instance");
    return this.writeInto(out);
  }
  xof(bytes) {
    anumber(bytes);
    return this.xofInto(new Uint8Array(bytes));
  }
  digestInto(out) {
    aoutput(out, this);
    if (this.finished)
      throw new Error("digest() was already called");
    this.writeInto(out);
    this.destroy();
    return out;
  }
  digest() {
    return this.digestInto(new Uint8Array(this.outputLen));
  }
  destroy() {
    this.destroyed = true;
    clean(this.state);
  }
  _cloneInto(to) {
    const { blockLen, suffix, outputLen, rounds, enableXOF } = this;
    to || (to = new _Keccak(blockLen, suffix, outputLen, enableXOF, rounds));
    to.state32.set(this.state32);
    to.pos = this.pos;
    to.posOut = this.posOut;
    to.finished = this.finished;
    to.rounds = rounds;
    to.suffix = suffix;
    to.outputLen = outputLen;
    to.enableXOF = enableXOF;
    to.destroyed = this.destroyed;
    return to;
  }
};
var gen = (suffix, blockLen, outputLen) => createHasher(() => new Keccak(blockLen, suffix, outputLen));
var keccak_256 = /* @__PURE__ */ (() => gen(1, 136, 256 / 8))();

// ../packages/sdk/dist/chunk-2H7AHLMG.js
var ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
var MAP = new Map([...ALPHABET].map((c, i) => [c, i]));
function base58encode(bytes) {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0)
    zeros++;
  const digits = [];
  for (let i = zeros; i < bytes.length; i++) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = carry / 58 | 0;
    }
    while (carry) {
      digits.push(carry % 58);
      carry = carry / 58 | 0;
    }
  }
  let out = "1".repeat(zeros);
  for (let i = digits.length - 1; i >= 0; i--)
    out += ALPHABET[digits[i]];
  return out;
}
function base58decode(text) {
  let zeros = 0;
  while (zeros < text.length && text[zeros] === "1")
    zeros++;
  const out = [];
  for (let i = zeros; i < text.length; i++) {
    const value = MAP.get(text[i]);
    if (value === void 0)
      throw new Error("not base58");
    let carry = value;
    for (let j = 0; j < out.length; j++) {
      carry += out[j] * 58;
      out[j] = carry & 255;
      carry >>= 8;
    }
    while (carry) {
      out.push(carry & 255);
      carry >>= 8;
    }
  }
  const bytes = new Uint8Array(zeros + out.length);
  for (let i = 0; i < out.length; i++)
    bytes[zeros + i] = out[out.length - 1 - i];
  return bytes;
}
function isAddress(text) {
  if (typeof text !== "string" || text.length < 32 || text.length > 44)
    return false;
  try {
    const bytes = base58decode(text);
    return bytes.length === 32 && base58encode(bytes) === text;
  } catch {
    return false;
  }
}
function addressBytes(address) {
  if (!isAddress(address))
    throw new Error(`not a Solana address: ${String(address).slice(0, 60)}`);
  return base58decode(address);
}
function toHex(bytes) {
  let out = "";
  for (const b of bytes)
    out += b.toString(16).padStart(2, "0");
  return out;
}
function toBase64(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 32768)
    text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}
function fromBase64(text) {
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++)
    out[i] = raw.charCodeAt(i);
  return out;
}
function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
function equalBytes2(a, b) {
  if (a.length !== b.length)
    return false;
  for (let i = 0; i < a.length; i++)
    if (a[i] !== b[i])
      return false;
  return true;
}
var sha2562 = (bytes) => sha256(bytes);
var sha256hex = (bytes) => toHex(sha256(typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes));
function u64le(value) {
  const v = BigInt(value);
  if (v < 0n || v >= 1n << 64n)
    throw new Error("number out of range");
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, v, true);
  return out;
}
function i64le(value) {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigInt64(0, BigInt(value), true);
  return out;
}
function u32le(value) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, true);
  return out;
}
var view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
var Reader = class {
  bytes;
  at = 0;
  constructor(bytes) {
    this.bytes = bytes;
  }
  get left() {
    return this.bytes.length - this.at;
  }
  take(n) {
    if (n < 0 || n > this.left)
      throw new Error("transaction bytes end too early");
    const out = this.bytes.slice(this.at, this.at + n);
    this.at += n;
    return out;
  }
  u8() {
    return this.take(1)[0];
  }
  u16() {
    return view(this.take(2)).getUint16(0, true);
  }
  u32() {
    return view(this.take(4)).getUint32(0, true);
  }
  u64() {
    return view(this.take(8)).getBigUint64(0, true);
  }
  /** Solana's compact length: 1 to 3 bytes, only the shortest form is accepted. */
  short() {
    let value = 0;
    for (let i = 0; i < 3; i++) {
      const b = this.u8();
      value |= (b & 127) << 7 * i;
      if (!(b & 128)) {
        if (i > 0 && b === 0)
          throw new Error("length is not in its shortest form");
        if (value > 65535)
          throw new Error("length too large");
        return value;
      }
    }
    throw new Error("length too large");
  }
};
function shortLength(n) {
  if (n < 0 || n > 65535)
    throw new Error("length too large");
  const out = [];
  do {
    let b = n & 127;
    n >>= 7;
    if (n)
      b |= 128;
    out.push(b);
  } while (n);
  return new Uint8Array(out);
}
var UPGRADEABLE_LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";
var LOADER_V2 = "BPFLoader2111111111111111111111111111111111";
var LOADER_V1 = "BPFLoader1111111111111111111111111111111111";
var NATIVE_LOADER = "NativeLoader1111111111111111111111111111111";
var LIGHTHOUSE = "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95";
var COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
var PDA_MARKER = new TextEncoder().encode("ProgramDerivedAddress");
function onCurve(bytes) {
  try {
    ed25519.ExtendedPoint.fromHex(bytes, true);
    return true;
  } catch {
    return false;
  }
}
function findProgramAddress(seeds, program) {
  const id = addressBytes(program);
  for (let bump = 255; bump >= 0; bump--) {
    const hash = sha2562(concat(...seeds, new Uint8Array([bump]), id, PDA_MARKER));
    if (!onCurve(hash))
      return [base58encode(hash), bump];
  }
  throw new Error("no program address");
}
var cache = /* @__PURE__ */ new Map();
function programDataAddress(program) {
  let found = cache.get(program);
  if (!found) {
    found = findProgramAddress([addressBytes(program)], UPGRADEABLE_LOADER)[0];
    if (cache.size > 5e3)
      cache.clear();
    cache.set(program, found);
  }
  return found;
}
var PROGRAM_DATA_HEADER = 45;
function parseLoaderAccount(data2) {
  if (data2.length < 4)
    return null;
  const type = view(data2).getUint32(0, true);
  const key = (at) => {
    if (data2.length < at + 1)
      return void 0;
    if (data2[at] === 0)
      return null;
    if (data2[at] !== 1 || data2.length < at + 33)
      return void 0;
    return base58encode(data2.subarray(at + 1, at + 33));
  };
  if (type === 0)
    return { kind: "closed" };
  if (type === 1) {
    const authority = key(4);
    return authority === void 0 ? null : { kind: "buffer", authority };
  }
  if (type === 2)
    return data2.length >= 36 ? { kind: "program", programData: base58encode(data2.subarray(4, 36)) } : null;
  if (type === 3) {
    if (data2.length < 13)
      return null;
    const slot = Number(view(data2).getBigUint64(4, true));
    const authority = key(12);
    return authority === void 0 || !Number.isSafeInteger(slot) ? null : { kind: "programData", slot, authority };
  }
  return null;
}
function hashCode(code) {
  let end = code.length;
  while (end > 0 && code[end - 1] === 0)
    end--;
  return sha256hex(code.subarray(0, end));
}
function trimCode(code) {
  let end = code.length;
  while (end > 0 && code[end - 1] === 0)
    end--;
  return code.subarray(0, end);
}
var SIZE_LIMIT = { legacy: 1232, 0: 1232, 1: 4096 };
var MAX_INSTRUCTIONS = 64;
var TransactionFormatError = class extends Error {
  name = "TransactionFormatError";
};
function parseTransaction(bytes) {
  try {
    if (!bytes.length)
      throw new Error("empty transaction");
    return bytes[0] & 128 ? parseV1(bytes) : parseSignaturesFirst(bytes);
  } catch (e) {
    throw new TransactionFormatError(e instanceof Error ? e.message : "could not read the transaction");
  }
}
function parseSignaturesFirst(bytes) {
  const r = new Reader(bytes);
  const n = r.short();
  const signatures = Array.from({ length: n }, () => r.take(64));
  const tx = readMessage(r);
  if (tx.signerCount !== n)
    throw new Error("number of signatures does not match the message");
  if (r.left)
    throw new Error("unexpected bytes after the transaction");
  return { ...tx, signatures };
}
function checkShape(tx, total) {
  const { signerCount, readonlySigners, readonlyOthers, accounts } = tx;
  if (signerCount < 1 || signerCount > accounts.length)
    throw new Error("signer count is wrong");
  if (readonlySigners >= signerCount)
    throw new Error("the fee payer must be writable");
  if (readonlyOthers > accounts.length - signerCount)
    throw new Error("read only count is wrong");
  if (new Set(accounts).size !== accounts.length)
    throw new Error("an account is listed twice");
  for (const ix of tx.instructions) {
    if (ix.program === 0 || ix.program >= accounts.length)
      throw new Error("an instruction points to a missing app");
    if (ix.accounts.some((a) => a >= total))
      throw new Error("an instruction points to a missing account");
  }
}
function readMessage(r) {
  let first = r.u8();
  let version = "legacy";
  if (first & 128) {
    if (first !== 128)
      throw new Error(`transaction version ${first & 127} is not supported here`);
    version = 0;
    first = r.u8();
  }
  const signerCount = first;
  const readonlySigners = r.u8();
  const readonlyOthers = r.u8();
  const accounts = Array.from({ length: r.short() }, () => base58encode(r.take(32)));
  const blockhash = base58encode(r.take(32));
  const instructions = Array.from({ length: r.short() }, () => {
    const program = r.u8();
    const list2 = [...r.take(r.short())];
    return { program, accounts: list2, data: r.take(r.short()) };
  });
  const lookups = version === 0 ? Array.from({ length: r.short() }, () => ({
    table: base58encode(r.take(32)),
    writable: [...r.take(r.short())],
    readonly: [...r.take(r.short())]
  })) : [];
  const tx = { version, signerCount, readonlySigners, readonlyOthers, accounts, blockhash, instructions, lookups, config: {} };
  checkShape(tx, accounts.length + lookups.reduce((n, l) => n + l.writable.length + l.readonly.length, 0));
  return tx;
}
function parseV1(bytes) {
  const r = new Reader(bytes);
  const version = r.u8() & 127;
  if (version !== 1)
    throw new Error(`transaction version ${version} is not supported`);
  const signerCount = r.u8();
  const readonlySigners = r.u8();
  const readonlyOthers = r.u8();
  const mask = r.u32();
  if (mask & -32)
    throw new Error("unknown setting in a v1 transaction");
  const feeBits = mask & 3;
  if (feeBits !== 0 && feeBits !== 3)
    throw new Error("v1 priority fee setting is broken");
  const blockhash = base58encode(r.take(32));
  const instructionCount = r.u8();
  const accountCount = r.u8();
  const accounts = Array.from({ length: accountCount }, () => base58encode(r.take(32)));
  const config = {};
  if (feeBits)
    config.priorityFee = r.u64();
  if (mask & 4)
    config.computeUnitLimit = r.u32();
  if (mask & 8)
    config.loadedDataLimit = r.u32();
  if (mask & 16)
    config.heapSize = r.u32();
  const heads = Array.from({ length: instructionCount }, () => ({ program: r.u8(), accounts: r.u8(), data: r.u16() }));
  const instructions = heads.map((h) => ({ program: h.program, accounts: [...r.take(h.accounts)], data: r.take(h.data) }));
  const signatures = Array.from({ length: signerCount }, () => r.take(64));
  if (r.left)
    throw new Error("unexpected bytes after the transaction");
  const tx = { version: 1, signerCount, readonlySigners, readonlyOthers, accounts, blockhash, instructions, lookups: [], config };
  checkShape(tx, accounts.length);
  return { ...tx, signatures };
}
function serializeMessage(tx) {
  const u8 = (...n) => {
    if (n.some((x) => !Number.isInteger(x) || x < 0 || x > 255))
      throw new TransactionFormatError("too many accounts or instructions");
    return new Uint8Array(n);
  };
  const keys = tx.accounts.map(addressBytes);
  if (tx.version === 1) {
    const c = tx.config;
    const mask = (c.priorityFee !== void 0 ? 3 : 0) | (c.computeUnitLimit !== void 0 ? 4 : 0) | (c.loadedDataLimit !== void 0 ? 8 : 0) | (c.heapSize !== void 0 ? 16 : 0);
    return concat(u8(129, tx.signerCount, tx.readonlySigners, tx.readonlyOthers), u32le(mask), addressBytes(tx.blockhash), u8(tx.instructions.length, keys.length), ...keys, ...c.priorityFee !== void 0 ? [u64le(c.priorityFee)] : [], ...[c.computeUnitLimit, c.loadedDataLimit, c.heapSize].filter((v) => v !== void 0).map((v) => u32le(v)), ...tx.instructions.map((i) => concat(u8(i.program, i.accounts.length), u8(i.data.length & 255, i.data.length >> 8))), ...tx.instructions.map((i) => concat(u8(...i.accounts), i.data)));
  }
  return concat(...tx.version === 0 ? [u8(128)] : [], u8(tx.signerCount, tx.readonlySigners, tx.readonlyOthers), shortLength(keys.length), ...keys, addressBytes(tx.blockhash), shortLength(tx.instructions.length), ...tx.instructions.map((i) => concat(u8(i.program), shortLength(i.accounts.length), u8(...i.accounts), shortLength(i.data.length), i.data)), ...tx.version === 0 ? [
    shortLength(tx.lookups.length),
    ...tx.lookups.map((l) => concat(addressBytes(l.table), shortLength(l.writable.length), u8(...l.writable), shortLength(l.readonly.length), u8(...l.readonly)))
  ] : []);
}
function serializeTransaction(tx) {
  const message = serializeMessage(tx);
  return tx.version === 1 ? concat(message, ...tx.signatures) : concat(shortLength(tx.signatures.length), ...tx.signatures, message);
}
var isSigned = (tx) => tx.signatures.some((s) => s.some((b) => b !== 0));
function allAccounts(tx, tables) {
  const missingTables = [];
  const pick = (kind) => tx.lookups.flatMap((l) => {
    const content = tables[l.table];
    return l[kind].map((i) => {
      const found = content?.[i];
      if (!found && !missingTables.includes(l.table))
        missingTables.push(l.table);
      return found ?? "";
    });
  });
  return { accounts: [...tx.accounts, ...pick("writable"), ...pick("readonly")], missingTables };
}
function cleanText(text, max) {
  return text.normalize("NFC").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
var SETTING_KINDS = ["fee", "limit", "switch", "admin", "price"];
var SETTING_BYTES = { bool: 1, u8: 1, i8: 1, u16: 2, i16: 2, u32: 4, i32: 4, f32: 4, u64: 8, i64: 8, f64: 8, u128: 16, i128: 16, u256: 32, i256: 32, pubkey: 32 };
var MAX_SETTING_TYPES = 12;
var MAX_SETTING_ACCOUNTS = 64;
var MAX_SETTING_FIELDS = 64;
var MAX_SETTING_SPANS = 8;
var MAX_SETTING_DATA = 4096;
var whole = (n, max) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= max;
var only = (o, fields, what) => {
  for (const k of Object.keys(o))
    if (!fields.includes(k))
      throw new Error(`unknown field "${what}.${k.slice(0, 40)}"`);
};
var record = (x, what) => {
  if (typeof x !== "object" || x === null || Array.isArray(x))
    throw new Error(`${what} must be an object`);
  return x;
};
var list = (x, max, what) => {
  if (!Array.isArray(x) || x.length > max)
    throw new Error(`${what} must be a list of at most ${max}`);
  return x;
};
function parseSettingsType(input2) {
  const t = record(input2, "a settings type");
  only(t, ["name", "tag", "fields", "spans"], "type");
  if (typeof t.name !== "string" || !t.name || t.name.length > 60)
    throw new Error("the name of a settings type must be short text");
  if (typeof t.tag !== "string" || !/^[0-9a-f]{16}$/.test(t.tag))
    throw new Error("the tag of a settings type must be eight bytes in hex");
  let end = 8;
  let total = 0;
  const spans = list(t.spans, MAX_SETTING_SPANS, "spans").map((s) => {
    if (!Array.isArray(s) || s.length !== 2 || !whole(s[0], 1e7) || !whole(s[1], MAX_SETTING_DATA) || s[1] < 1 || s[0] < end)
      throw new Error("the spans of a settings type must follow each other");
    end = s[0] + s[1];
    total += s[1];
    return [s[0], s[1]];
  });
  if (!spans.length || total > MAX_SETTING_DATA)
    throw new Error(`a settings type compares between 1 and ${MAX_SETTING_DATA} bytes`);
  const fields = list(t.fields, MAX_SETTING_FIELDS, "fields").map((x) => {
    const f = record(x, "a setting");
    only(f, ["name", "kind", "at", "type"], "setting");
    if (typeof f.name !== "string" || !f.name || f.name.length > 80)
      throw new Error("the name of a setting must be short text");
    if (!SETTING_KINDS.includes(f.kind))
      throw new Error("unknown kind of setting");
    const bytes = typeof f.type === "string" && Object.hasOwn(SETTING_BYTES, f.type) ? SETTING_BYTES[f.type] : 0;
    if (!bytes || !whole(f.at, 1e7) || !spans.some(([at, n]) => f.at >= at && f.at + bytes <= at + n))
      throw new Error("a setting lies outside of what is compared");
    return { name: cleanText(f.name, 80), kind: f.kind, at: f.at, type: f.type };
  });
  if (!fields.length)
    throw new Error("a settings type without settings");
  return { name: cleanText(t.name, 60), tag: t.tag, fields, spans };
}
function parseSettings(input2) {
  const s = record(input2, "settings");
  only(s, ["types", "accounts"], "settings");
  const types = list(s.types, MAX_SETTING_TYPES, "settings.types").map(parseSettingsType);
  const seen = /* @__PURE__ */ new Set();
  const accounts = list(s.accounts, MAX_SETTING_ACCOUNTS, "settings.accounts").map((x) => {
    const a = record(x, "a settings account");
    only(a, ["address", "type", "data"], "settings account");
    if (!isAddress(a.address) || seen.has(a.address))
      throw new Error("a settings account must be an address that is listed once");
    seen.add(a.address);
    const type = whole(a.type, MAX_SETTING_TYPES) ? types[a.type] : void 0;
    if (!type)
      throw new Error("a settings account names a type that is not listed");
    if (typeof a.data !== "string" || a.data.length > MAX_SETTING_DATA * 2 || !/^[A-Za-z0-9+/]*={0,2}$/.test(a.data))
      throw new Error("the copy of a settings account must be base64");
    if (fromBase64(a.data).length !== spanBytes(type))
      throw new Error("the copy of a settings account has another length than its type");
    return { address: a.address, type: a.type, data: a.data };
  });
  if (!types.length || !accounts.length)
    throw new Error("settings without an account");
  return { types, accounts };
}
var spanBytes = (t) => t.spans.reduce((n, [, l]) => n + l, 0);
function readSpans(type, account) {
  if (!hasTag(type, account))
    return null;
  const last = type.spans.at(-1);
  if (account.length < last[0] + last[1])
    return null;
  return concat(...type.spans.map(([at, n]) => account.subarray(at, at + n)));
}
var hasTag = (type, account) => account.length >= 8 && tagOf(account) === type.tag;
var tagOf = (account) => [...account.subarray(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
function settingValue(type, field, spans) {
  let before = 0;
  for (const [at, n] of type.spans) {
    if (field.at >= at && field.at < at + n)
      return valueOf(field.type, spans.subarray(before + field.at - at, before + field.at - at + SETTING_BYTES[field.type]));
    before += n;
  }
  throw new Error("a setting lies outside of what is compared");
}
function valueOf(type, b) {
  if (type === "pubkey")
    return base58encode(b);
  if (type === "bool")
    return b[0] ? "true" : "false";
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (type === "f32")
    return String(v.getFloat32(0, true));
  if (type === "f64")
    return String(v.getFloat64(0, true));
  let n = 0n;
  for (let i = b.length - 1; i >= 0; i--)
    n = n << 8n | BigInt(b[i]);
  if (type[0] === "i" && b[b.length - 1] & 128)
    n -= 1n << BigInt(b.length * 8);
  return String(n);
}
function compareSettings(type, account, approved, now2) {
  if (now2 && equalBytes2(approved, now2))
    return [];
  if (!now2)
    return [{ account, of: type.name, name: "", kind: null, type: "", from: null, to: null }];
  const out = type.fields.flatMap((f) => {
    const from = settingValue(type, f, approved);
    const to = settingValue(type, f, now2);
    return from === to ? [] : [{ account, of: type.name, name: f.name, kind: f.kind, type: f.type, from, to }];
  });
  return out.length ? out : [{ account, of: type.name, name: "", kind: null, type: "", from: "", to: "" }];
}
function settingLabel(name) {
  const parts = name.split(".");
  let last = parts.at(-1);
  if (/^(v|value|amount|numerator|denominator|bps|rate|address|key|status|enabled|authority|\d+)(\[\d+\])?$/.test(last) && parts.length > 1)
    last = `${parts.at(-2)} ${last === "v" || last === "value" ? "" : last}`;
  return last.replace(/\[(\d+)\]/g, (_, n) => ` ${Number(n) + 1}`).replace(/_?(basis_points|bps|pct|percent|percentage)(?=_|$| )/g, "").replace(/_/g, " ").replace(/\s+/g, " ").trim() || cleanText(name.replace(/_/g, " "), 80);
}
var grouped = (n) => n.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
function settingText(field, value) {
  if (value === null || value === "")
    return "not known";
  if (field.type === "bool")
    return value === "true" ? "on" : "off";
  if (field.type === "pubkey")
    return value === "11111111111111111111111111111111" ? "nobody" : value;
  if (/^-?\d+$/.test(value) && value.length < 15) {
    const last = field.name.split(".").at(-1);
    const n = Number(value);
    if (/(^|_)(bps|basis_points)(_|$)/.test(last))
      return `${trim(n / 100)}%`;
    if (/(^|_)(pct|percent|percentage)(_|$)/.test(last))
      return `${trim(n)}%`;
    if (/(_|^)(seconds|secs)$/.test(last) && n >= 60)
      return n % 86400 === 0 ? plural(n / 86400, "day") : n % 3600 === 0 ? plural(n / 3600, "hour") : n % 60 === 0 ? plural(n / 60, "minute") : plural(n, "second");
  }
  return /^-?\d+$/.test(value) ? grouped(value) : value;
}
var trim = (n) => String(Number(n.toFixed(2)));
var plural = (n, one) => `${grouped(String(n))} ${one}${n === 1 ? "" : "s"}`;
var checksFor = (s) => s.accounts.map((a) => {
  const all = fromBase64(a.data);
  let from = 0;
  return { account: a.address, spans: s.types[a.type].spans.map(([at, n]) => ({ at, data: all.slice(from, from += n) })) };
});
var copyOf = (type, account) => {
  const s = readSpans(type, account);
  return s && toBase64(s);
};
var spanHash = (data2) => keccak_256(data2);
var EQUAL = 0;
var LESS_OR_EQUAL = 5;
var GREATER_OR_EQUAL = 4;
var LOG_SILENT = 0;
var DATA = 2;
var DATA_MULTI = 3;
var INFO = 5;
var INFO_MULTI = 6;
var BYTES = 11;
var DATA_HASH = 8;
var UPGRADEABLE = 13;
var UPGRADEABLE_MULTI = 14;
var CLOCK = 15;
var PROGRAM_DATA = 3;
var FIELD_AUTHORITY = 0;
var FIELD_SLOT = 1;
var CLOCK_SLOT = 0;
var CLOCK_TIME = 4;
var slotCheck = (slot) => concat(new Uint8Array([PROGRAM_DATA, FIELD_SLOT]), u64le(slot), new Uint8Array([EQUAL]));
var authorityCheck = (authority) => authority === null ? new Uint8Array([PROGRAM_DATA, FIELD_AUTHORITY, 0, EQUAL]) : concat(new Uint8Array([PROGRAM_DATA, FIELD_AUTHORITY, 1]), addressBytes(authority), new Uint8Array([EQUAL]));
function programDataCheck(check2) {
  const parts = [];
  if (check2.slot !== void 0)
    parts.push(slotCheck(check2.slot));
  if (check2.authority !== void 0)
    parts.push(authorityCheck(check2.authority));
  if (!parts.length)
    throw new Error("nothing to check");
  return parts.length === 1 ? concat(new Uint8Array([UPGRADEABLE, LOG_SILENT]), parts[0]) : concat(new Uint8Array([UPGRADEABLE_MULTI, LOG_SILENT, parts.length]), ...parts);
}
function compact(n) {
  const out = [];
  do {
    const rest = Math.floor(n / 128);
    out.push(n % 128 | (rest ? 128 : 0));
    n = rest;
  } while (n);
  return new Uint8Array(out);
}
function readCompact(r) {
  let n = 0;
  for (let i = 0; i < 5; i++) {
    const b = r.u8();
    n += (b & 127) * 128 ** i;
    if (b < 128) {
      if (i && !b)
        throw new Error("a number is written longer than needed");
      return n;
    }
  }
  throw new Error("a number is too large");
}
function accountCheck(spans) {
  if (!spans.length)
    throw new Error("nothing to check");
  const written = [];
  const hashed = [];
  for (const s of spans) {
    const plain2 = concat(compact(s.at), new Uint8Array([BYTES]), compact(s.data.length), s.data, new Uint8Array([EQUAL]));
    const hash = concat(new Uint8Array([DATA_HASH]), spanHash(s.data), compact(s.at), compact(s.data.length));
    if (plain2.length <= hash.length)
      written.push(plain2);
    else
      hashed.push(hash);
  }
  const pack = (one, many, parts) => !parts.length ? [] : [parts.length === 1 ? concat(new Uint8Array([one, LOG_SILENT]), parts[0]) : concat(new Uint8Array([many, LOG_SILENT, parts.length]), ...parts)];
  return [...pack(DATA, DATA_MULTI, written), ...pack(INFO, INFO_MULTI, hashed)];
}
var clockSlotCheck = (slot) => concat(new Uint8Array([CLOCK, LOG_SILENT, CLOCK_SLOT]), u64le(slot), new Uint8Array([GREATER_OR_EQUAL]));
var clockTimeCheck = (unixSeconds) => concat(new Uint8Array([CLOCK, LOG_SILENT, CLOCK_TIME]), i64le(unixSeconds), new Uint8Array([LESS_OR_EQUAL]));
function decodeCheck(data2) {
  try {
    const r = new Reader(data2);
    const type = r.u8();
    r.u8();
    if (type === CLOCK) {
      const field = r.u8();
      const raw = r.take(8);
      const op = r.u8();
      if (r.left)
        return null;
      if (field === CLOCK_SLOT && op === GREATER_OR_EQUAL)
        return { kind: "clockSlot", slot: Number(view(raw).getBigUint64(0, true)) };
      if (field === CLOCK_TIME && op === LESS_OR_EQUAL)
        return { kind: "clockTime", time: Number(view(raw).getBigInt64(0, true)) };
      return null;
    }
    if (type === DATA || type === DATA_MULTI || type === INFO || type === INFO_MULTI) {
      const parts = [];
      const many = type === DATA || type === INFO ? 1 : r.u8();
      for (let i = 0; i < many; i++) {
        if (type === DATA || type === DATA_MULTI) {
          const at = readCompact(r);
          if (r.u8() !== BYTES)
            return null;
          const length = readCompact(r);
          const data22 = r.take(length);
          if (r.u8() !== EQUAL)
            return null;
          parts.push({ at, length, data: data22 });
        } else {
          if (r.u8() !== DATA_HASH)
            return null;
          const hash = r.take(32);
          parts.push({ at: readCompact(r), length: readCompact(r), hash });
        }
      }
      return r.left || !parts.length ? null : { kind: "account", parts };
    }
    if (type !== UPGRADEABLE && type !== UPGRADEABLE_MULTI)
      return null;
    const count = type === UPGRADEABLE ? 1 : r.u8();
    const out = { kind: "programData" };
    for (let i = 0; i < count; i++) {
      if (r.u8() !== PROGRAM_DATA)
        return null;
      const field = r.u8();
      if (field === FIELD_SLOT)
        out.slot = Number(r.u64());
      else if (field === FIELD_AUTHORITY)
        out.authority = r.u8() ? base58encode(r.take(32)) : null;
      else
        return null;
      if (r.u8() !== EQUAL)
        return null;
    }
    return r.left ? null : out;
  } catch {
    return null;
  }
}
var failedPart = (code) => code >= 6400 && code < 6416 ? code - 6400 : code >= 6001 && code < 6100 ? 0 : null;
var MAX_WAIT_SECONDS = 90 * 86400;
var MAX_NAME = 60;
var ApprovalError = class extends Error {
  name = "ApprovalError";
};
var FIELDS = /* @__PURE__ */ new Set(["v", "program", "slot", "codeHash", "authority", "rule", "approvedAt", "expiresAt", "name", "settings"]);
var RULE_FIELDS = /* @__PURE__ */ new Set(["code", "key", "waitSeconds"]);
var whole2 = (n, max = Number.MAX_SAFE_INTEGER) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= max;
function parseApproval(input2) {
  const bad = (why) => {
    throw new ApprovalError(why);
  };
  if (typeof input2 !== "object" || input2 === null || Array.isArray(input2))
    bad("an approval must be an object");
  const a = input2;
  for (const k of Object.keys(a))
    if (!FIELDS.has(k))
      bad(`unknown field "${k.slice(0, 40)}"`);
  if (a.v !== 1)
    bad("unknown approval version");
  if (!isAddress(a.program))
    bad("program is not an address");
  if (!whole2(a.slot) || a.slot === 0)
    bad("slot must be a whole number");
  if (typeof a.codeHash !== "string" || !/^[0-9a-f]{64}$/.test(a.codeHash))
    bad("codeHash must be a SHA-256 in lower case hex");
  if (a.authority !== null && !isAddress(a.authority))
    bad("authority must be an address or null");
  if (!whole2(a.approvedAt, 1e11))
    bad("approvedAt must be unix seconds");
  if (a.expiresAt !== void 0 && !whole2(a.expiresAt, 1e11))
    bad("expiresAt must be unix seconds");
  if (a.name !== void 0 && (typeof a.name !== "string" || a.name.length > MAX_NAME))
    bad(`name must be text of at most ${MAX_NAME} characters`);
  const rule = parseRule(a.rule);
  const out = {
    v: 1,
    program: a.program,
    slot: a.slot,
    codeHash: a.codeHash,
    authority: a.authority,
    rule,
    approvedAt: a.approvedAt
  };
  if (a.expiresAt !== void 0)
    out.expiresAt = a.expiresAt;
  if (a.name !== void 0)
    out.name = cleanText(a.name, MAX_NAME);
  if (a.settings !== void 0)
    try {
      out.settings = parseSettings(a.settings);
    } catch (e) {
      bad(e.message);
    }
  return out;
}
function parseRule(input2) {
  if (typeof input2 !== "object" || input2 === null || Array.isArray(input2))
    throw new ApprovalError("rule must be an object");
  const r = input2;
  for (const k of Object.keys(r))
    if (!RULE_FIELDS.has(k))
      throw new ApprovalError(`unknown field "rule.${k.slice(0, 40)}"`);
  if (r.code !== "exact" && r.code !== "wait" && r.code !== "any")
    throw new ApprovalError("rule.code must be exact, wait or any");
  if (typeof r.key !== "boolean")
    throw new ApprovalError("rule.key must be true or false");
  if (r.code === "any" && !r.key)
    throw new ApprovalError("a rule must check something: the code, the key, or both");
  if (r.code === "wait") {
    if (!whole2(r.waitSeconds, MAX_WAIT_SECONDS) || r.waitSeconds < 60)
      throw new ApprovalError("rule.waitSeconds must be between 60 seconds and 90 days");
    return { code: "wait", key: r.key, waitSeconds: r.waitSeconds };
  }
  if (r.waitSeconds !== void 0)
    throw new ApprovalError("rule.waitSeconds only belongs to the wait rule");
  return { code: r.code, key: r.key };
}
var EXACT = { code: "exact", key: false };
function makeApproval(shown, options = {}) {
  return parseApproval({
    v: 1,
    program: shown.program,
    slot: shown.slot,
    codeHash: shown.codeHash,
    authority: shown.authority,
    rule: options.rule ?? EXACT,
    approvedAt: options.now ?? Math.floor(Date.now() / 1e3),
    ...options.expiresAt !== void 0 ? { expiresAt: options.expiresAt } : {},
    ...options.name ? { name: cleanText(options.name, MAX_NAME) } : {},
    ...options.settings ? { settings: options.settings } : {}
  });
}
var FASTEST_SLOT_MS = 200;
var slotsForWait = (seconds, measuredSlotMs = FASTEST_SLOT_MS) => Math.ceil(seconds * 1e3 / Math.max(50, Math.min(FASTEST_SLOT_MS, measuredSlotMs)));
function compareApproval(a, now2, clock) {
  if (now2.program !== a.program)
    throw new Error("state belongs to another app");
  if (now2.slot === null)
    return { status: "closed" };
  if (a.expiresAt !== void 0 && (clock.time ?? Date.now() / 1e3) > a.expiresAt)
    return { status: "expired", at: a.expiresAt };
  if (a.rule.key && now2.authority !== a.authority)
    return { status: "key-moved", approved: a.authority, now: now2.authority };
  const s = a.settings ? now2.settings : void 0;
  const settings = s && (s.changes.length || s.fresh.length) ? { status: "settings", ...s } : null;
  if (now2.slot === a.slot || a.rule.code === "any")
    return settings ?? { status: "same" };
  if (a.rule.code === "wait" && now2.slot > a.slot) {
    const readyAtSlot = now2.slot + slotsForWait(a.rule.waitSeconds, clock.slotMs);
    return clock.slot >= readyAtSlot ? settings ?? { status: "accepted", slot: now2.slot } : { status: "waiting", approvedSlot: a.slot, slot: now2.slot, readyAtSlot };
  }
  return { status: "changed", approvedSlot: a.slot, slot: now2.slot };
}
function lockFor(a, state, slotMs) {
  const lock = { program: a.program };
  if (state && state.program !== a.program)
    throw new Error("state belongs to another app");
  if (a.rule.code !== "any")
    lock.slot = a.slot;
  if (a.rule.code === "wait" && state?.slot && state.slot > a.slot) {
    lock.slot = state.slot;
    lock.notBeforeSlot = state.slot + slotsForWait(a.rule.waitSeconds, slotMs);
  }
  if (a.rule.key)
    lock.authority = a.authority;
  if (a.expiresAt !== void 0)
    lock.notAfter = a.expiresAt;
  if (state?.size)
    lock.size = state.size;
  if (a.settings)
    lock.settings = checksFor(a.settings);
  return lock;
}
var COMPUTE_PER_APP = 2500;
var COMPUTE_PER_CLOCK = 1500;
var COMPUTE_PER_SETTINGS = 4e3;
var LIGHTHOUSE_LOADED_BYTES = 5e5;
var UNKNOWN_APP_BYTES = 10485760;
var MAX_COMPUTE = 14e5;
var MAX_LOADED = 67108864;
var MAX_ACCOUNTS = 64;
function lockTransaction(input2, locks, options = {}) {
  let tx;
  try {
    tx = input2 instanceof Uint8Array ? parseTransaction(input2) : input2;
  } catch (e) {
    return { ok: false, code: "unreadable", reason: e instanceof Error ? e.message : "could not read the transaction" };
  }
  if (!locks.length)
    return { ok: false, code: "nothing-to-lock" };
  for (const l of locks)
    if (!isAddress(l.program))
      return { ok: false, code: "unreadable", reason: "a lock names something that is not an app" };
  const before = serializeTransaction(tx).length;
  const merged = mergeLocks(locks);
  const wanted = merged.apps.map((l) => ({
    account: programDataAddress(l.program),
    data: programDataCheck({ ...l.slot !== void 0 ? { slot: l.slot } : {}, ...l.authority !== void 0 ? { authority: l.authority } : {} })
  }));
  if (merged.notBeforeSlot !== void 0)
    wanted.push({ account: null, data: clockSlotCheck(merged.notBeforeSlot) });
  if (merged.notAfter !== void 0)
    wanted.push({ account: null, data: clockTimeCheck(merged.notAfter) });
  const inside = /* @__PURE__ */ new Set([...tx.accounts, ...tx.lookups.flatMap((l) => [...l.writable, ...l.readonly].map((i) => options.tables?.[l.table]?.[i] ?? ""))]);
  const used = merged.settings.filter((s) => inside.has(s.account));
  for (const s of used)
    for (const data2 of accountCheck(s.spans))
      wanted.push({ account: s.account, data: data2 });
  const settings = [...new Set(used.map((s) => s.account))];
  const existing = tx.instructions.filter((i) => tx.accounts[i.program] === LIGHTHOUSE);
  const missing = wanted.filter((w) => !existing.some((i) => equalBytes2(i.data, w.data) && (w.account === null ? true : i.accounts.length === 1 && tx.accounts[i.accounts[0]] === w.account)));
  const locked = [...new Set(merged.apps.map((l) => l.program))];
  const limit = SIZE_LIMIT[tx.version];
  if (!missing.length) {
    const bytes2 = input2 instanceof Uint8Array ? input2 : serializeTransaction(tx);
    return { ok: true, transaction: bytes2, locked, settings, addedBytes: 0, size: bytes2.length, sizeLimit: limit };
  }
  if (isSigned(tx))
    return { ok: false, code: "already-signed" };
  const open = settings.reduce((t, account) => pullFromTable(t, account, options.tables ?? {}), tx);
  const next = appendReadonly(open, [LIGHTHOUSE, ...missing.flatMap((m) => m.account ? [m.account] : [])]);
  const lighthouse = next.accounts.indexOf(LIGHTHOUSE);
  next.instructions.push(...missing.map((m) => ({ program: lighthouse, accounts: m.account ? [next.accounts.indexOf(m.account)] : [], data: m.data })));
  const clocks = missing.filter((m) => m.account === null).length;
  const accountChecks = missing.filter((m) => m.account !== null && settings.includes(m.account)).length;
  const loaded = merged.apps.reduce((n, l) => n + (l.size ?? UNKNOWN_APP_BYTES) + 128, 0);
  raiseLimits(next, (missing.length - clocks - accountChecks) * COMPUTE_PER_APP + clocks * COMPUTE_PER_CLOCK + accountChecks * COMPUTE_PER_SETTINGS, loaded + LIGHTHOUSE_LOADED_BYTES);
  const total = next.accounts.length + next.lookups.reduce((n, l) => n + l.writable.length + l.readonly.length, 0);
  if (total > MAX_ACCOUNTS)
    return { ok: false, code: "too-many", what: "accounts", limit: MAX_ACCOUNTS };
  if (next.instructions.length > MAX_INSTRUCTIONS)
    return { ok: false, code: "too-many", what: "instructions", limit: MAX_INSTRUCTIONS };
  const bytes = serializeTransaction(next);
  if (bytes.length > limit)
    return { ok: false, code: "too-big", size: bytes.length, sizeLimit: limit, missingBytes: bytes.length - limit };
  return { ok: true, transaction: bytes, locked, settings, addedBytes: bytes.length - before, size: bytes.length, sizeLimit: limit };
}
function mergeLocks(locks) {
  const seen = /* @__PURE__ */ new Set();
  const apps = [];
  const settings = [];
  const checks = /* @__PURE__ */ new Set();
  let notBeforeSlot;
  let notAfter;
  for (const l of locks) {
    if (l.notBeforeSlot !== void 0)
      notBeforeSlot = Math.max(notBeforeSlot ?? 0, l.notBeforeSlot);
    if (l.notAfter !== void 0)
      notAfter = Math.min(notAfter ?? Infinity, l.notAfter);
    if (l.slot === void 0 && l.authority === void 0)
      throw new Error("a lock must check the code or the key");
    for (const s of l.settings ?? []) {
      const key = `${s.account}:${s.spans.map((x) => `${x.at}=${toHex(x.data)}`).join()}`;
      if (!checks.has(key))
        settings.push(s);
      checks.add(key);
    }
    const id = `${l.program}:${l.slot}:${l.authority}`;
    if (!seen.has(id)) {
      seen.add(id);
      apps.push(l);
    }
  }
  return { apps, settings, notBeforeSlot, notAfter };
}
function pullFromTable(tx, account, tables) {
  if (tx.accounts.includes(account))
    return tx;
  const fixed = tx.accounts.length;
  let at = fixed;
  for (const kind of ["writable", "readonly"])
    for (const [n, l] of tx.lookups.entries())
      for (const [i, index] of l[kind].entries()) {
        const old = at++;
        if (tables[l.table]?.[index] !== account)
          continue;
        const place = kind === "writable" ? fixed - tx.readonlyOthers : fixed;
        const move = (x) => x === old ? place : x >= place && x < old ? x + 1 : x;
        return {
          ...tx,
          accounts: [...tx.accounts.slice(0, place), account, ...tx.accounts.slice(place)],
          readonlyOthers: tx.readonlyOthers + (kind === "readonly" ? 1 : 0),
          instructions: tx.instructions.map((x) => ({ program: move(x.program), accounts: x.accounts.map(move), data: x.data })),
          lookups: tx.lookups.map((x, k) => k === n ? { ...x, [kind]: x[kind].filter((_, j) => j !== i) } : x).filter((x) => x.writable.length + x.readonly.length > 0)
        };
      }
  return tx;
}
function appendReadonly(tx, wanted) {
  const add2 = [...new Set(wanted)].filter((a) => !tx.accounts.includes(a));
  const old = tx.accounts.length;
  const move = (i) => i >= old ? i + add2.length : i;
  return {
    ...tx,
    accounts: [...tx.accounts, ...add2],
    readonlyOthers: tx.readonlyOthers + add2.length,
    instructions: tx.instructions.map((i) => ({ program: i.program, accounts: i.accounts.map(move), data: i.data })),
    signatures: tx.signatures.map((s) => new Uint8Array(s)),
    config: { ...tx.config }
  };
}
function raiseLimits(tx, compute, loaded) {
  if (tx.version === 1) {
    if (tx.config.computeUnitLimit !== void 0)
      tx.config.computeUnitLimit = Math.min(MAX_COMPUTE, tx.config.computeUnitLimit + compute);
    if (tx.config.loadedDataLimit !== void 0)
      tx.config.loadedDataLimit = Math.min(MAX_LOADED, tx.config.loadedDataLimit + loaded);
    return;
  }
  for (const ix of tx.instructions) {
    if (tx.accounts[ix.program] !== COMPUTE_BUDGET || ix.data.length !== 5)
      continue;
    const value = view(ix.data).getUint32(1, true);
    const next = ix.data[0] === 2 ? Math.min(MAX_COMPUTE, value + compute) : ix.data[0] === 4 ? Math.min(MAX_LOADED, value + loaded) : null;
    if (next !== null)
      ix.data = new Uint8Array([ix.data[0], ...u32le(Math.max(value, next))]);
  }
}
function convertToV1(tx, tables = {}) {
  if (tx.version === 1)
    return tx;
  if (isSigned(tx))
    return null;
  const pick = (kind) => tx.lookups.flatMap((l) => l[kind].map((i) => tables[l.table]?.[i]));
  const w = pick("writable");
  const r = pick("readonly");
  if ([...w, ...r].some((a) => !a))
    return null;
  const writableEnd = tx.accounts.length - tx.readonlyOthers;
  const order = [...tx.accounts.slice(0, writableEnd), ...w, ...tx.accounts.slice(writableEnd), ...r];
  if (order.length > MAX_ACCOUNTS || new Set(order).size !== order.length)
    return null;
  const wire = [...tx.accounts, ...w, ...r];
  const move = (i) => order.indexOf(wire[i]);
  const instructions = tx.instructions.map((i) => ({ program: move(i.program), accounts: i.accounts.map(move), data: i.data }));
  const config = {};
  let price = 0n;
  let others = 0;
  for (const i of tx.instructions) {
    if (tx.accounts[i.program] !== COMPUTE_BUDGET) {
      others++;
      continue;
    }
    const v = view(i.data);
    if (i.data[0] === 1 && i.data.length === 5)
      config.heapSize = v.getUint32(1, true);
    if (i.data[0] === 2 && i.data.length === 5)
      config.computeUnitLimit = v.getUint32(1, true);
    if (i.data[0] === 3 && i.data.length === 9)
      price = v.getBigUint64(1, true);
    if (i.data[0] === 4 && i.data.length === 5)
      config.loadedDataLimit = v.getUint32(1, true);
  }
  config.computeUnitLimit ??= Math.min(MAX_COMPUTE, others * 2e5);
  config.loadedDataLimit ??= MAX_LOADED;
  if (price)
    config.priorityFee = (price * BigInt(config.computeUnitLimit) + 999999n) / 1000000n;
  return { ...tx, version: 1, accounts: order, readonlyOthers: tx.readonlyOthers + r.length, instructions, lookups: [], config };
}
var RpcError = class extends Error {
  code;
  data;
  name = "RpcError";
  constructor(message, code, data2) {
    super(message);
    this.code = code;
    this.data = data2;
  }
};
var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
var Rpc = class {
  urls;
  next = 0;
  /** Some public nodes only take a few accounts at once. Learned from their answer. */
  most = /* @__PURE__ */ new Map();
  options;
  constructor(urls, options = {}) {
    this.urls = (Array.isArray(urls) ? urls : [urls]).filter(Boolean);
    if (!this.urls.length)
      throw new Error("a Solana node address is needed");
    this.options = { fetch: options.fetch ?? ((...a) => globalThis.fetch(...a)), minGapMs: options.minGapMs ?? 0, timeoutMs: options.timeoutMs ?? 2e4, retries: options.retries ?? 3 };
  }
  async call(method, params = []) {
    let last;
    for (const url of this.urls)
      try {
        return await this.ask(url, method, params);
      } catch (e) {
        last = e;
      }
    throw last instanceof Error ? last : new RpcError("no node answered");
  }
  async ask(url, method, params) {
    const list2 = method === "getMultipleAccounts" && Array.isArray(params[0]) ? params[0] : null;
    const most = this.most.get(url);
    if (!list2 || !most || list2.length <= most)
      try {
        return await this.once(url, method, params);
      } catch (e) {
        const n = list2 && e instanceof RpcError ? Number(/maximum of (\d{1,3}) accounts/i.exec(e.message)?.[1]) : 0;
        if (!n || n >= list2.length)
          throw e;
        this.most.set(url, n);
        return this.ask(url, method, params);
      }
    const parts = [];
    for (let i = 0; i < list2.length; i += most)
      parts.push(list2.slice(i, i + most));
    const answers = await Promise.all(parts.map((p) => this.once(url, method, [p, ...params.slice(1)])));
    return { ...answers[0], value: answers.flatMap((a) => a.value) };
  }
  async once(url, method, params) {
    let last;
    for (let attempt = 0; attempt < this.options.retries; attempt++) {
      const wait = this.next - Date.now();
      this.next = Math.max(this.next, Date.now()) + this.options.minGapMs;
      if (wait > 0)
        await sleep(wait);
      try {
        const res = await this.options.fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
          signal: AbortSignal.timeout(this.options.timeoutMs)
        });
        if (res.status === 429 || res.status >= 500) {
          last = new RpcError(`the node answered ${res.status}`, res.status);
          await sleep(Math.min(8e3, Math.max(500 * 2 ** attempt, Number(res.headers.get("retry-after") ?? 0) * 1e3)));
          continue;
        }
        if (!res.ok && !(res.headers.get("content-type") ?? "").includes("json"))
          throw new RpcError(`the node answered ${res.status}`, -res.status);
        const body = await res.json();
        if (body.error)
          throw new RpcError(String(body.error.message ?? "the node refused the request").slice(0, 300), body.error.code, body.error.data);
        if (!("result" in body))
          throw new RpcError("the node sent an unknown answer");
        return body.result;
      } catch (e) {
        last = e;
        if (e instanceof RpcError && e.code !== void 0 && e.code < 0) {
          break;
        }
        await sleep(200 * 2 ** attempt);
      }
    }
    throw last instanceof Error ? last : new RpcError("no node answered");
  }
};
var CHUNK = 100;
async function getAccounts(rpc, addresses, slice) {
  const out = [];
  for (let i = 0; i < addresses.length; i += CHUNK) {
    const part = addresses.slice(i, i + CHUNK);
    const r = await rpc.call("getMultipleAccounts", [part, { encoding: "base64", commitment: "confirmed", ...slice ? { dataSlice: slice } : {} }]);
    if (!Array.isArray(r?.value) || r.value.length !== part.length)
      throw new Error("the node sent an unknown answer");
    out.push(...r.value);
  }
  return out;
}
function kindOf(account) {
  if (!account)
    return "not-an-app";
  if (account.owner === UPGRADEABLE_LOADER)
    return account.executable ? "upgradeable" : "not-an-app";
  if (!account.executable)
    return "not-an-app";
  if ([LOADER_V1, LOADER_V2, NATIVE_LOADER].includes(account.owner))
    return "permanent";
  return "other-loader";
}
async function readStates(rpc, programs) {
  const accounts = await getAccounts(rpc, programs.map(programDataAddress), { offset: 0, length: PROGRAM_DATA_HEADER });
  return new Map(programs.map((program, i) => [program, stateFrom(program, accounts[i] ?? null)]));
}
function stateFrom(program, account) {
  const head = account?.owner === UPGRADEABLE_LOADER ? parseLoaderAccount(fromBase64(account.data[0])) : null;
  if (head?.kind !== "programData")
    return { program, slot: null, authority: null };
  return { program, slot: head.slot, authority: head.authority, ...account?.space ? { size: account.space } : {} };
}
var AppError = class extends Error {
  name = "AppError";
};
async function readCode(rpc, program) {
  if (!isAddress(program))
    throw new AppError("That is not a Solana address.");
  const r = await rpc.call("getAccountInfo", [programDataAddress(program), { encoding: "base64", commitment: "confirmed" }]);
  if (!r?.value || r.value.owner !== UPGRADEABLE_LOADER) {
    const own = await rpc.call("getAccountInfo", [program, { encoding: "base64", commitment: "confirmed", dataSlice: { offset: 0, length: 0 } }]);
    const kind = kindOf(own?.value ?? null);
    if (kind === "permanent")
      throw new AppError("No key can change this app, so there is nothing to lock.");
    if (kind === "other-loader")
      throw new AppError("This app runs on a loader that Clavis cannot lock.");
    if (kind === "upgradeable")
      throw new AppError("This app was closed.");
    throw new AppError("There is no app at this address.");
  }
  const data2 = fromBase64(r.value.data[0]);
  const head = parseLoaderAccount(data2);
  if (head?.kind !== "programData")
    throw new AppError("This app was closed.");
  const code = trimCode(data2.subarray(PROGRAM_DATA_HEADER));
  return { program, slot: head.slot, authority: head.authority, codeHash: hashCode(code), code: new Uint8Array(code), size: data2.length };
}
async function readCodeFromTwo(first, second, program) {
  const [a, b] = await Promise.all([readCode(first, program), readStates(second, [program])]);
  const other = b.get(program);
  if (other?.slot !== a.slot || other.authority !== a.authority)
    throw new AppError("Two Solana nodes gave different answers about this app. It may have changed a moment ago. Try again.");
  return a;
}
async function loadTables(rpc, tx) {
  const names = [...new Set(tx.lookups.map((l) => l.table))];
  if (!names.length)
    return {};
  const accounts = await getAccounts(rpc, names);
  const out = {};
  names.forEach((name, i) => {
    const raw = accounts[i];
    if (!raw)
      return;
    const data2 = fromBase64(raw.data[0]);
    if (data2.length < 56 || view(data2).getUint32(0, true) !== 1)
      return;
    const list2 = [];
    for (let at = 56; at + 32 <= data2.length; at += 32)
      list2.push(base58encode(data2.subarray(at, at + 32)));
    out[name] = list2;
  });
  return out;
}
async function look(rpc, tx, tables) {
  const { accounts, missingTables } = allAccounts(tx, tables);
  if (missingTables.length)
    throw new AppError("A lookup table of this transaction could not be read.");
  const direct = new Set(tx.instructions.map((i) => accounts[i.program]));
  const list2 = [...new Set(accounts)];
  const infos = await getAccounts(rpc, list2, { offset: 0, length: 8 });
  const apps = list2.flatMap((program, i) => {
    const kind = kindOf(infos[i] ?? null);
    return kind === "not-an-app" ? [] : [{ program, kind, direct: direct.has(program) }];
  });
  const starts = list2.flatMap((address, i) => infos[i] ? [{ address, owner: infos[i].owner, tag: tagOf(fromBase64(infos[i].data[0])) }] : []);
  return { apps, starts };
}
async function checkTransaction(rpc, tx, approvals, options = {}) {
  const tables = await loadTables(rpc, tx);
  const listed = new Set(allAccounts(tx, tables).accounts);
  const mine = approvals.filter((a) => listed.has(a.program));
  const { apps: reachable, starts } = await look(rpc, tx, tables);
  for (const a of mine)
    if (!reachable.some((r) => r.program === a.program && r.kind === "upgradeable")) {
      const i = reachable.findIndex((r) => r.program === a.program);
      const entry = { program: a.program, kind: "upgradeable", direct: i >= 0 ? reachable[i].direct : false };
      if (i >= 0)
        reachable[i] = entry;
      else
        reachable.push(entry);
    }
  const upgradeable = reachable.filter((r) => r.kind === "upgradeable").map((r) => r.program);
  const [states, slot, settings] = await Promise.all([readStates(rpc, upgradeable), rpc.call("getSlot", [{ commitment: "confirmed" }]), compareAllSettings(rpc, mine, listed)]);
  const clock = { slot, ...options.time !== void 0 ? { time: options.time } : {}, ...options.slotMs !== void 0 ? { slotMs: options.slotMs } : {} };
  const apps = reachable.flatMap((r) => {
    const state = states.get(r.program);
    const own = mine.filter((a) => a.program === r.program);
    if (!own.length)
      return [{ ...r, ...state?.slot && state.authority === null ? { kind: "permanent" } : {}, ...state ? { state } : {} }];
    return own.map((approval) => {
      const found = settings.get(approval);
      const types = approval.settings?.types ?? [];
      const known = new Set(approval.settings?.accounts.map((a) => a.address));
      const fresh = starts.flatMap((s) => s.owner === r.program && !known.has(s.address) ? types.filter((t) => t.tag === s.tag).map((t) => ({ account: s.address, of: t.name })) : []);
      const full = { ...state, ...found ? { settings: { changes: found.changes, fresh } } : {} };
      return { ...r, state: full, approval, status: compareApproval(approval, full, clock) };
    });
  });
  return {
    apps,
    tables,
    approvals: mine,
    unapproved: apps.filter((a) => a.kind === "upgradeable" && !a.approval).map((a) => a.program),
    stopped: apps.filter((a) => a.status && a.status.status !== "same" && a.status.status !== "accepted"),
    slot
  };
}
async function compareAllSettings(rpc, approvals, only2) {
  const out = /* @__PURE__ */ new Map();
  const wanted = approvals.flatMap((a) => a.settings ? a.settings.accounts.filter((s) => !only2 || only2.has(s.address)).map((s) => ({ approval: a, account: s, type: a.settings.types[s.type] })) : []);
  for (const a of approvals)
    if (a.settings)
      out.set(a, { changes: [], fresh: [] });
  if (!wanted.length)
    return out;
  const now2 = await getAccounts(rpc, wanted.map((w) => w.account.address));
  wanted.forEach((w, i) => {
    const raw = now2[i];
    const spans = raw && raw.owner === w.approval.program ? readSpans(w.type, fromBase64(raw.data[0])) : null;
    out.get(w.approval).changes.push(...compareSettings(w.type, w.account.address, fromBase64(w.account.data), spans));
  });
  return out;
}
async function readSettings(rpc, program, map) {
  const types = map.types.map(parseSettingsType);
  const list2 = map.accounts.filter((a) => isAddress(a.address) && types[a.type]).slice(0, MAX_SETTING_ACCOUNTS);
  if (!list2.length)
    return null;
  const now2 = await getAccounts(rpc, list2.map((a) => a.address));
  const accounts = list2.flatMap((a, i) => {
    const raw = now2[i];
    if (!raw || raw.owner !== program)
      return [];
    const bytes = fromBase64(raw.data[0]);
    const data2 = hasTag(types[a.type], bytes) ? copyOf(types[a.type], bytes) : null;
    return data2 === null ? [] : [{ address: a.address, type: a.type, data: data2 }];
  });
  return accounts.length ? { types, accounts } : null;
}
async function measureSlotMs(rpc) {
  try {
    const list2 = await rpc.call("getRecentPerformanceSamples", [10]);
    const slots = list2.reduce((n, s) => n + s.numSlots, 0);
    return slots ? list2.reduce((n, s) => n + s.samplePeriodSecs, 0) * 1e3 / slots : void 0;
  } catch {
    return void 0;
  }
}
function readStop(error, tx, locks) {
  const e = error?.InstructionError;
  if (!Array.isArray(e) || typeof e[1] !== "object" || e[1] === null)
    return null;
  const code = e[1].Custom;
  const ix = tx.instructions[e[0]];
  const part = code === void 0 ? null : failedPart(code);
  if (!ix || part === null || tx.accounts[ix.program] !== LIGHTHOUSE)
    return null;
  const check2 = decodeCheck(ix.data);
  if (!check2)
    return null;
  if (check2.kind === "clockSlot")
    return { program: null, reason: "wait" };
  if (check2.kind === "clockTime")
    return { program: null, reason: "time-limit" };
  const account = tx.accounts[ix.accounts[0] ?? -1];
  if (check2.kind === "account") {
    const app = locks.find((l) => l.settings?.some((s) => s.account === account));
    return app ? { program: app.program, reason: "settings", account } : null;
  }
  const lock = locks.find((l) => programDataAddress(l.program) === account);
  return { program: lock?.program ?? null, reason: check2.slot === void 0 || part === 1 ? "key" : "code" };
}
function canonical(value) {
  if (value === null || typeof value === "boolean")
    return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value))
      throw new Error("only whole numbers are allowed");
    return String(value);
  }
  if (typeof value === "string")
    return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object") {
    const o = value;
    return `{${Object.keys(o).filter((k) => o[k] !== void 0).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  }
  throw new Error("this value cannot be written");
}
var TEAM_MAX_MEMBERS = 50;
var TEAM_MAX_APPROVALS = 200;
var TeamError = class extends Error {
  name = "TeamError";
};
var teamId = (first) => sha256hex(canonical({ ...first, team: "" }));
var revisionHash = (body) => sha256hex(canonical(body));
function teamMessage(body) {
  return [
    "Clavis team lock",
    `List: ${body.name}`,
    `Id: ${body.team}`,
    `Revision: ${body.seq}${body.closed ? " (closes the list)" : ""}`,
    `Apps: ${body.approvals.length}`,
    `Members: ${body.members.length}`,
    `Content: ${revisionHash(body)}`
  ].join("\n");
}
var BODY = /* @__PURE__ */ new Set(["v", "team", "seq", "prev", "name", "members", "approvals", "at", "closed", "signer"]);
function parseTeamBody(input2) {
  const bad = (why) => {
    throw new TeamError(why);
  };
  if (typeof input2 !== "object" || input2 === null || Array.isArray(input2))
    bad("a revision must be an object");
  const b = input2;
  for (const k of Object.keys(b))
    if (!BODY.has(k))
      bad(`unknown field "${k.slice(0, 40)}"`);
  if (b.v !== 1)
    bad("unknown version");
  if (typeof b.team !== "string" || !/^[0-9a-f]{64}$/.test(b.team))
    bad("the list id is broken");
  if (typeof b.seq !== "number" || !Number.isSafeInteger(b.seq) || b.seq < 0)
    bad("the revision number is broken");
  if (typeof b.prev !== "string" || !/^([0-9a-f]{64})?$/.test(b.prev))
    bad("the link to the revision before is broken");
  if (typeof b.name !== "string" || !b.name || cleanText(b.name, 60) !== b.name)
    bad("the name must be 1 to 60 plain characters");
  if (!Array.isArray(b.members) || b.members.length < 1 || b.members.length > TEAM_MAX_MEMBERS || !b.members.every(isAddress))
    bad(`a list has 1 to ${TEAM_MAX_MEMBERS} members`);
  if (new Set(b.members).size !== b.members.length)
    bad("a member is listed twice");
  if (!Array.isArray(b.approvals) || b.approvals.length > TEAM_MAX_APPROVALS)
    bad(`a list holds at most ${TEAM_MAX_APPROVALS} apps`);
  const approvals = b.approvals.map(parseApproval);
  if (new Set(approvals.map((a) => a.program)).size !== approvals.length)
    bad("an app is listed twice");
  if (typeof b.at !== "number" || !Number.isSafeInteger(b.at) || b.at < 0)
    bad("the time is broken");
  if (b.closed !== void 0 && b.closed !== true)
    bad("closed can only be true");
  if (!isAddress(b.signer))
    bad("the signer is not an address");
  return { ...b, approvals };
}
function verifySignature(message, signature, address) {
  try {
    const sig = fromBase64(signature);
    return sig.length === 64 && ed25519.verify(sig, new TextEncoder().encode(message), addressBytes(address), { zip215: false });
  } catch {
    return false;
  }
}
function verifyStep(before, next, team) {
  const body = parseTeamBody(next.body);
  if (body.team !== team)
    throw new TeamError("this revision belongs to another list");
  if (!before) {
    if (body.seq !== 0 || body.prev !== "")
      throw new TeamError("the first revision is missing");
    if (teamId(body) !== team)
      throw new TeamError("the first revision does not match the list id");
    if (!body.members.includes(body.signer))
      throw new TeamError("the first revision was not signed by a member");
  } else {
    if (before.closed)
      throw new TeamError("this list is closed");
    if (body.seq !== before.seq + 1 || body.prev !== revisionHash(before))
      throw new TeamError("a revision is missing or was replaced");
    if (!before.members.includes(body.signer))
      throw new TeamError("a revision was signed by somebody who is not a member");
  }
  if (!verifySignature(teamMessage(body), next.signature, body.signer))
    throw new TeamError("a signature is not valid");
  return body;
}
function verifyTeam(team, chain, pin) {
  if (!/^[0-9a-f]{64}$/.test(team))
    throw new TeamError("that is not a list id");
  if (!Array.isArray(chain) || !chain.length)
    throw new TeamError("the list is empty");
  if (pin && pin.team !== team)
    throw new TeamError("the remembered revision belongs to another list");
  let body = null;
  let pinSeen = !pin;
  for (const step of chain) {
    body = verifyStep(body, step, team);
    if (pin && body.seq === pin.seq) {
      if (revisionHash(body) !== pin.hash)
        throw new TeamError("the list was replaced by a different one");
      pinSeen = true;
    }
  }
  if (!pinSeen)
    throw new TeamError("the server sent an older version of this list than you have already seen");
  return { body, pin: { team, seq: body.seq, hash: revisionHash(body) } };
}
var LockFileError = class extends Error {
  name = "LockFileError";
};
function parseLockFile(text) {
  if (text.length > 2e6)
    throw new LockFileError("the file is too large");
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new LockFileError("the file is not valid JSON");
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new LockFileError("the file must hold an object");
  const o = raw;
  for (const k of Object.keys(o))
    if (k !== "clavis" && k !== "apps")
      throw new LockFileError(`unknown field "${k.slice(0, 40)}"`);
  if (o.clavis !== 1)
    throw new LockFileError("unknown file version");
  if (!Array.isArray(o.apps))
    throw new LockFileError('"apps" must be a list');
  const apps = o.apps.map((a, i) => {
    try {
      return parseApproval(a);
    } catch (e) {
      throw new LockFileError(`app ${i + 1}: ${e.message}`);
    }
  });
  const seen = /* @__PURE__ */ new Set();
  for (const a of apps) {
    if (seen.has(a.program))
      throw new LockFileError(`${a.program} is listed twice`);
    seen.add(a.program);
  }
  return { apps };
}
function compareLockFiles(before, after) {
  const out = [];
  const old = new Map(before.apps.map((a) => [a.program, a]));
  const now2 = new Map(after.apps.map((a) => [a.program, a]));
  for (const program of [.../* @__PURE__ */ new Set([...old.keys(), ...now2.keys()])].sort()) {
    const a = old.get(program);
    const b = now2.get(program);
    const base = { program, ...(b ?? a)?.name ? { name: (b ?? a).name } : {}, ...a ? { before: a } : {}, ...b ? { after: b } : {} };
    if (!a)
      out.push({ ...base, kind: "added" });
    else if (!b)
      out.push({ ...base, kind: "removed" });
    else {
      if (a.slot !== b.slot || a.codeHash !== b.codeHash)
        out.push({ ...base, kind: "version" });
      if (a.authority !== b.authority)
        out.push({ ...base, kind: "key" });
      if (JSON.stringify(a.rule) !== JSON.stringify(b.rule))
        out.push({ ...base, kind: "rule" });
      if (a.expiresAt !== b.expiresAt)
        out.push({ ...base, kind: "time-limit" });
      if (JSON.stringify(a.settings) !== JSON.stringify(b.settings))
        out.push({ ...base, kind: "settings" });
      if (a.name !== b.name || a.approvedAt !== b.approvedAt)
        out.push({ ...base, kind: "label" });
    }
  }
  return out;
}
var API_ADDRESS = "https://api.clavislock.app";
var SITE_ADDRESS = "https://clavislock.app";
var PUBLIC_NODES = ["https://api.mainnet-beta.solana.com", "https://solana-rpc.publicnode.com"];
function defaultNodes(api = API_ADDRESS) {
  const g = globalThis;
  const page = !g.process?.versions?.node && ("document" in g || "importScripts" in g);
  return page ? [PUBLIC_NODES[1], `${api.replace(/\/+$/, "")}/v1/node`] : PUBLIC_NODES;
}
new TextEncoder();

// ../packages/sdk/dist/chunk-7WGFOVUO.js
var ApiError = class extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
  status;
  code;
  name = "ApiError";
};
var as = (pass) => pass ? { headers: { "x-clavis-holder": pass } } : {};
var ClavisApi = class {
  constructor(address = API_ADDRESS, doFetch = (...a) => globalThis.fetch(...a)) {
    this.doFetch = doFetch;
    this.address = address.replace(/\/+$/, "");
  }
  doFetch;
  address;
  async get(path, init = {}) {
    let res;
    try {
      res = await this.doFetch(this.address + path, { signal: AbortSignal.timeout(3e4), ...init });
    } catch (e) {
      throw new ApiError(`The Clavis API at ${this.address} did not answer. ${e instanceof Error ? e.message : ""}`.trim(), 0, "no-answer");
    }
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(body?.error?.message ?? `The Clavis API answered ${res.status}.`, res.status, body?.error?.code ?? "failed");
    return body;
  }
  status = () => this.get("/v1/status");
  app = (program) => this.get(`/v1/apps/${encodeURIComponent(program)}`);
  /** Where the settings of an app are, and what the engine read there last. */
  settings = (program) => this.get(`/v1/apps/${encodeURIComponent(program)}/settings`);
  apps = async (programs) => {
    const out = [];
    for (let i = 0; i < programs.length; i += 100) out.push(...(await this.get(`/v1/apps?ids=${programs.slice(i, i + 100).map(encodeURIComponent).join(",")}`)).apps);
    return out;
  };
  popular = async (limit = 24) => (await this.get(`/v1/apps?limit=${limit}`)).apps;
  /** Apps that many others are built on. */
  bases = async (limit = 24) => (await this.get(`/v1/bases?limit=${limit}`)).apps;
  search = async (text) => (await this.get(`/v1/search?q=${encodeURIComponent(text)}`)).apps;
  change = (id) => this.get(`/v1/changes/${Math.trunc(id)}`);
  uploads = async (query = {}) => (await this.get(`/v1/uploads?used=${query.used ? 1 : 0}&limit=${query.limit ?? 30}`)).uploads;
  feed(q = {}) {
    const p = new URLSearchParams();
    if (q.kinds?.length) p.set("kinds", q.kinds.join(","));
    if (q.level) p.set("level", q.level);
    if (q.apps?.length) p.set("apps", q.apps.join(","));
    if (q.used) p.set("used", "1");
    if (q.compared) p.set("compared", "1");
    if (q.since) p.set("since", String(q.since));
    if (q.before) p.set("before", q.before);
    if (q.limit) p.set("limit", String(q.limit));
    return this.get(`/v1/feed?${p}`);
  }
  /** What is different between two versions. Waits while the engine still has to read one of them, up to `waitSeconds`. */
  async compare(program, from, to, waitSeconds = 0) {
    const end = Date.now() + waitSeconds * 1e3;
    for (; ; ) {
      const r = await this.get(`/v1/apps/${encodeURIComponent(program)}/compare?from=${from}${to ? `&to=${to}` : ""}`);
      if (!("working" in r)) return r;
      if (Date.now() > end) return null;
      await new Promise((done) => setTimeout(done, 3e3));
    }
  }
  team = async (id) => (await this.get(`/v1/teams/${encodeURIComponent(id)}`)).revisions;
  addRevision = (id, revision) => this.get(`/v1/teams/${encodeURIComponent(id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(revision) });
  /** The closed list one person shares between devices. Nobody without its code can open it, see `SyncKey`. */
  readSync = (id, after = 0) => this.get(`/v1/sync/${encodeURIComponent(id)}${after ? `?after=${after}` : ""}`).catch((e) => {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  });
  /** false: another device saved first. */
  saveSync = (id, box) => this.get(`/v1/sync/${encodeURIComponent(id)}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(box) }).then(
    () => true,
    (e) => {
      if (e instanceof ApiError && e.status === 409) return false;
      throw e;
    }
  );
  // ---- for people who hold the token ----
  /** The four levels, the last count of votes and the wall. */
  levels = () => this.get("/v1/levels");
  /** New apps from keys of teams people know. A day behind, and live with the pass of a Gate or Keystone holder. */
  radar = (pass) => this.get("/v1/radar", as(pass));
  /** Moves of upgrade keys, and team wallets that changed their rules. */
  keys = (pass) => this.get("/v1/keys", as(pass));
  card = (id) => this.get(`/v1/cards/${encodeURIComponent(id)}`);
  /** Everything a holder sees about their own level. The pass comes from signing in on the site and lasts for a day. */
  holder = (pass) => this.get("/v1/holder", as(pass));
  holderWallet = (pass, address) => this.get(`/v1/holder/wallets/${encodeURIComponent(address)}`, as(pass));
  holderTests = (pass) => this.get("/v1/holder/tests", as(pass));
  holderReport = (pass, id) => this.get(`/v1/holder/reports/${Math.trunc(id)}`, as(pass));
  /** The radar and the key watch the moment something happens, for Keystone holders. Returns a function that stops it. */
  followRadar(options) {
    return this.listen("/v1/holder/stream", { ...options, headers: { "x-clavis-holder": options.pass } }, (name, data2) => {
      if (name === "radar") options.onRadar?.(data2);
      if (name === "keys") options.onKeys?.(data2);
    });
  }
  /** Tells you about every change as it happens, and connects again when the line drops. Returns a function that stops it. */
  follow(options) {
    const path = `/v1/stream${options.apps?.length ? `?apps=${options.apps.join(",")}` : ""}`;
    return this.listen(path, options, (name, data2) => {
      if (name === "seen" || name === "ready") options.onEvent(data2, name);
    });
  }
  listen(path, options, take) {
    const stop = new AbortController();
    options.signal?.addEventListener("abort", () => stop.abort());
    void (async () => {
      let wait = 1e3;
      while (!stop.signal.aborted) {
        try {
          const res = await this.doFetch(this.address + path, { signal: stop.signal, headers: { accept: "text/event-stream", ...options.headers } });
          if (!res.ok || !res.body) throw new ApiError(`The live feed answered ${res.status}.`, res.status, "failed");
          wait = 1e3;
          options.onOpen?.();
          const reader = res.body.getReader();
          const text = new TextDecoder();
          let rest = "";
          for (; ; ) {
            const { done, value } = await reader.read();
            if (done) break;
            rest += text.decode(value, { stream: true });
            const parts = rest.split("\n\n");
            rest = parts.pop();
            for (const part of parts) {
              const name = /^event: (\w+)$/m.exec(part)?.[1];
              const data2 = /^data: (.*)$/m.exec(part)?.[1];
              if (name && data2) take(name, JSON.parse(data2));
            }
          }
        } catch (e) {
          if (stop.signal.aborted) return;
          options.onError?.(e instanceof Error ? e : new Error(String(e)));
        }
        await new Promise((done) => setTimeout(done, wait));
        wait = Math.min(3e4, wait * 2);
      }
    })();
    return () => stop.abort();
  }
};
var isWire = (t) => t?.messageBytes instanceof Uint8Array && typeof t.signatures === "object" && t.signatures !== null;
function openTransaction(tx) {
  if (tx instanceof Uint8Array) return { bytes: new Uint8Array(tx), back: (b) => b };
  if (isWire(tx)) {
    const message = Uint8Array.from(tx.messageBytes);
    const signers = Object.keys(tx.signatures);
    const given = signers.map((s) => tx.signatures[s] instanceof Uint8Array ? tx.signatures[s] : new Uint8Array(64));
    const v1 = message[0] === 129;
    const bytes = v1 ? concat(message, ...given) : concat(new Uint8Array([signers.length]), ...given, message);
    return {
      bytes,
      back(b) {
        const same = b.length === bytes.length && b.every((x, i) => x === bytes[i]);
        if (same) return tx;
        const cut = 64 * signers.length;
        const next = (b[0] & 128) !== 0 ? b.slice(0, b.length - cut) : b.slice(1 + cut);
        return Object.freeze({ ...tx, messageBytes: next, signatures: Object.freeze(Object.fromEntries(signers.map((s) => [s, null]))) });
      }
    };
  }
  if (typeof tx?.serialize === "function") {
    const kind = tx.constructor;
    const legacy = typeof kind?.from === "function" && typeof kind?.deserialize !== "function";
    const bytes = new Uint8Array(legacy ? tx.serialize({ requireAllSignatures: false, verifySignatures: false }) : tx.serialize());
    return {
      bytes,
      back(b) {
        const next = legacy ? kind.from(b) : kind.deserialize(b);
        if (legacy && tx.lastValidBlockHeight !== void 0) next.lastValidBlockHeight = tx.lastValidBlockHeight;
        return next;
      }
    };
  }
  throw new TypeError("This is not a Solana transaction. Give the bytes, a web3.js transaction or a compiled kit transaction.");
}
function memoryStore(approvals = []) {
  let list2 = approvals.map(parseApproval);
  return { read: () => list2, write: (next) => void (list2 = next) };
}
var short = (a) => `${a.slice(0, 4)}...${a.slice(-4)}`;
var MESSAGE = {
  "already-signed": "Somebody signed this transaction already, so nothing can be added to it.",
  "nothing-to-lock": "No app in this transaction can be changed, or none of them is approved, so there is nothing to lock."
};
function describeSetting(c) {
  if (!c.name) return c.to === null ? `${c.of} is gone` : `${c.of} is different`;
  const say = (v) => c.type === "pubkey" && v && v.length > 20 && !settingText(c, v).includes(" ") && settingText(c, v) !== "nobody" ? short(v) : settingText(c, v);
  return `${settingLabel(c.name)} was ${say(c.from)}, now ${say(c.to)}`;
}
function describeStatus(s) {
  switch (s.status) {
    case "same":
      return "The code is the one you approved.";
    case "accepted":
      return "The code is newer, and has been live as long as you asked for.";
    case "changed":
      return "The code changed since you approved it.";
    case "waiting":
      return "The code changed, and has not been live as long as you asked for.";
    case "key-moved":
      return s.now === null ? "The upgrade key was removed since you approved the app." : "The upgrade key moved since you approved the app.";
    case "expired":
      return "Your approval has run out.";
    case "settings":
      return s.changes.length ? `A setting changed since you approved it: ${s.changes.slice(0, 3).map(describeSetting).join("; ")}${s.changes.length > 3 ? ` and ${s.changes.length - 3} more` : ""}.` : "This transaction uses settings of the app that you have not approved.";
    case "closed":
      return "The app was closed.";
  }
}
var Clavis = class {
  rpc;
  api;
  store;
  nodes;
  teams;
  pins = /* @__PURE__ */ new Map();
  slotMs = null;
  fetch;
  constructor(options = {}) {
    const env = globalThis.process?.env ?? {};
    const named = options.node ? [options.node].flat() : (env.CLAVIS_NODE ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    this.fetch = options.fetch;
    this.api = options.api instanceof ClavisApi ? options.api : new ClavisApi(options.api ?? (env.CLAVIS_API || void 0), options.fetch);
    this.nodes = named.length ? named : defaultNodes(this.api.address);
    this.rpc = new Rpc(this.nodes, options.fetch ? { fetch: options.fetch } : {});
    this.store = options.store ?? memoryStore();
    this.teams = options.teams ?? [];
  }
  /** Reads the code an app runs right now and hashes it. With two or more nodes, a second one has to agree on the version and the key. */
  look(program) {
    const more = this.fetch ? { fetch: this.fetch } : {};
    return this.nodes.length > 1 ? readCodeFromTwo(new Rpc(this.nodes[0], more), new Rpc(this.nodes[1], more), program) : readCode(this.rpc, program);
  }
  async approvals() {
    return (await this.store.read()).map(parseApproval);
  }
  /**
   * Approves an app as it is right now. Call this only after a person has said yes.
   * Pass what they were shown as `seen`. If the app changed since then, this fails.
   * With `settings: true` its fees, limits, admin keys and price feeds are approved too, where they can be read. Left out, an app whose
   * settings were approved before keeps that.
   */
  async approve(program, options = {}) {
    const app = await this.look(program);
    if (options.seen && (options.seen.slot !== app.slot || options.seen.codeHash !== app.codeHash)) throw new Error("The app changed after it was shown. Look at it again before you approve it.");
    const { settings, ...rest } = options;
    const had = (await this.approvals()).find((a) => a.program === program)?.settings;
    const approval = makeApproval(app, { ...rest, settings: settings === true || settings === void 0 && had ? await this.settings(program) : settings || null });
    await this.store.write([...(await this.approvals()).filter((a) => a.program !== program), approval]);
    return approval;
  }
  /**
   * The settings of an app as they are right now, ready for an approval. The engine says where they are, the values come from your
   * node. null when the app has none that can be read. Fails when the engine does not answer, or when it
   * is still reading an app it never saw after `waitSeconds`.
   */
  async settings(program, options = {}) {
    const end = Date.now() + (options.waitSeconds ?? 20) * 1e3;
    for (; ; ) {
      const map = await this.api.settings(program);
      if (map.state === "ready") return readSettings(this.rpc, program, map);
      if (map.state === "none") return null;
      if (Date.now() + 2e3 > end) throw new Error("The settings of this app are still being read. Try again in a minute.");
      await new Promise((r) => setTimeout(r, 2e3));
    }
  }
  async remove(program) {
    const list2 = await this.approvals();
    const next = list2.filter((a) => a.program !== program);
    if (next.length === list2.length) return false;
    await this.store.write(next);
    return true;
  }
  /** Approvals of the team locks, checked from their first signature on. */
  async teamApprovals() {
    const out = [];
    for (const id of this.teams) {
      const { body, pin } = verifyTeam(id, await this.api.team(id), this.pins.get(id));
      this.pins.set(id, pin);
      if (body.closed) throw new Error(`The team lock "${body.name}" was closed by a member.`);
      out.push(...body.approvals);
    }
    return out;
  }
  async all() {
    return [...await this.approvals(), ...await this.teamApprovals()];
  }
  async speed(approvals) {
    if (!approvals.some((a) => a.rule.code === "wait")) return void 0;
    if (!this.slotMs || Date.now() - this.slotMs.at > 6e5) this.slotMs = { at: Date.now(), value: await measureSlotMs(this.rpc) };
    return this.slotMs.value;
  }
  /** Compares every approval with the chain. */
  async check() {
    const list2 = await this.all();
    if (!list2.length) return [];
    const [states, slot, slotMs, settings] = await Promise.all([readStates(this.rpc, [...new Set(list2.map((a) => a.program))]), this.rpc.call("getSlot", [{ commitment: "confirmed" }]), this.speed(list2), compareAllSettings(this.rpc, list2)]);
    return list2.map((approval) => {
      const found = settings.get(approval);
      const state = { ...states.get(approval.program), ...found ? { settings: found } : {} };
      const status = compareApproval(approval, state, { slot, ...slotMs ? { slotMs } : {} });
      return { approval, state, status, message: describeStatus(status) };
    });
  }
  /** Lists every app a transaction can reach and compares them with the approvals. Changes nothing. */
  async inspect(transaction) {
    const list2 = await this.all();
    const slotMs = await this.speed(list2);
    return checkTransaction(this.rpc, parseTransaction(openTransaction(transaction).bytes), list2, slotMs ? { slotMs } : {});
  }
  /**
   * Adds the lock to a transaction that is not signed yet. The answer is either a transaction with every check in it, in the
   * form you gave, or a reason why not. There is no half locked transaction.
   */
  async lock(transaction, options = {}) {
    let opened, tx;
    try {
      opened = openTransaction(transaction);
      tx = parseTransaction(opened.bytes);
    } catch (e) {
      return { ok: false, code: "unreadable", message: `This transaction could not be read: ${e instanceof Error ? e.message : "unknown form"}.`, report: null };
    }
    const list2 = await this.all();
    const slotMs = await this.speed(list2);
    const report = await checkTransaction(this.rpc, tx, list2, slotMs ? { slotMs } : {});
    if (report.stopped.length)
      return { ok: false, code: "changed", apps: report.stopped, message: report.stopped.map((a) => `${a.approval.name ?? short(a.program)}: ${describeStatus(a.status)}`).join(" "), report };
    if (report.unapproved.length && options.unapproved !== "allow")
      return { ok: false, code: "not-approved", apps: report.unapproved, message: `Not approved: ${report.unapproved.map(short).join(", ")}.`, report };
    const locks = report.apps.flatMap((a) => a.approval ? [lockFor(a.approval, a.state, slotMs)] : []);
    let r = lockTransaction(opened.bytes, locks, { tables: report.tables });
    if (!r.ok && r.code === "too-big" && options.allowV1) {
      const wider = convertToV1(tx, report.tables);
      if (wider) r = lockTransaction(wider, locks);
    }
    let leftOut = false;
    if (!r.ok && (r.code === "too-big" || r.code === "too-many") && options.settings === "code-only" && locks.some((l) => l.settings)) {
      const code = lockTransaction(opened.bytes, locks.map(({ settings: _, ...l }) => l), { tables: report.tables });
      if (code.ok) {
        r = code;
        leftOut = true;
      }
    }
    if (r.ok) return { ok: true, transaction: opened.back(r.transaction), locked: r.locked, notLocked: report.unapproved, settings: { locked: r.settings, leftOut }, addedBytes: r.addedBytes, size: r.size, sizeLimit: r.sizeLimit, report };
    const message = r.code === "too-big" ? `The lock needs ${r.missingBytes} bytes more than this transaction has room for.` : r.code === "too-many" ? `The lock would need more than ${r.limit} ${r.what}.` : r.code === "unreadable" ? `This transaction could not be read: ${r.reason}.` : MESSAGE[r.code];
    return { ok: false, code: r.code, message, report };
  }
  /** After a transaction failed: was it the lock, and which rule? Any other failure gives null. */
  async whyStopped(error, transaction) {
    const list2 = await this.all();
    const tx = parseTransaction(openTransaction(transaction).bytes);
    const stop = readStop(error, tx, list2.map((a) => lockFor(a)));
    if (!stop) return null;
    const name = stop.program ? list2.find((a) => a.program === stop.program)?.name ?? short(stop.program) : "an app";
    const text = { code: `The lock stopped this transaction. ${name} runs other code than you approved.`, settings: `The lock stopped this transaction. A setting of ${name} is not the one you approved.`, key: `The lock stopped this transaction. The upgrade key of ${name} is not the one you approved.`, wait: "The lock stopped this transaction. The new code has not been live as long as you asked for.", "time-limit": "The lock stopped this transaction. An approval has run out." };
    return { ...stop, message: text[stop.reason] };
  }
};

// src/check.ts
var plain = (t) => t.replace(/[^\p{L}\p{N} .,_-]/gu, (c) => `&#${c.codePointAt(0)};`);
var label = (a) => a.name ? `${plain(a.name)}<br><code>${a.program}</code>` : `<code>${a.program}</code>`;
var day = (t) => new Date(t * 1e3).toISOString().slice(0, 10);
var holder = (a) => a === null ? "nobody" : `<code>${a}</code>`;
function changeLine(c) {
  const b = c.before;
  const a = c.after;
  switch (c.kind) {
    case "added":
      return `New approval, deploy slot ${a.slot}, key held by ${holder(a.authority)}, settings: ${settingsLine(a)}`;
    case "removed":
      return `Approval removed, it was deploy slot ${b.slot}`;
    case "version":
      return `Approved version: slot ${b.slot} becomes ${a.slot}<br>code <code>${b.codeHash.slice(0, 16)}</code> becomes <code>${a.codeHash.slice(0, 16)}</code>`;
    case "key":
      return `Approved upgrade key: ${holder(b.authority)} becomes ${holder(a.authority)}`;
    case "rule":
      return `Rule: ${ruleText(b)} becomes ${ruleText(a)}`;
    case "settings":
      return `Approved settings: ${settingsLine(b)} become ${settingsLine(a)}`;
    case "time-limit":
      return `Time limit: ${b.expiresAt ? day(b.expiresAt) : "none"} becomes ${a.expiresAt ? day(a.expiresAt) : "none"}`;
    case "label":
      return "Name or approval date";
  }
}
var settingsLine = (a) => {
  const n = a.settings?.accounts.reduce((sum, x) => sum + a.settings.types[x.type].fields.length, 0) ?? 0;
  return n ? `${n} ${n === 1 ? "value" : "values"} in ${a.settings.accounts.length} ${a.settings.accounts.length === 1 ? "account" : "accounts"}` : "none";
};
var ruleText = (a) => `${a.rule.code === "exact" ? "only this version" : a.rule.code === "wait" ? `newer code after ${a.rule.waitSeconds} seconds` : "any version"}${a.rule.key ? ", same key" : ""}`;
async function check(input2, fetcher) {
  const out = { ok: false, failed: true, changedApps: [], changes: [], notes: [], summary: "" };
  const stop = (message) => {
    out.notes.push({ level: "error", title: "clavis.lock", message });
    out.summary = `## Clavis

${plain(message)}
`;
    return out;
  };
  if (input2.now === null) return stop(`There is no ${input2.file} in this repository. Make one with: npx clavis-sdk approve <app>`);
  let file;
  try {
    file = parseLockFile(input2.now);
  } catch (e) {
    return stop(`${input2.file} cannot be used: ${e.message}`);
  }
  let old = null;
  if (input2.before !== void 0)
    try {
      old = input2.before === null ? { apps: [] } : parseLockFile(input2.before);
    } catch {
      old = { apps: [] };
    }
  if (old) out.changes = compareLockFiles(old, file);
  const clavis = new Clavis({ store: memoryStore(file.apps), ...input2.node?.length ? { node: input2.node } : {}, ...input2.api ? { api: input2.api } : {}, ...{} });
  const states = await clavis.check();
  const lines = input2.now.split("\n");
  const lineOf = (program) => lines.findIndex((l) => l.includes(program)) + 1 || void 0;
  const bad = states.filter((s) => s.status.status !== "same" && s.status.status !== "accepted");
  out.changedApps = bad.map((s) => s.approval.program);
  out.ok = !bad.length;
  out.failed = !out.ok && input2.onChange === "fail";
  for (const s of bad) out.notes.push({ level: input2.onChange === "fail" ? "error" : "warning", title: `${s.approval.name ?? s.approval.program} is not what you approved`, message: `${s.message} See ${SITE_ADDRESS}/apps/${s.approval.program}`, line: lineOf(s.approval.program) });
  for (const c of out.changes.filter((c2) => c2.kind !== "label")) out.notes.push({ level: "notice", title: `This pull request changes an approval`, message: `${c.name ?? c.program}: ${c.kind}`, line: lineOf(c.program) });
  for (const c of out.changes.filter((c2) => c2.kind === "added" || c2.kind === "version")) {
    const s = states.find((x) => x.approval.program === c.program);
    if (s.state.slot !== c.after.slot) continue;
    const code = await clavis.look(c.program);
    if (code.codeHash === c.after.codeHash) continue;
    out.ok = false;
    out.failed = true;
    out.notes.push({ level: "error", title: "The code hash is not right", message: `${c.name ?? c.program}: the file names a code hash that is not the code at slot ${c.after.slot}.`, line: lineOf(c.program) });
  }
  const rows = states.map((s) => `| ${bad.includes(s) ? "Stop" : "Same"} | ${label(s.approval)} | ${plain(describeStatus(s.status))} |`);
  out.summary = [
    "## Clavis",
    "",
    bad.length ? `${bad.length} of ${states.length} apps are not what you approved.` : `Every app in ${plain(input2.file)} is what you approved.`,
    "",
    ...rows.length ? ["| | App | |", "|---|---|---|", ...rows, ""] : [],
    ...old ? out.changes.length ? ["### Approvals this pull request changes", "", "Look at each one as closely as at code. An approval decides what your transactions may run.", "", "| App | Change |", "|---|---|", ...out.changes.map((c) => `| ${label(c)} | ${changeLine(c)} |`), ""] : ["This pull request changes no approvals.", ""] : []
  ].join("\n");
  return out;
}

// src/index.ts
var input = (name) => (process.env[`INPUT_${name.toUpperCase()}`] ?? "").trim();
var data = (t) => t.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
var property = (t) => data(t).replace(/:/g, "%3A").replace(/,/g, "%2C");
var git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 8e6 });
function onBase(file) {
  const base = process.env.GITHUB_BASE_REF;
  if (!base || !/^[\w./-]+$/.test(base) || base.startsWith("-")) return void 0;
  try {
    git("fetch", "--no-tags", "--depth=1", "origin", `+refs/heads/${base}:refs/remotes/origin/${base}`);
  } catch {
  }
  try {
    git("rev-parse", "--verify", `refs/remotes/origin/${base}`);
  } catch {
    return void 0;
  }
  try {
    return git("show", `refs/remotes/origin/${base}:${file}`);
  } catch {
    return null;
  }
}
try {
  const file = (input("file") || "clavis.lock").replace(/^\.\//, "");
  const r = await check({
    file,
    now: existsSync(file) ? readFileSync(file, "utf8") : null,
    before: onBase(file),
    node: input("node").split(",").map((s) => s.trim()).filter(Boolean),
    api: input("api"),
    onChange: input("on-change") === "warn" ? "warn" : "fail"
  });
  for (const n of r.notes) console.log(`::${n.level} file=${property(file)}${n.line ? `,line=${n.line}` : ""},title=${property(n.title)}::${data(n.message)}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, r.summary);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `ok=${r.ok}
changed-apps=${r.changedApps.join(",")}
changed-approvals=${new Set(r.changes.filter((c) => c.kind !== "label").map((c) => c.program)).size}
`);
  if (!r.notes.length) console.log("Every app runs the code you approved.");
  process.exitCode = r.failed ? 1 : 0;
} catch (e) {
  console.log(`::error title=Clavis::${data(e instanceof Error ? e.message : String(e))}`);
  process.exitCode = 1;
}
/*! Bundled license information:

@noble/hashes/esm/utils.js:
  (*! noble-hashes - MIT License (c) 2022 Paul Miller (paulmillr.com) *)

@noble/curves/esm/utils.js:
@noble/curves/esm/abstract/modular.js:
@noble/curves/esm/abstract/curve.js:
@noble/curves/esm/abstract/edwards.js:
@noble/curves/esm/ed25519.js:
  (*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) *)
*/
