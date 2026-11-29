import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrietyError } from './errors.js';

/**
 * Resolves the root directory of the installed Priety package.
 * Works both when executed from compiled `dist/` and directly from `src/`.
 */
export function resolvePackageRoot(startUrl: string = import.meta.url): string {
  const currentFile = fileURLToPath(startUrl);
  let dir = path.dirname(currentFile);

  for (let depth = 0; depth < 6; depth++) {
    const pkgPath = path.join(dir, 'package.json');
    const skillsPath = path.join(dir, 'skills');
    if (fs.existsSync(pkgPath) && fs.existsSync(skillsPath)) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }

  throw new PrietyError(
    'Unable to locate the bundled skills directory inside the Priety package.',
    'DISCOVERY_FAILED',
    500,
  );
}

/**
 * Resolves the authoritative bundled skills directory inside the Priety package.
 */
export function resolveBundledSkillsRoot(overrideRoot?: string): string {
  if (overrideRoot) {
    const resolved = path.resolve(overrideRoot);
    if (!fs.existsSync(resolved)) {
      throw new PrietyError(`Skills directory does not exist: ${resolved}`, 'DISCOVERY_FAILED', 404);
    }
    return resolved;
  }
  return path.join(resolvePackageRoot(), 'skills');
}

export function getPrietyDir(projectRoot: string): string {
  return path.join(projectRoot, '.priety');
}

export function getInstalledSkillsDir(projectRoot: string): string {
  return path.join(getPrietyDir(projectRoot), 'skills');
}

export function getInstalledManifestPath(projectRoot: string): string {
  return path.join(getPrietyDir(projectRoot), 'manifest.json');
}

export function toPosixPath(filePath: string): string {
  return filePath.split(path.sep).join('/');
}
