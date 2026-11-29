import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PrietyError, normalizeError } from './errors.js';
import { formatDisplayNameFromId, parseSkillDocument } from './frontmatter.js';
import {
  getInstalledManifestPath,
  getInstalledSkillsDir,
  getPrietyDir,
  toPosixPath,
} from './paths.js';
import { InstalledManifest, InstalledSkillInfo } from './types.js';

export async function hashFileSha256(filePath: string): Promise<string> {
  try {
    const data = await fs.readFile(filePath);
    return crypto.createHash('sha256').update(data).digest('hex');
  } catch (error) {
    const normalized = normalizeError(error, 'IO_ERROR', 500);
    throw new PrietyError(`Failed to hash file ${filePath}: ${normalized.message}`, 'IO_ERROR', 500);
  }
}

export async function collectRelativeFiles(dir: string, baseRel = ''): Promise<string[]> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    const files: string[] = [];

    for (const entry of entries) {
      const rel = baseRel ? `${baseRel}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const sub = await collectRelativeFiles(full, rel);
        files.push(...sub);
      } else if (entry.isFile()) {
        files.push(rel);
      }
    }

    return files;
  } catch (error) {
    const normalized = normalizeError(error, 'IO_ERROR', 500);
    throw new PrietyError(
      `Failed to enumerate files in ${dir}: ${normalized.message}`,
      'IO_ERROR',
      500,
    );
  }
}

export async function computeDirectoryHashes(dir: string): Promise<Record<string, string>> {
  const relFiles = await collectRelativeFiles(dir);
  const hashes: Record<string, string> = {};
  for (const rel of relFiles) {
    hashes[rel] = await hashFileSha256(path.join(dir, rel));
  }
  return hashes;
}

export async function readInstalledManifest(projectRoot: string): Promise<InstalledManifest> {
  const manifestPath = getInstalledManifestPath(projectRoot);
  try {
    const raw = await fs.readFile(manifestPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      typeof (parsed as Record<string, unknown>)['skills'] === 'object' &&
      (parsed as Record<string, unknown>)['skills'] !== null
    ) {
      return parsed as InstalledManifest;
    }
    return {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      skills: {},
    };
  } catch (error) {
    const nodeErr = error as NodeJS.ErrnoException;
    if (nodeErr.code === 'ENOENT') {
      return {
        schemaVersion: 1,
        updatedAt: new Date().toISOString(),
        skills: {},
      };
    }
    const normalized = normalizeError(error, 'IO_ERROR', 500);
    throw new PrietyError(
      `Failed to read installed manifest at ${manifestPath}: ${normalized.message}`,
      'IO_ERROR',
      500,
    );
  }
}

export async function writeInstalledManifest(
  projectRoot: string,
  manifest: InstalledManifest,
): Promise<void> {
  try {
    await fs.mkdir(getPrietyDir(projectRoot), { recursive: true });
    manifest.updatedAt = new Date().toISOString();
    await fs.writeFile(
      getInstalledManifestPath(projectRoot),
      `${JSON.stringify(manifest, null, 2)}\n`,
      'utf8',
    );
  } catch (error) {
    const normalized = normalizeError(error, 'IO_ERROR', 500);
    throw new PrietyError(
      `Failed to write installed manifest: ${normalized.message}`,
      'IO_ERROR',
      500,
    );
  }
}

/**
 * Reads all currently installed skills in `.priety/skills/`, enriching each
 * entry with manifest metadata, SKILL.md frontmatter, and local modification status.
 */
export async function listInstalledSkills(projectRoot: string): Promise<InstalledSkillInfo[]> {
  try {
    const installedDir = getInstalledSkillsDir(projectRoot);
    let dirEntries: import('node:fs').Dirent[];
    try {
      dirEntries = await fs.readdir(installedDir, { withFileTypes: true });
    } catch (error) {
      const nodeErr = error as NodeJS.ErrnoException;
      if (nodeErr.code === 'ENOENT') {
        return [];
      }
      throw error;
    }

    const manifest = await readInstalledManifest(projectRoot);
    const results: InstalledSkillInfo[] = [];

    dirEntries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of dirEntries) {
      if (!entry.isDirectory()) {
        continue;
      }

      const id = entry.name;
      const skillInstallPath = path.join(installedDir, id);
      const skillMdPath = path.join(skillInstallPath, 'SKILL.md');
      let hasSkillMd = false;
      try {
        const stat = await fs.stat(skillMdPath);
        hasSkillMd = stat.isFile();
      } catch {
        hasSkillMd = false;
      }

      if (!hasSkillMd) {
        continue;
      }

      const content = await fs.readFile(skillMdPath, 'utf8');
      const parsed = parseSkillDocument(content);
      const manifestEntry = manifest.skills[id];
      const files = await collectRelativeFiles(skillInstallPath);
      const locallyModifiedFiles: string[] = [];

      if (manifestEntry) {
        for (const rel of files) {
          const expectedHash = manifestEntry.fileHashes[rel];
          const currentHash = await hashFileSha256(path.join(skillInstallPath, rel));
          if (!expectedHash || expectedHash !== currentHash) {
            locallyModifiedFiles.push(rel);
          }
        }
      }

      const relativeInstallPath = toPosixPath(path.relative(projectRoot, skillInstallPath));
      const skillMdRelativePath = `${relativeInstallPath}/SKILL.md`;

      results.push({
        id,
        name: parsed.frontmatter.name ?? manifestEntry?.name ?? formatDisplayNameFromId(id),
        description: parsed.frontmatter.description ?? manifestEntry?.description ?? '',
        installPath: skillInstallPath,
        relativeInstallPath,
        skillMdRelativePath,
        fileCount: files.length,
        installedAt: manifestEntry?.installedAt ?? '',
        updatedAt: manifestEntry?.updatedAt ?? '',
        locallyModifiedFiles,
      });
    }

    return results;
  } catch (error) {
    const normalized = normalizeError(error, 'IO_ERROR', 500);
    throw new PrietyError(
      `Failed to inspect installed skills: ${normalized.message}`,
      'IO_ERROR',
      500,
    );
  }
}
