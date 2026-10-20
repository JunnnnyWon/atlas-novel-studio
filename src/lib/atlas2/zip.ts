// Minimal read-only zip reader for DOCX / HWPX extraction.
//
// Reads the central directory (authoritative sizes and offsets) so entries
// that use data descriptors (sizes 0 in the local header) or directory
// entries do not truncate the archive. Falls back to a local-header scan when
// the central directory is missing or damaged.

import { inflateRawSync } from "node:zlib";

export type ZipEntry = { name: string; body: Buffer };

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL = 0x06054b50;
const MAX_COMMENT = 0xffff;
/** Per-entry inflate cap. Guards against zip bombs; manuscripts are far smaller. */
const MAX_ENTRY_BYTES = 64 * 1024 * 1024;

type EntryRef = { name: string; method: number; compSize: number; localOffset: number };

function decodeName(buffer: Buffer, start: number, length: number): string {
  return buffer.toString("utf8", start, start + length);
}

function findEndOfCentral(buffer: Buffer): number {
  const min = Math.max(0, buffer.length - 22 - MAX_COMMENT);
  for (let offset = buffer.length - 22; offset >= min; offset -= 1) {
    if (buffer.readUInt32LE(offset) === END_OF_CENTRAL) return offset;
  }
  return -1;
}

function centralEntries(buffer: Buffer): EntryRef[] | null {
  if (buffer.length < 22) return null;
  const eocd = findEndOfCentral(buffer);
  if (eocd < 0) return null;
  const count = buffer.readUInt16LE(eocd + 10);
  const dirOffset = buffer.readUInt32LE(eocd + 16);
  if (dirOffset >= buffer.length) return null;
  const refs: EntryRef[] = [];
  let offset = dirOffset;
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== CENTRAL_HEADER) return null;
    const method = buffer.readUInt16LE(offset + 10);
    const compSize = buffer.readUInt32LE(offset + 20);
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    refs.push({ name: decodeName(buffer, offset + 46, nameLen), method, compSize, localOffset });
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return refs;
}

function localDataStart(buffer: Buffer, localOffset: number): number {
  if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== LOCAL_HEADER) return -1;
  const nameLen = buffer.readUInt16LE(localOffset + 26);
  const extraLen = buffer.readUInt16LE(localOffset + 28);
  return localOffset + 30 + nameLen + extraLen;
}

function inflateEntry(method: number, compressed: Buffer): Buffer | null {
  try {
    if (method === 0) return Buffer.from(compressed);
    if (method === 8) return inflateRawSync(compressed, { maxOutputLength: MAX_ENTRY_BYTES });
  } catch {
    // unreadable entry
  }
  return null;
}

/** Fallback when the central directory is unusable: walk local headers in order. */
function scanLocalHeaders(buffer: Buffer): ZipEntry[] {
  const entries: ZipEntry[] = [];
  let offset = 0;
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === LOCAL_HEADER) {
    const flags = buffer.readUInt16LE(offset + 6);
    const method = buffer.readUInt16LE(offset + 8);
    const compSize = buffer.readUInt32LE(offset + 18);
    const nameLen = buffer.readUInt16LE(offset + 26);
    const name = decodeName(buffer, offset + 30, nameLen);
    const dataStart = localDataStart(buffer, offset);
    // Bit 3 = sizes live in a trailing data descriptor; we cannot locate the
    // end without the central directory, so stop rather than misread.
    if ((flags & 0x08) && compSize === 0) break;
    const body = inflateEntry(method, buffer.subarray(dataStart, dataStart + compSize));
    if (body && !name.endsWith("/")) entries.push({ name, body });
    offset = dataStart + compSize;
  }
  return entries;
}

export function readZip(buffer: Buffer): ZipEntry[] {
  const refs = centralEntries(buffer);
  if (!refs) return scanLocalHeaders(buffer);
  const entries: ZipEntry[] = [];
  for (const ref of refs) {
    if (ref.name.endsWith("/")) continue;
    const dataStart = localDataStart(buffer, ref.localOffset);
    if (dataStart < 0 || dataStart + ref.compSize > buffer.length) continue;
    const body = inflateEntry(ref.method, buffer.subarray(dataStart, dataStart + ref.compSize));
    if (body) entries.push({ name: ref.name, body });
  }
  return entries;
}

/** Decode the XML entities that appear in DOCX / HWPX text runs. */
const NAMED_ENTITIES: Record<string, string> = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };

export function decodeXmlEntities(value: string): string {
  // Single pass so "&amp;lt;" stays "&lt;" instead of being decoded twice.
  return value
    .replace(/&(#x[0-9a-f]+|#\d+|lt|gt|quot|apos|amp);/gi, (match, body: string) => {
      if (body[0] === "#") {
        const code = body[1] === "x" || body[1] === "X"
          ? Number.parseInt(body.slice(2), 16)
          : Number.parseInt(body.slice(1), 10);
        return safeCodePoint(code);
      }
      return NAMED_ENTITIES[body.toLowerCase()] ?? match;
    })
    .replace(/\u00a0/g, " ");
}

function safeCodePoint(code: number): string {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return "";
  return String.fromCodePoint(code);
}
