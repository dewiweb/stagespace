#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const docsDir = path.join(root, 'docs');
const files = [];
function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p);
    else if (ent.isFile() && ent.name.endsWith('.md')) files.push(p);
  }
}
walk(docsDir);

const missing = [];
const imgRe = /!\[[^\]]*\]\((<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\)/g;
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8');
  for (const m of text.matchAll(imgRe)) {
    let target = m[1];
    if (target.startsWith('<')) target = target.slice(1, -1);
    if (/^(https?:|data:|mailto:|#)/i.test(target)) continue;
    target = target.split('#')[0];
    if (!target) continue;
    const resolved = path.resolve(path.dirname(file), decodeURIComponent(target));
    if (!fs.existsSync(resolved)) {
      missing.push(`${path.relative(root, file)} → ${target}`);
    }
  }
}
if (missing.length) {
  console.error('Broken image references:');
  for (const m of missing) console.error(`  ${m}`);
  process.exit(1);
}
console.log(`✓ docs image links OK (${files.length} markdown files)`);
