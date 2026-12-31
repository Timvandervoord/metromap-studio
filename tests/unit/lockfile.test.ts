/**
 * @fileoverview package-lock.json must be complete for `npm ci` of npm 10, which the Docker build uses.
 * npm 11 drops `picomatch` (needed by the optional `tinyglobby`) and does not notice; the build then fails.
 */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

interface LockedPackage {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

it('package-lock.json has an entry for every dependency of every package', () => {
  const lockfile = new URL('../../package-lock.json', import.meta.url);
  const { packages } = JSON.parse(fs.readFileSync(lockfile, 'utf8')) as { packages: Record<string, LockedPackage> };

  const isLocked = (from: string, name: string): boolean => {
    for (let folder = from; ; folder = folder.slice(0, Math.max(0, folder.lastIndexOf('/node_modules/')))) {
      if (packages[`${folder ? `${folder}/` : ''}node_modules/${name}`]) return true;
      if (!folder) return false;
    }
  };
  const missing = Object.entries(packages).flatMap(([from, { dependencies, optionalDependencies }]) =>
    Object.keys({ ...dependencies, ...optionalDependencies })
      .filter((name) => !isLocked(from, name))
      .map((name) => `${name} (needed by ${from})`));

  assert.deepEqual(missing, [], 'Repair with npm 10, see "Lock file" in .claude/rules/deploy.md');
});
