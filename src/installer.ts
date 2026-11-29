import fs from 'node:fs/promises';
import path from 'node:path';
import { AgentAdapterRegistry } from './adapters.js';
import { suggestSimilarSkills } from './catalog.js';
import { PrietyError, normalizeError } from './errors.js';
import {
  collectRelativeFiles,
  computeDirectoryHashes,
  hashFileSha256,
  listInstalledSkills,
  readInstalledManifest,
  writeInstalledManifest,
} from './manifest.js';
import { getInstalledSkillsDir } from './paths.js';
import {
  AgentAdapterResult,
  DiscoveredSkill,
  InstallResult,
  RemoveResult,
  SkillCatalog,
  UpdateSkillResult,
} from './types.js';

const SKIPPED_DIR_NAMES = new Set(['node_modules', '.git']);

function assertSafeSkillId(skillId: string): void {
  if (
    skillId.length === 0 ||
    skillId === '.' ||
    skillId === '..' ||
    skillId.includes('/') ||
    skillId.includes('\\')
  ) {
    throw new PrietyError(`Invalid skill ID: "${skillId}"`, 'INVALID_ARGUMENT', 400);
  }
}

function resolveSafeSkillTarget(projectRoot: string, skillId: string): string {
  assertSafeSkillId(skillId);
  const baseDir = path.resolve(getInstalledSkillsDir(projectRoot));
  const targetDir = path.resolve(baseDir, skillId);
  const rel = path.relative(baseDir, targetDir);
  if (rel.startsWith('..') || path.isAbsolute(rel) || rel.length === 0) {
    throw new PrietyError(
      `Resolved install path escapes .priety/skills/: ${targetDir}`,
      'INVALID_ARGUMENT',
      400,
    );
  }
  return targetDir;
}

async function copyDirectoryIntact(srcDir: string, destDir: string): Promise<number> {
  await fs.mkdir(destDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  let copiedFiles = 0;
  for (const entry of entries) {
    if (SKIPPED_DIR_NAMES.has(entry.name)) {
      continue;
    }
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);

    if (entry.isDirectory()) {
      copiedFiles += await copyDirectoryIntact(srcPath, destPath);
    } else if (entry.isFile()) {
      await fs.copyFile(srcPath, destPath);
      copiedFiles++;
    }
  }
  return copiedFiles;
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export interface InstallSkillsOptions {
  projectRoot: string;
  force?: boolean;
  adapters?: AgentAdapterRegistry;
}

export interface InstallBatchResult {
  installed: InstallResult[];
  adapters: AgentAdapterResult[];
}

/**
 * Installs one or more discovered skills into `.priety/skills/<skill-id>/`,
 * preserving their full directory structure and registering them via adapters.
 */
export async function installSkills(
  catalog: SkillCatalog,
  skillIds: string[],
  options: InstallSkillsOptions,
): Promise<InstallBatchResult> {
  try {
    if (skillIds.length === 0) {
      throw new PrietyError('At least one skill ID must be provided.', 'INVALID_ARGUMENT', 400);
    }

    const uniqueIds = Array.from(new Set(skillIds));
    const resolvedSkills: DiscoveredSkill[] = [];
    const missingDetails: string[] = [];

    for (const id of uniqueIds) {
      assertSafeSkillId(id);
      const found = catalog.byId.get(id);
      if (!found) {
        const suggestions = suggestSimilarSkills(catalog, id, 5);
        const hint =
          suggestions.length > 0
            ? ` Did you mean: ${suggestions.join(', ')}?`
            : ' Run "priety list" or "priety search <keyword>" to inspect available skills.';
        missingDetails.push(`Unknown skill "${id}".${hint}`);
      } else {
        resolvedSkills.push(found);
      }
    }

    if (missingDetails.length > 0) {
      throw new PrietyError(missingDetails.join('\n'), 'SKILL_NOT_FOUND', 404);
    }

    const manifest = await readInstalledManifest(options.projectRoot);
    const existingInstalled = await listInstalledSkills(options.projectRoot);
    const existingById = new Map(existingInstalled.map((item) => [item.id, item]));

    const results: InstallResult[] = [];
    const now = new Date().toISOString();

    for (const skill of resolvedSkills) {
      const targetDir = resolveSafeSkillTarget(options.projectRoot, skill.id);
      const alreadyExists = await pathExists(targetDir);
      const existingInfo = existingById.get(skill.id);

      if (
        alreadyExists &&
        !options.force &&
        existingInfo &&
        existingInfo.locallyModifiedFiles.length > 0
      ) {
        throw new PrietyError(
          `Skill "${skill.id}" has local modifications (${existingInfo.locallyModifiedFiles.join(', ')}). Use --force to overwrite or "priety update ${skill.id}" to preserve modifications.`,
          'SKILL_ALREADY_EXISTS',
          409,
        );
      }

      if (alreadyExists) {
        await fs.rm(targetDir, { recursive: true, force: true });
      }

      const filesCopied = await copyDirectoryIntact(skill.sourcePath, targetDir);
      const fileHashes = await computeDirectoryHashes(targetDir);
      const previousEntry = manifest.skills[skill.id];

      manifest.skills[skill.id] = {
        id: skill.id,
        name: skill.name,
        description: skill.description,
        sourceRelativePath: skill.relativePath,
        installedAt: previousEntry?.installedAt ?? now,
        updatedAt: now,
        fileHashes,
      };

      results.push({
        skillId: skill.id,
        name: skill.name,
        installPath: targetDir,
        filesCopied,
        overwritten: alreadyExists,
      });
    }

    await writeInstalledManifest(options.projectRoot, manifest);
    const registry = options.adapters ?? new AgentAdapterRegistry();
    const adapters = await registry.syncAll(options.projectRoot);

    return { installed: results, adapters };
  } catch (error) {
    if (error instanceof PrietyError) {
      throw error;
    }
    const normalized = normalizeError(error, 'INSTALL_FAILED', 500);
    throw new PrietyError(normalized.message, 'INSTALL_FAILED', normalized.status);
  }
}

export interface RemoveSkillOptions {
  projectRoot: string;
  adapters?: AgentAdapterRegistry;
}

export interface RemoveSkillOutcome {
  removed: RemoveResult;
  adapters: AgentAdapterResult[];
}

/**
 * Safely uninstalls a skill from `.priety/skills/<skill-id>/` and updates adapters.
 */
export async function removeSkill(
  skillId: string,
  options: RemoveSkillOptions,
): Promise<RemoveSkillOutcome> {
  try {
    const targetDir = resolveSafeSkillTarget(options.projectRoot, skillId);
    const exists = await pathExists(targetDir);
    const manifest = await readInstalledManifest(options.projectRoot);
    const inManifest = Boolean(manifest.skills[skillId]);

    if (!exists && !inManifest) {
      throw new PrietyError(
        `Skill "${skillId}" is not installed in this project. Run "priety installed" to see installed skills.`,
        'SKILL_NOT_FOUND',
        404,
      );
    }

    if (exists) {
      await fs.rm(targetDir, { recursive: true, force: true });
    }

    if (inManifest) {
      delete manifest.skills[skillId];
      await writeInstalledManifest(options.projectRoot, manifest);
    }

    const registry = options.adapters ?? new AgentAdapterRegistry();
    const adapters = await registry.syncAll(options.projectRoot);

    return {
      removed: {
        skillId,
        removedPath: targetDir,
        existed: exists,
      },
      adapters,
    };
  } catch (error) {
    if (error instanceof PrietyError) {
      throw error;
    }
    const normalized = normalizeError(error, 'REMOVE_FAILED', 500);
    throw new PrietyError(normalized.message, 'REMOVE_FAILED', normalized.status);
  }
}

export interface UpdateSkillsOptions {
  projectRoot: string;
  skillId?: string;
  force?: boolean;
  adapters?: AgentAdapterRegistry;
}

export interface UpdateBatchResult {
  updated: UpdateSkillResult[];
  adapters: AgentAdapterResult[];
}

/**
 * Updates installed skills from the bundled library while protecting user modifications.
 */
export async function updateInstalledSkills(
  catalog: SkillCatalog,
  options: UpdateSkillsOptions,
): Promise<UpdateBatchResult> {
  try {
    const installed = await listInstalledSkills(options.projectRoot);
    if (installed.length === 0) {
      return { updated: [], adapters: [] };
    }

    const targets = options.skillId
      ? installed.filter((item) => item.id === options.skillId)
      : installed;

    if (options.skillId && targets.length === 0) {
      throw new PrietyError(
        `Skill "${options.skillId}" is not installed in this project.`,
        'SKILL_NOT_FOUND',
        404,
      );
    }

    const manifest = await readInstalledManifest(options.projectRoot);
    const results: UpdateSkillResult[] = [];
    const now = new Date().toISOString();

    for (const item of targets) {
      const bundled = catalog.byId.get(item.id);
      if (!bundled) {
        results.push({
          skillId: item.id,
          updatedFiles: [],
          addedFiles: [],
          preservedModifiedFiles: [],
          removedFromBundleFiles: [],
          missingFromCatalog: true,
        });
        continue;
      }

      const manifestEntry = manifest.skills[item.id];
      const baselineHashes = manifestEntry?.fileHashes ?? {};
      const nextHashes: Record<string, string> = { ...baselineHashes };

      const updatedFiles: string[] = [];
      const addedFiles: string[] = [];
      const preservedModifiedFiles: string[] = [];
      const removedFromBundleFiles: string[] = [];

      const bundleFileSet = new Set(bundled.files);
      const localFiles = await collectRelativeFiles(item.installPath);

      for (const localRel of localFiles) {
        if (!bundleFileSet.has(localRel)) {
          removedFromBundleFiles.push(localRel);
        }
      }

      for (const relFile of bundled.files) {
        const srcFile = path.join(bundled.sourcePath, relFile);
        const destFile = path.join(item.installPath, relFile);
        const bundleHash = await hashFileSha256(srcFile);

        const existsLocally = await pathExists(destFile);
        if (!existsLocally) {
          await fs.mkdir(path.dirname(destFile), { recursive: true });
          await fs.copyFile(srcFile, destFile);
          nextHashes[relFile] = bundleHash;
          addedFiles.push(relFile);
          continue;
        }

        const localHash = await hashFileSha256(destFile);
        if (localHash === bundleHash) {
          nextHashes[relFile] = bundleHash;
          continue;
        }

        const baselineHash = baselineHashes[relFile];
        const isLocallyUnmodified = baselineHash !== undefined && localHash === baselineHash;

        if (isLocallyUnmodified || options.force) {
          await fs.mkdir(path.dirname(destFile), { recursive: true });
          await fs.copyFile(srcFile, destFile);
          nextHashes[relFile] = bundleHash;
          updatedFiles.push(relFile);
        } else {
          preservedModifiedFiles.push(relFile);
        }
      }

      manifest.skills[item.id] = {
        id: bundled.id,
        name: bundled.name,
        description: bundled.description,
        sourceRelativePath: bundled.relativePath,
        installedAt: manifestEntry?.installedAt ?? now,
        updatedAt: now,
        fileHashes: nextHashes,
      };

      results.push({
        skillId: item.id,
        updatedFiles,
        addedFiles,
        preservedModifiedFiles,
        removedFromBundleFiles,
        missingFromCatalog: false,
      });
    }

    await writeInstalledManifest(options.projectRoot, manifest);
    const registry = options.adapters ?? new AgentAdapterRegistry();
    const adapters = await registry.syncAll(options.projectRoot);

    return { updated: results, adapters };
  } catch (error) {
    if (error instanceof PrietyError) {
      throw error;
    }
    const normalized = normalizeError(error, 'UPDATE_FAILED', 500);
    throw new PrietyError(normalized.message, 'UPDATE_FAILED', normalized.status);
  }
}
