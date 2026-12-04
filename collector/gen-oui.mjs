// Generates oui.txt.gz ("AABBCC<TAB>Vendor" lines) from the IEEE MA-L registry as packaged by the
// "oui-data" npm package. Used by build.ps1 when the IEEE site itself is unreachable.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const here = path.dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ots-oui-'));
execSync('npm pack oui-data --silent', { cwd: tmp, stdio: ['ignore', 'pipe', 'inherit'] });
const tgz = fs.readdirSync(tmp).find((f) => f.endsWith('.tgz'));
execSync(`tar xzf "${tgz}"`, { cwd: tmp });
const data = JSON.parse(fs.readFileSync(path.join(tmp, 'package', 'index.json'), 'utf8'));
const lines = Object.entries(data)
  .filter(([k]) => /^[0-9A-F]{6}$/.test(k))
  .map(([k, v]) => `${k}\t${String(v).split('\n')[0].trim()}`);
fs.writeFileSync(path.join(here, 'oui.txt.gz'), zlib.gzipSync(lines.join('\n'), { level: 9 }));
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${lines.length} vendor prefixes written to oui.txt.gz`);
