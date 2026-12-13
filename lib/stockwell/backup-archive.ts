const encoder = new TextEncoder();
const decoder = new TextDecoder();

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function u16(view: DataView, offset: number, value?: number) {
  if (value !== undefined) view.setUint16(offset, value, true);
  return view.getUint16(offset, true);
}
function u32(view: DataView, offset: number, value?: number) {
  if (value !== undefined) view.setUint32(offset, value, true);
  return view.getUint32(offset, true);
}

/** Build a simple ZIP using stored entries so no browser-specific compression API is required. */
export function createBackupArchive(entries: Record<string, Uint8Array>) {
  const names = Object.keys(entries);
  if (!names.length || names.length > 65_535) throw new Error("This backup archive has an unsupported number of files.");
  const local: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0, centralSize = 0;
  for (const name of names) {
    const nameBytes = encoder.encode(name), data = entries[name];
    if (!name || name.startsWith("/") || name.includes("\\") || name.split("/").includes("..") || nameBytes.length > 65_535 || data.length > 0xffffffff) throw new Error("This backup contains an invalid or oversized file entry.");
    const crc = crc32(data), header = new Uint8Array(30 + nameBytes.length), hv = new DataView(header.buffer);
    u32(hv, 0, 0x04034b50); u16(hv, 4, 20); u16(hv, 6, 0x0800); u16(hv, 8, 0);
    u32(hv, 14, crc); u32(hv, 18, data.length); u32(hv, 22, data.length); u16(hv, 26, nameBytes.length); header.set(nameBytes, 30);
    local.push(header, data);
    const directory = new Uint8Array(46 + nameBytes.length), dv = new DataView(directory.buffer);
    u32(dv, 0, 0x02014b50); u16(dv, 4, 20); u16(dv, 6, 20); u16(dv, 8, 0x0800); u16(dv, 10, 0);
    u32(dv, 16, crc); u32(dv, 20, data.length); u32(dv, 24, data.length); u16(dv, 28, nameBytes.length); u32(dv, 42, offset); directory.set(nameBytes, 46);
    central.push(directory); centralSize += directory.length; offset += header.length + data.length;
  }
  if (offset + centralSize + 22 > 0xffffffff) throw new Error("This backup archive is too large for the supported format.");
  const end = new Uint8Array(22), ev = new DataView(end.buffer);
  u32(ev, 0, 0x06054b50); u16(ev, 8, names.length); u16(ev, 10, names.length); u32(ev, 12, centralSize); u32(ev, 16, offset);
  return concatenate([...local, ...central, end]);
}

function concatenate(parts: Uint8Array[]) {
  const total = parts.reduce((size, part) => size + part.length, 0), result = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.length; }
  return result;
}

/** Read the uncompressed ZIP format produced by createBackupArchive and verify every entry. */
export function readBackupArchive(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let offset = Math.max(0, bytes.length - 65_557); offset <= bytes.length - 22; offset++) {
    if (u32(view, offset) === 0x06054b50 && offset + 22 + u16(view, offset + 20) === bytes.length) end = offset;
  }
  if (end < 0) throw new Error("This ZIP does not contain a supported Stockwell backup directory.");
  if (u16(view, end + 4) !== 0 || u16(view, end + 6) !== 0 || u16(view, end + 8) !== u16(view, end + 10)) throw new Error("This backup archive uses an unsupported split or incomplete ZIP format.");
  const count = u16(view, end + 10), directorySize = u32(view, end + 12), directoryOffset = u32(view, end + 16);
  if (count > 65_535 || directoryOffset + directorySize > end) throw new Error("This backup archive has an invalid directory.");
  const entries: Record<string, Uint8Array> = {};
  let offset = directoryOffset;
  for (let index = 0; index < count; index++) {
    if (u32(view, offset) !== 0x02014b50) throw new Error("This backup archive contains an invalid file directory.");
    const flags = u16(view, offset + 8), method = u16(view, offset + 10), crc = u32(view, offset + 16), compressedSize = u32(view, offset + 20), size = u32(view, offset + 24);
    const nameLength = u16(view, offset + 28), extraLength = u16(view, offset + 30), commentLength = u16(view, offset + 32), localOffset = u32(view, offset + 42);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    if (flags !== 0x0800 || method !== 0 || compressedSize !== size || !name || name.startsWith("/") || name.includes("\\") || name.split("/").includes("..") || Object.hasOwn(entries, name)) throw new Error("This backup archive contains an unsupported or unsafe file entry.");
    if (u32(view, localOffset) !== 0x04034b50) throw new Error("This backup archive contains a corrupt file entry.");
    const localNameLength = u16(view, localOffset + 26), localExtraLength = u16(view, localOffset + 28), dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    if (u16(view, localOffset + 6) !== flags || u16(view, localOffset + 8) !== method || decoder.decode(bytes.subarray(localOffset + 30, localOffset + 30 + localNameLength)) !== name || dataOffset + size > directoryOffset) throw new Error("This backup archive contains a mismatched or out-of-range file entry.");
    const data = bytes.slice(dataOffset, dataOffset + size);
    if (data.length !== size || crc32(data) !== crc) throw new Error("A file in this backup archive is incomplete or corrupted.");
    entries[name] = data;
    offset += 46 + nameLength + extraLength + commentLength;
  }
  if (offset !== directoryOffset + directorySize) throw new Error("This backup archive directory is incomplete.");
  return entries;
}

