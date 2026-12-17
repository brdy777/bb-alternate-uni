/**
 * Builds the static Writers' Room HTML pages via tools/review.py and copies
 * them + base-room.json into app/public/ for Cloudflare Worker deployment.
 * (app/public/ is gitignored and served strictly behind the Worker auth gate.)
 */

import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(appDir, '..');
const buildDir = resolve(repoRoot, 'build');
const outDir = resolve(appDir, 'public');

function findPython() {
  const candidates = [
    process.env.PYTHON,
    'python3',
    'python',
    'C:\\Users\\User\\AppData\\Local\\Python\\bin\\python.exe',
  ].filter(Boolean);
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['--version'], { stdio: 'ignore' });
      return bin;
    } catch {
      // try next
    }
  }
  throw new Error('Could not find a working Python interpreter.');
}

const py = findPython();
execFileSync(py, [resolve(repoRoot, 'tools/review.py')], { cwd: repoRoot, stdio: 'inherit' });

mkdirSync(outDir, { recursive: true });
for (const page of ['index.html', 'review.html', 'continuity.html']) {
  const src = resolve(buildDir, page);
  if (existsSync(src)) copyFileSync(src, resolve(outDir, page));
}

// Extract the built DATA payload into a compact base-room.json for the Worker reducer
const indexHtml = readFileSync(resolve(buildDir, 'index.html'), 'utf8');
const marker = 'const DATA = ';
const start = indexHtml.indexOf(marker);
if (start === -1) throw new Error('Could not find DATA payload in build/index.html');
const nl = indexHtml.indexOf('\n', start);
const rawLine = indexHtml.slice(start + marker.length, nl === -1 ? undefined : nl).trim().replace(/;$/, '');
const data = JSON.parse(rawLine);

const pilot = data.episodes.find(e => e.id === 'bb-s01e01');
const pilotScenes = (pilot?.scenes || []).map(s => ({ id: s.id, act: s.act, title: s.title }));
const pilotRiffs = JSON.parse(readFileSync(resolve(repoRoot, 'contributions/pilot.json'), 'utf8'));
const baseRoom = {
  pilotScenes,
  pilotRiffs,
  episodeIds: data.episodes.map(e => e.id),
  episodeStages: Object.fromEntries(data.episodes.map(e => [e.id, e.status])),
  episodeRiffs: {},
  sessions: data.sessions,
  decisions: data.decisions,
  casting: data.casting,
  gags: data.gags,
  scripts: data.scripts,
};

writeFileSync(resolve(outDir, 'base-room.json'), JSON.stringify(baseRoom), 'utf8');
console.log(`Prepared Cloudflare Worker assets in ${outDir} (${baseRoom.episodeIds.length} episodes, ${pilotScenes.length} Pilot scenes).`);
