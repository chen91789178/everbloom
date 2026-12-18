// GRAVITY GARDEN hand-in program.
// Change gravity, slide the seeds, bloom the garden: this entrypoint packs
// the playable static game and its four screenshots for the make.fun gate,
// then asks the vendored library to describe them as a dossier.
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const repoRoot = dirname(fileURLToPath(import.meta.url));
const gardenSource = join(repoRoot, 'game');
const shotSource = join(repoRoot, 'screenshots');
const outputRoot = resolve(process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

function requireDirectory(path: string, label: string): void {
  if (!existsSync(path)) {
    throw new Error(`gravity garden: missing ${label} directory at ${path}`);
  }
}

function freshCopy(from: string, to: string): void {
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true, dereference: false });
}

function handInGravityGarden(): void {
  requireDirectory(gardenSource, 'game');
  requireDirectory(shotSource, 'screenshots');
  mkdirSync(outputRoot, { recursive: true });
  freshCopy(gardenSource, join(outputRoot, 'game'));
  freshCopy(shotSource, join(outputRoot, 'screenshots'));
  const dossierBytes = buildDossier(outputRoot, {
    text_max_bytes: 163840,
    screenshots: { max: 4, max_bytes: 262144 },
    game_max_files: 993,
    game_max_bytes: 50331648,
    game_path_max_bytes: 1000,
  });
  writeFileSync(join(outputRoot, 'dossier.json'), dossierBytes);
  const kib = Math.round(Buffer.byteLength(dossierBytes) / 1024);
  console.log(`gravity garden dossier written (${kib} KiB) to ${outputRoot}`);
}

handInGravityGarden();
