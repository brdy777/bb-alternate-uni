/**
 * Builds the static Writers' Room HTML pages via tools/review.py and copies
 * them + base-room.json into app/public/ for Cloudflare Worker deployment.
 * (app/public/ is gitignored and served strictly behind the Worker auth gate.)
 */

import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Script } from 'node:vm';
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
  copyFileSync(src, resolve(outDir, page));
}

// Extract the built DATA payload into a compact base-room.json for the Worker reducer
const indexHtml = readFileSync(resolve(buildDir, 'index.html'), 'utf8');
// Catch syntax errors introduced when the HTML template and its scripts are joined.
// This compiles the generated code without running it or requiring a browser.
const scripts = [...indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
if (scripts.length !== 1) throw new Error('Expected one inline Writers\' Room script.');
new Script(scripts[0][1], { filename: 'build/index.html (inline script)' });

const marker = 'const DATA = ';
const start = indexHtml.indexOf(marker);
if (start === -1) throw new Error('Could not find DATA payload in build/index.html');
const nl = indexHtml.indexOf('\n', start);
const rawLine = indexHtml.slice(start + marker.length, nl === -1 ? undefined : nl).trim().replace(/;$/, '');
const data = JSON.parse(rawLine);

const pilot = data.episodes.find(e => e.id === 'bb-s01e01');
if (!pilot || !Array.isArray(pilot.scenes) || pilot.scenes.length === 0) {
  throw new Error('The generated room is missing the Pilot scene guide.');
}
const pilotScenes = pilot.scenes.map(s => ({ id: s.id, act: s.act, title: s.title }));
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
