import { execFileSync } from 'node:child_process';

import type { TestProject } from 'vitest/node';

/** Applique les migrations sur la base de test (elle est créée au besoin). */
export default function setup(project: TestProject): void {
  try {
    execFileSync('npx', ['--no-install', 'prisma', 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: project.config.provide.databaseUrl },
      stdio: 'pipe',
    });
  } catch (error) {
    const { stderr } = error as { stderr?: Buffer };
    throw new Error(
      `Base de test inaccessible. As-tu lancé « docker compose up -d » ?\n${stderr?.toString() ?? ''}`,
      { cause: error },
    );
  }
}
