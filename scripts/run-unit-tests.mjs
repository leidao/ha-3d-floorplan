#!/usr/bin/env node
/**
 * Discovers and runs all Node test files across tests/unit, tests/core, tests/engine, tests/card.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dirs = ['tests/unit', 'tests/core', 'tests/engine', 'tests/card'];
const files = [];

for (const rel of dirs) {
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) continue;
  for (const name of fs.readdirSync(full).sort()) {
    if (name.endsWith('.test.mjs')) files.push(path.join(rel, name));
  }
}

if (!files.length) {
  console.error('No *.test.mjs files found.');
  process.exit(1);
}

const res = spawnSync(process.execPath, ['--test', ...files], {
  cwd: root,
  stdio: 'inherit'
});
process.exit(res.status ?? 1);
