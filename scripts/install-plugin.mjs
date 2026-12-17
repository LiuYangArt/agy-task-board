import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const pluginDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'task-board');

function copyRecursive(src, dest) {
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

fs.mkdirSync(pluginDir, { recursive: true });

for (const rel of ['plugin.json', 'mcp_config.json', 'assets', 'rules', 'dist']) {
  const src = path.join(rootDir, rel);
  const dest = path.join(pluginDir, rel);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing build artifact: ${src}`);
  }
  copyRecursive(src, dest);
}

console.log(`Synced Task Board plugin to ${pluginDir}`);
