import fs from 'node:fs/promises';
import path from 'node:path';
import { discoverSkills } from './discovery.js';
import { PrietyError, normalizeError } from './errors.js';
import { getPrietyDir, resolvePackageRoot } from './paths.js';
import { CatalogOverrides, DiscoveredSkill, SkillCatalog } from './types.js';

export interface LoadCatalogOptions {
  skillsRoot?: string;
  projectRoot?: string;
}

async function readOptionalOverrides(filePath: string): Promise<CatalogOverrides> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    return parsed as CatalogOverrides;
  } catch (error) {
    const nodeErr = error as NodeJS.ErrnoException;
    if (nodeErr.code === 'ENOENT') {
      return {};
    }
    const normalized = normalizeError(error, 'DISCOVERY_FAILED', 500);
    throw new PrietyError(
      `Failed to load optional catalog overrides from ${filePath}: ${normalized.message}`,
      'DISCOVERY_FAILED',
      500,
    );
  }
}

/**
 * Automatically builds the skill catalog from the `skills/` directory,
 * merging optional catalog overrides only if present.
 */
export async function loadSkillCatalog(options: LoadCatalogOptions = {}): Promise<SkillCatalog> {
  try {
    const packageRoot = resolvePackageRoot();
    const pkgOverridePath = path.join(packageRoot, 'catalog.json');
    const pkgOverrides = await readOptionalOverrides(pkgOverridePath);

    let mergedOverrides: CatalogOverrides = { ...pkgOverrides };
    if (options.projectRoot) {
      const projectOverridePath = path.join(getPrietyDir(options.projectRoot), 'catalog.json');
      const projectOverrides = await readOptionalOverrides(projectOverridePath);
      mergedOverrides = { ...mergedOverrides, ...projectOverrides };
    }

    return await discoverSkills({
      skillsRoot: options.skillsRoot,
      overrides: mergedOverrides,
    });
  } catch (error) {
    const normalized = normalizeError(error, 'DISCOVERY_FAILED', 500);
    throw new PrietyError(normalized.message, 'DISCOVERY_FAILED', normalized.status);
  }
}

export interface SearchMatch {
  skill: DiscoveredSkill;
  score: number;
}

/**
 * Searches discovered skills across ID, name, description, category, and tags.
 */
export function searchSkills(catalog: SkillCatalog, keyword: string): DiscoveredSkill[] {
  const q = keyword.trim().toLowerCase();
  if (q.length === 0) {
    return catalog.skills;
  }

  const matches: SearchMatch[] = [];

  for (const skill of catalog.skills) {
    const idLower = skill.id.toLowerCase();
    const nameLower = skill.name.toLowerCase();
    const descLower = skill.description.toLowerCase();
    const categoryLower = (skill.frontmatter.category ?? '').toLowerCase();
    const tagsLower = (skill.frontmatter.tags ?? []).map((t) => t.toLowerCase());

    let score = 0;
    if (idLower === q) {
      score += 1000;
    } else if (idLower.startsWith(q)) {
      score += 500;
    } else if (idLower.includes(q)) {
      score += 250;
    }

    if (nameLower === q) {
      score += 400;
    } else if (nameLower.includes(q)) {
      score += 150;
    }

    if (categoryLower.includes(q)) {
      score += 80;
    }
    if (tagsLower.some((tag) => tag.includes(q))) {
      score += 100;
    }
    if (descLower.includes(q)) {
      score += 60;
    }

    if (score > 0) {
      matches.push({ skill, score });
    }
  }

  matches.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return a.skill.id.localeCompare(b.skill.id);
  });

  return matches.map((entry) => entry.skill);
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array<number>(n + 1).fill(0));

  for (let i = 0; i <= m; i++) {
    const row = dp[i];
    if (row) {
      row[0] = i;
    }
  }
  for (let j = 0; j <= n; j++) {
    const firstRow = dp[0];
    if (firstRow) {
      firstRow[j] = j;
    }
  }

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
      const prevRow = dp[i - 1];
      const curRow = dp[i];
      if (!prevRow || !curRow) {
        continue;
      }
      const del = (prevRow[j] ?? 0) + 1;
      const ins = (curRow[j - 1] ?? 0) + 1;
      const sub = (prevRow[j - 1] ?? 0) + cost;
      curRow[j] = Math.min(del, ins, sub);
    }
  }

  return dp[m]?.[n] ?? Math.max(m, n);
}

/**
 * Suggests closest matching skill IDs when a requested skill ID is not found.
 */
export function suggestSimilarSkills(
  catalog: SkillCatalog,
  requestedId: string,
  limit = 5,
): string[] {
  const target = requestedId.trim().toLowerCase();
  if (target.length === 0) {
    return [];
  }

  const scored = catalog.skills.map((skill) => {
    const candidate = skill.id.toLowerCase();
    const distance = levenshtein(target, candidate);
    const substringBonus =
      candidate.includes(target) || target.includes(candidate) ? -4 : 0;
    const tokenOverlap = target
      .split(/[-_]+/)
      .filter((tok) => tok.length > 1 && candidate.includes(tok)).length;

    return {
      id: skill.id,
      rank: distance + substringBonus - tokenOverlap * 2,
      distance,
    };
  });

  scored.sort((a, b) => {
    if (a.rank !== b.rank) {
      return a.rank - b.rank;
    }
    return a.id.localeCompare(b.id);
  });

  const maxAcceptableDistance = Math.max(4, Math.ceil(target.length * 0.65));
  return scored
    .filter((entry) => entry.distance <= maxAcceptableDistance || entry.rank <= 2)
    .slice(0, limit)
    .map((entry) => entry.id);
}
