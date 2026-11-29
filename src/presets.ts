import fs from 'node:fs/promises';
import path from 'node:path';
import { suggestSimilarSkills } from './catalog.js';
import { PrietyError, normalizeError } from './errors.js';
import { InstallBatchResult, installSkills } from './installer.js';
import { getPrietyDir, resolvePackageRoot } from './paths.js';
import {
  DiscoveredSkill,
  PresetValidationResult,
  SkillCatalog,
  SkillPreset,
} from './types.js';

interface RawPresetShape {
  name?: unknown;
  description?: unknown;
  skills?: unknown;
}

function parsePresetObject(
  raw: unknown,
  fallbackName: string,
  sourcePath: string,
): SkillPreset {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new PrietyError(
      `Invalid preset format in ${sourcePath}: expected an object.`,
      'PRESET_INVALID',
      400,
    );
  }
  const obj = raw as RawPresetShape;
  const name = typeof obj.name === 'string' && obj.name.trim().length > 0 ? obj.name.trim() : fallbackName;
  const description = typeof obj.description === 'string' ? obj.description.trim() : '';

  if (!Array.isArray(obj.skills) || !obj.skills.every((item) => typeof item === 'string')) {
    throw new PrietyError(
      `Invalid preset "${name}" in ${sourcePath}: "skills" must be an array of skill IDs.`,
      'PRESET_INVALID',
      400,
    );
  }

  return {
    name,
    description,
    skills: obj.skills.map((s) => s.trim()).filter((s) => s.length > 0),
    sourcePath,
  };
}

async function loadPresetsFromDir(dirPath: string): Promise<SkillPreset[]> {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    const presets: SkillPreset[] = [];

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) {
        continue;
      }
      const fullPath = path.join(dirPath, entry.name);
      const rawText = await fs.readFile(fullPath, 'utf8');
      const parsed: unknown = JSON.parse(rawText);
      const fallbackName = entry.name.slice(0, -'.json'.length);
      presets.push(parsePresetObject(parsed, fallbackName, fullPath));
    }

    return presets;
  } catch (error) {
    const nodeErr = error as NodeJS.ErrnoException;
    if (nodeErr.code === 'ENOENT') {
      return [];
    }
    if (error instanceof PrietyError) {
      throw error;
    }
    const normalized = normalizeError(error, 'PRESET_INVALID', 500);
    throw new PrietyError(
      `Failed to load presets from ${dirPath}: ${normalized.message}`,
      'PRESET_INVALID',
      500,
    );
  }
}

async function loadPresetsFromBundleFile(filePath: string): Promise<SkillPreset[]> {
  try {
    const rawText = await fs.readFile(filePath, 'utf8');
    const parsed: unknown = JSON.parse(rawText);

    if (Array.isArray(parsed)) {
      return parsed.map((item, idx) => parsePresetObject(item, `preset-${idx + 1}`, filePath));
    }

    if (typeof parsed === 'object' && parsed !== null) {
      const record = parsed as Record<string, unknown>;
      return Object.entries(record).map(([key, value]) =>
        parsePresetObject(value, key, filePath),
      );
    }

    throw new PrietyError(
      `Invalid presets file at ${filePath}: expected an array or object map.`,
      'PRESET_INVALID',
      400,
    );
  } catch (error) {
    const nodeErr = error as NodeJS.ErrnoException;
    if (nodeErr.code === 'ENOENT') {
      return [];
    }
    if (error instanceof PrietyError) {
      throw error;
    }
    const normalized = normalizeError(error, 'PRESET_INVALID', 500);
    throw new PrietyError(
      `Failed to parse presets file ${filePath}: ${normalized.message}`,
      'PRESET_INVALID',
      500,
    );
  }
}

/**
 * Discovers user and package presets dynamically without hardcoding fixed skill sets.
 */
export async function discoverPresets(projectRoot: string): Promise<SkillPreset[]> {
  try {
    const packageRoot = resolvePackageRoot();
    const sources: SkillPreset[][] = [
      await loadPresetsFromDir(path.join(packageRoot, 'presets')),
      await loadPresetsFromDir(path.join(getPrietyDir(projectRoot), 'presets')),
      await loadPresetsFromBundleFile(path.join(projectRoot, 'priety.presets.json')),
    ];

    const byName = new Map<string, SkillPreset>();
    for (const list of sources) {
      for (const preset of list) {
        byName.set(preset.name, preset);
      }
    }

    return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    if (error instanceof PrietyError) {
      throw error;
    }
    const normalized = normalizeError(error, 'PRESET_INVALID', 500);
    throw new PrietyError(normalized.message, 'PRESET_INVALID', normalized.status);
  }
}

/**
 * Validates that every skill referenced by a preset exists in the discovered catalog.
 */
export function validatePreset(preset: SkillPreset, catalog: SkillCatalog): PresetValidationResult {
  const resolvedSkills: DiscoveredSkill[] = [];
  const missingSkillIds: PresetValidationResult['missingSkillIds'] = [];

  for (const skillId of preset.skills) {
    const found = catalog.byId.get(skillId);
    if (found) {
      resolvedSkills.push(found);
    } else {
      missingSkillIds.push({
        skillId,
        suggestions: suggestSimilarSkills(catalog, skillId, 5),
      });
    }
  }

  return {
    preset,
    resolvedSkills,
    missingSkillIds,
  };
}

/**
 * Applies a preset by name, validating all skill dependencies first.
 */
export async function applyPreset(
  presetName: string,
  catalog: SkillCatalog,
  options: { projectRoot: string; force?: boolean },
): Promise<InstallBatchResult> {
  try {
    const presets = await discoverPresets(options.projectRoot);
    const preset = presets.find((p) => p.name === presetName);
    if (!preset) {
      const available = presets.map((p) => p.name).join(', ');
      throw new PrietyError(
        `Preset "${presetName}" not found.${available ? ` Available presets: ${available}` : ' No presets defined in .priety/presets/ or priety.presets.json.'}`,
        'PRESET_NOT_FOUND',
        404,
      );
    }

    const validation = validatePreset(preset, catalog);
    if (validation.missingSkillIds.length > 0) {
      const lines = validation.missingSkillIds.map((missing) => {
        const hint =
          missing.suggestions.length > 0
            ? ` (suggestions: ${missing.suggestions.join(', ')})`
            : '';
        return `  - ${missing.skillId}${hint}`;
      });
      throw new PrietyError(
        `Preset "${preset.name}" references missing skill dependencies:\n${lines.join('\n')}`,
        'PRESET_MISSING_SKILL',
        404,
      );
    }

    return await installSkills(
      catalog,
      validation.resolvedSkills.map((s) => s.id),
      { projectRoot: options.projectRoot, force: options.force },
    );
  } catch (error) {
    if (error instanceof PrietyError) {
      throw error;
    }
    const normalized = normalizeError(error, 'INSTALL_FAILED', 500);
    throw new PrietyError(normalized.message, 'INSTALL_FAILED', normalized.status);
  }
}
