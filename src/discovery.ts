import fs from 'node:fs/promises';
import path from 'node:path';
import { PrietyError, normalizeError } from './errors.js';
import { formatDisplayNameFromId, parseSkillDocument } from './frontmatter.js';
import { resolveBundledSkillsRoot, toPosixPath } from './paths.js';
import {
  CatalogOverrides,
  DirectoryNode,
  DiscoveredSkill,
  DiscoveryReport,
  DuplicateSkillConflict,
  FolderWithoutSkillMd,
  SkillCatalog,
} from './types.js';

const IGNORED_DIR_NAMES = new Set(['node_modules', '.git']);

interface SubtreeScanResult {
  files: string[];
  tree: DirectoryNode;
  totalBytes: number;
}

async function scanSkillSubtree(
  rootSkillDir: string,
  currentDir: string,
  relativeDir: string,
): Promise<SubtreeScanResult> {
  const entries = await fs.readdir(currentDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  const files: string[] = [];
  const children: DirectoryNode[] = [];
  let totalBytes = 0;

  for (const entry of entries) {
    if (IGNORED_DIR_NAMES.has(entry.name)) {
      continue;
    }
    const fullPath = path.join(currentDir, entry.name);
    const relPath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;

    if (entry.isDirectory()) {
      const sub = await scanSkillSubtree(rootSkillDir, fullPath, relPath);
      files.push(...sub.files);
      totalBytes += sub.totalBytes;
      children.push(sub.tree);
    } else if (entry.isFile()) {
      const stat = await fs.stat(fullPath);
      files.push(relPath);
      totalBytes += stat.size;
      children.push({
        name: entry.name,
        relativePath: relPath,
        kind: 'file',
        size: stat.size,
      });
    }
  }

  return {
    files,
    totalBytes,
    tree: {
      name: path.basename(currentDir),
      relativePath: relativeDir || '.',
      kind: 'directory',
      children,
    },
  };
}

function extractFallbackDescription(body: string): string {
  const lines = body.split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) {
      continue;
    }
    if (trimmed.startsWith('#') || trimmed.startsWith('>') || trimmed.startsWith('---')) {
      continue;
    }
    return trimmed.slice(0, 240);
  }
  return '';
}

export interface DiscoverSkillsOptions {
  skillsRoot?: string;
  overrides?: CatalogOverrides;
}

/**
 * Recursively discovers all valid skills inside the root `skills/` directory.
 * Every directory containing a `SKILL.md` file is treated as a skill, preserving
 * its original folder name as its unique ID and retaining its full subtree.
 */
export async function discoverSkills(options: DiscoverSkillsOptions = {}): Promise<SkillCatalog> {
  try {
    const skillsRoot = resolveBundledSkillsRoot(options.skillsRoot);
    const overrides = options.overrides ?? {};

    let totalDirectoriesScanned = 0;
    let totalFilesInSkills = 0;
    const discovered: DiscoveredSkill[] = [];
    const seenIds = new Map<string, string[]>();
    const invalidMetadataSkills: DiscoveryReport['invalidMetadataSkills'] = [];
    const nonSkillLeafFolders: string[] = [];

    const walk = async (
      currentDir: string,
      insideValidSkillTree: boolean,
    ): Promise<{ hasAnySkillMd: boolean; fileCount: number }> => {
      totalDirectoriesScanned++;
      const entries = await fs.readdir(currentDir, { withFileTypes: true });
      entries.sort((a, b) => a.name.localeCompare(b.name));

      const hasDirectSkillMd = entries.some((entry) => entry.isFile() && entry.name === 'SKILL.md');
      let localFileCount = 0;
      let subtreeHasSkillMd = hasDirectSkillMd;

      for (const entry of entries) {
        if (entry.isFile()) {
          localFileCount++;
          totalFilesInSkills++;
        }
      }

      if (hasDirectSkillMd && currentDir !== skillsRoot) {
        const id = path.basename(currentDir);
        const relPath = toPosixPath(path.relative(skillsRoot, currentDir));
        const skillMdPath = path.join(currentDir, 'SKILL.md');
        const content = await fs.readFile(skillMdPath, 'utf8');
        const parsed = parseSkillDocument(content);
        const subtree = await scanSkillSubtree(currentDir, currentDir, '');

        const override = overrides[id];
        if (!override?.hidden) {
          const displayName =
            override?.name ?? parsed.frontmatter.name ?? formatDisplayNameFromId(id);
          const description =
            override?.description ??
            parsed.frontmatter.description ??
            extractFallbackDescription(parsed.body);

          if (!parsed.validation.valid) {
            invalidMetadataSkills.push({
              id,
              relativePath: relPath,
              issues: parsed.validation.issues,
            });
          }

          const pathsForId = seenIds.get(id) ?? [];
          pathsForId.push(relPath);
          seenIds.set(id, pathsForId);

          if (pathsForId.length === 1) {
            discovered.push({
              id,
              name: displayName,
              description,
              sourcePath: currentDir,
              relativePath: relPath,
              skillMdPath,
              frontmatter: parsed.frontmatter,
              validation: parsed.validation,
              files: subtree.files,
              directoryTree: subtree.tree,
              totalBytes: subtree.totalBytes,
            });
          }
        }
      }

      for (const entry of entries) {
        if (!entry.isDirectory() || IGNORED_DIR_NAMES.has(entry.name)) {
          continue;
        }
        const childDir = path.join(currentDir, entry.name);
        const childResult = await walk(childDir, insideValidSkillTree || hasDirectSkillMd);
        localFileCount += childResult.fileCount;
        if (childResult.hasAnySkillMd) {
          subtreeHasSkillMd = true;
        }
      }

      if (
        currentDir !== skillsRoot &&
        !insideValidSkillTree &&
        !hasDirectSkillMd &&
        !subtreeHasSkillMd
      ) {
        nonSkillLeafFolders.push(toPosixPath(path.relative(skillsRoot, currentDir)));
      }

      return { hasAnySkillMd: subtreeHasSkillMd, fileCount: localFileCount };
    };

    const rootEntries = await fs.readdir(skillsRoot, { withFileTypes: true });
    rootEntries.sort((a, b) => a.name.localeCompare(b.name));

    const topLevelFoldersWithoutDirectSkillMd: FolderWithoutSkillMd[] = [];

    for (const entry of rootEntries) {
      if (entry.isFile()) {
        totalFilesInSkills++;
        continue;
      }
      if (!entry.isDirectory() || IGNORED_DIR_NAMES.has(entry.name)) {
        continue;
      }
      const topDir = path.join(skillsRoot, entry.name);
      const topEntries = await fs.readdir(topDir, { withFileTypes: true });
      const hasDirectSkillMd = topEntries.some((item) => item.isFile() && item.name === 'SKILL.md');
      const result = await walk(topDir, false);

      if (!hasDirectSkillMd) {
        topLevelFoldersWithoutDirectSkillMd.push({
          relativePath: entry.name,
          hasNestedSkills: result.hasAnySkillMd,
          fileCount: result.fileCount,
        });
      }
    }

    const duplicateIds: DuplicateSkillConflict[] = [];
    for (const [id, paths] of seenIds.entries()) {
      if (paths.length > 1) {
        duplicateIds.push({ id, paths });
      }
    }

    discovered.sort((a, b) => a.id.localeCompare(b.id));
    const byId = new Map<string, DiscoveredSkill>();
    for (const skill of discovered) {
      byId.set(skill.id, skill);
    }

    const report: DiscoveryReport = {
      skillsRoot,
      totalDirectoriesScanned,
      validSkillCount: discovered.length,
      topLevelFoldersWithoutDirectSkillMd,
      nonSkillLeafFolders,
      duplicateIds,
      invalidMetadataSkills,
      totalFilesInSkills,
    };

    return {
      skills: discovered,
      byId,
      report,
    };
  } catch (error) {
    const normalized = normalizeError(error, 'DISCOVERY_FAILED', 500);
    throw new PrietyError(normalized.message, 'DISCOVERY_FAILED', normalized.status);
  }
}
