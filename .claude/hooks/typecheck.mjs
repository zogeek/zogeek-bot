// Hook Stop : vérifie les types quand du TypeScript ou le schéma Prisma a changé.
// Code de sortie 2 = Claude reçoit les erreurs et continue pour les corriger.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const input = JSON.parse(readFileSync(0, 'utf8') || '{}');

// Claude a déjà été relancé par ce hook : ne pas boucler.
if (input.stop_hook_active) process.exit(0);

const cwd = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();

const changed = execFileSync(
  'git',
  [
    'status',
    '--porcelain',
    '--untracked-files=all',
    '--',
    'src',
    'test',
    'prisma',
    'tsconfig.json',
  ],
  { cwd, encoding: 'utf8' },
).trim();
if (!changed) process.exit(0);

const result = spawnSync('npx', ['--no-install', 'tsc', '--noEmit'], { cwd, encoding: 'utf8' });
if (result.status !== 0) {
  console.error(`Erreurs de types (npx tsc --noEmit) :\n${result.stdout}${result.stderr}`);
  process.exit(2);
}
