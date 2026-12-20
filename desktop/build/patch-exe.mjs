// Turns a copy of node.exe into fieldtrace.exe that opens no console window:
// sets the PE "subsystem" from console (3) to Windows GUI (2). Also clears the
// Authenticode signature entry, which no longer matches once the file is
// changed (the installer itself is what should be code-signed).
//   node patch-exe.mjs <path-to-exe>
import { readFileSync, writeFileSync } from 'node:fs';

const file = process.argv[2];
const b = readFileSync(file);
if (b.toString('latin1', 0, 2) !== 'MZ') throw new Error('Not a Windows executable');
const pe = b.readUInt32LE(0x3c);
if (b.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error('PE header not found');
const opt = pe + 24;
const magic = b.readUInt16LE(opt);
if (magic !== 0x20b) throw new Error('Expected a 64-bit (PE32+) executable');
const before = b.readUInt16LE(opt + 68);
b.writeUInt16LE(2, opt + 68);                        // IMAGE_SUBSYSTEM_WINDOWS_GUI
const security = opt + 112 + 4 * 8;                  // data directory 4: certificate table
b.writeUInt32LE(0, security); b.writeUInt32LE(0, security + 4);
writeFileSync(file, b);
console.log(`${file}: subsystem ${before} → 2 (no console), signature entry cleared`);
