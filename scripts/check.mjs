// Safety check. The build stops, and the old page stays online, if anything here is found.
import { readFileSync } from 'node:fs';

export const ALLOWED_FILES = ['theme.css', 'emblem.svg'];

const BLOCKED = [
  ['an email address', /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i],
  ['a GitHub key', /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/],
  ['a cloud or AI key', /\b(AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,})/],
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['a folder path from a computer', /[A-Z]:\\Users\\|\/(home|Users)\/[A-Za-z]/],
  ['an IP address', /\b(?:\d{1,3}\.){3}\d{1,3}\b/],
  ['a script', /<script|javascript:|\son[a-z]+\s*=/i],
];

export function checkText(name, text) {
  for (const [what, re] of BLOCKED) if (re.test(text)) throw new Error(`${name} contains ${what}. Nothing was published.`);
}

export function checkImage(path) {
  const buf = readFileSync(path);
  if (path.endsWith('.webp')) {
    if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') throw new Error(`${path} is not a real WebP file`);
    for (let i = 12; i + 8 <= buf.length; ) {
      const id = buf.toString('latin1', i, i + 4), size = buf.readUInt32LE(i + 4);
      if (!['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF'].includes(id)) throw new Error(`${path} carries hidden data (${id.trim()}), such as camera or location details. Remove it first.`);
      i += 8 + size + (size % 2);
    }
    return;
  }
  const text = buf.toString('utf8');
  checkText(path, text);
  if (path.endsWith('.svg') && /<metadata|<!--|<foreignObject|<image|href=/i.test(text)) throw new Error(`${path} carries hidden text or outside links`);
}
