#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSkillCatalog, searchSkills, suggestSimilarSkills } from './catalog.js';
import { PrietyError, normalizeError } from './errors.js';
import { installSkills, removeSkill, updateInstalledSkills } from './installer.js';
import { promptInteractiveSkillSelection } from './interactive.js';
import { listInstalledSkills } from './manifest.js';
import { resolvePackageRoot } from './paths.js';
import { applyPreset, discoverPresets, validatePreset } from './presets.js';
import { DiscoveredSkill, SkillCatalog } from './types.js';

interface ParsedCliArgs {
  positionals: string[];
  flags: {
    json: boolean;
    force: boolean;
    help: boolean;
    version: boolean;
    validate: boolean;
    preset?: string;
    cwd?: string;
  };
}

function parseArgs(argv: string[]): ParsedCliArgs {
  const positionals: string[] = [];
  const flags: ParsedCliArgs['flags'] = {
    json: false,
    force: false,
    help: false,
    version: false,
    validate: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '--json') {
      flags.json = true;
    } else if (arg === '--force' || arg === '-f') {
      flags.force = true;
    } else if (arg === '--help' || arg === '-h') {
      flags.help = true;
    } else if (arg === '--version' || arg === '-v') {
      flags.version = true;
    } else if (arg === '--validate') {
      flags.validate = true;
    } else if (arg === '--preset' || arg === '-p') {
      const value = argv[i + 1];
      if (!value || value.startsWith('-')) {
        throw new PrietyError('Flag --preset requires a preset name.', 'INVALID_ARGUMENT', 400);
      }
      flags.preset = value;
      i++;
    } else if (arg === '--cwd') {
      const value = argv[i + 1];
      if (!value || value.startsWith('-')) {
        throw new PrietyError('Flag --cwd requires a directory path.', 'INVALID_ARGUMENT', 400);
      }
      flags.cwd = path.resolve(value);
      i++;
    } else if (arg.startsWith('-')) {
      throw new PrietyError(`Unknown option: ${arg}`, 'INVALID_ARGUMENT', 400);
    } else {
      positionals.push(arg);
    }
  }

  return { positionals, flags };
}

function printHelp(): void {
  const lines = [
    'priety - Dynamic agent skill library CLI',
    '',
    'Usage:',
    '  priety install [preset|skill-id...]        Install a preset (e.g. frontend-level-low) or skill IDs',
    '  priety list [--json] [--validate]          List all discovered skills',
    '  priety search <keyword> [--json]           Search skills by ID, name, or description',
    '  priety create skill-md [skill-id...]       Install one or more skills (interactive if omitted)',
    '  priety create skill-md --preset <name>     Install all skills defined in a preset',
    '  priety installed [--json]                  Show skills installed in the current project',
    '  priety remove skill <skill-id>             Uninstall a skill and update agent registrations',
    '  priety update [skill-id] [--force]         Update installed skills while protecting local edits',
    '  priety preset list                         List available presets',
    '  priety preset validate <name>              Validate preset dependencies against catalog',
    '  priety preset apply <name> [--force]       Install all skills in a preset',
    '  priety verify [--json]                     Audit discovered skills, metadata, and duplicates',
    '',
    'Options:',
    '  --cwd <path>      Target project directory (defaults to current working directory)',
    '  --force, -f       Overwrite locally modified files during install/update',
    '  --json            Output machine-readable JSON',
    '  --help, -h        Show help',
    '  --version, -v     Show version',
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
}

function formatSkillSummary(skill: DiscoveredSkill): string {
  const desc = skill.description
    ? ` — ${skill.description.slice(0, 90)}${skill.description.length > 90 ? '…' : ''}`
    : '';
  const nestedNote = skill.relativePath !== skill.id ? ` [${skill.relativePath}]` : '';
  return `  ${skill.id}${nestedNote} (${skill.name})${desc}`;
}

function printDuplicateWarnings(catalog: SkillCatalog): void {
  if (catalog.report.duplicateIds.length === 0) {
    return;
  }
  process.stderr.write('Warning: duplicate skill IDs detected:\n');
  for (const dup of catalog.report.duplicateIds) {
    process.stderr.write(`  - ${dup.id}: ${dup.paths.join(', ')}\n`);
  }
}

async function handleList(catalog: SkillCatalog, flags: ParsedCliArgs['flags']): Promise<void> {
  printDuplicateWarnings(catalog);

  if (flags.json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          count: catalog.skills.length,
          report: catalog.report,
          skills: catalog.skills.map((s) => ({
            id: s.id,
            name: s.name,
            description: s.description,
            relativePath: s.relativePath,
            files: s.files.length,
            validMetadata: s.validation.valid,
          })),
        },
        null,
        2,
      )}\n`,
    );
    return;
  }

  process.stdout.write(`Discovered ${catalog.skills.length} skills from ${catalog.report.skillsRoot}:\n\n`);
  for (const skill of catalog.skills) {
    process.stdout.write(`${formatSkillSummary(skill)}\n`);
  }

  if (flags.validate && catalog.report.invalidMetadataSkills.length > 0) {
    process.stdout.write('\nMetadata validation notices:\n');
    for (const item of catalog.report.invalidMetadataSkills) {
      process.stdout.write(`  - ${item.id} (${item.relativePath}): ${item.issues.join('; ')}\n`);
    }
  }
}

async function handleSearch(
  catalog: SkillCatalog,
  keyword: string | undefined,
  flags: ParsedCliArgs['flags'],
): Promise<void> {
  if (!keyword || keyword.trim().length === 0) {
    throw new PrietyError('Usage: priety search <keyword>', 'INVALID_ARGUMENT', 400);
  }
  const matches = searchSkills(catalog, keyword);

  if (flags.json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          keyword,
          count: matches.length,
          skills: matches.map((s) => ({
            id: s.id,
            name: s.name,
            description: s.description,
            relativePath: s.relativePath,
          })),
        },
        null,
        2,
      )}\n`,
    );
    return;
  }

  if (matches.length === 0) {
    process.stdout.write(`No skills matched "${keyword}".\n`);
    return;
  }

  process.stdout.write(`Found ${matches.length} matching skill(s) for "${keyword}":\n\n`);
  for (const skill of matches) {
    process.stdout.write(`${formatSkillSummary(skill)}\n`);
  }
}

async function handleInstall(
  catalog: SkillCatalog,
  targets: string[],
  projectRoot: string,
  flags: ParsedCliArgs['flags'],
): Promise<void> {
  if (flags.preset) {
    await handleCreateSkillMd(catalog, [], projectRoot, flags);
    return;
  }

  if (targets.length === 0) {
    await handleCreateSkillMd(catalog, [], projectRoot, flags);
    return;
  }

  const presets = await discoverPresets(projectRoot);
  const firstTarget = targets[0] ?? '';

  if (targets.length === 1) {
    const matchedPreset = presets.find((p) => p.name === firstTarget);
    if (matchedPreset) {
      await handleCreateSkillMd(catalog, [], projectRoot, {
        ...flags,
        preset: matchedPreset.name,
      });
      return;
    }

    if (!catalog.byId.has(firstTarget)) {
      const skillSuggestions = suggestSimilarSkills(catalog, firstTarget, 5);
      const presetNames = presets.map((p) => p.name);
      const parts: string[] = [`Unknown preset or skill "${firstTarget}".`];
      if (presetNames.length > 0) {
        parts.push(`Available presets: ${presetNames.join(', ')}`);
      }
      if (skillSuggestions.length > 0) {
        parts.push(`Similar skills: ${skillSuggestions.join(', ')}`);
      }
      throw new PrietyError(parts.join('\n'), 'SKILL_NOT_FOUND', 404);
    }
  }

  await handleCreateSkillMd(catalog, targets, projectRoot, flags);
}

async function handleCreateSkillMd(
  catalog: SkillCatalog,
  skillArgs: string[],
  projectRoot: string,
  flags: ParsedCliArgs['flags'],
): Promise<void> {
  printDuplicateWarnings(catalog);

  if (flags.preset) {
    const batch = await applyPreset(flags.preset, catalog, {
      projectRoot,
      force: flags.force,
    });
    if (flags.json) {
      process.stdout.write(`${JSON.stringify(batch, null, 2)}\n`);
      return;
    }
    process.stdout.write(`Applied preset "${flags.preset}":\n`);
    for (const item of batch.installed) {
      process.stdout.write(
        `  + ${item.skillId} -> .priety/skills/${item.skillId}/ (${item.filesCopied} files)\n`,
      );
    }
    for (const adapter of batch.adapters) {
      process.stdout.write(
        `  * Updated ${path.basename(adapter.targetFile)} (${adapter.registeredSkillCount} registered)\n`,
      );
    }
    return;
  }

  const chosenIds =
    skillArgs.length > 0 ? skillArgs : await promptInteractiveSkillSelection(catalog);

  if (chosenIds.length === 0) {
    process.stdout.write('No skills selected.\n');
    return;
  }

  const batch = await installSkills(catalog, chosenIds, {
    projectRoot,
    force: flags.force,
  });

  if (flags.json) {
    process.stdout.write(`${JSON.stringify(batch, null, 2)}\n`);
    return;
  }

  for (const item of batch.installed) {
    const verb = item.overwritten ? 'Reinstalled' : 'Installed';
    process.stdout.write(
      `${verb} "${item.skillId}" into .priety/skills/${item.skillId}/ (${item.filesCopied} files)\n`,
    );
  }
  for (const adapter of batch.adapters) {
    process.stdout.write(
      `Updated ${path.basename(adapter.targetFile)} (${adapter.registeredSkillCount} skill(s) registered)\n`,
    );
  }
}

async function handleInstalled(projectRoot: string, flags: ParsedCliArgs['flags']): Promise<void> {
  const installed = await listInstalledSkills(projectRoot);

  if (flags.json) {
    process.stdout.write(`${JSON.stringify({ count: installed.length, skills: installed }, null, 2)}\n`);
    return;
  }

  if (installed.length === 0) {
    process.stdout.write('No Priety skills are installed in this project.\n');
    return;
  }

  process.stdout.write(`Installed skills (${installed.length}):\n\n`);
  for (const skill of installed) {
    const modifiedNote =
      skill.locallyModifiedFiles.length > 0
        ? ` [modified: ${skill.locallyModifiedFiles.length} file(s)]`
        : '';
    process.stdout.write(
      `  ${skill.id} (${skill.name}) — ${skill.skillMdRelativePath} (${skill.fileCount} files)${modifiedNote}\n`,
    );
  }
}

async function handleRemove(
  rest: string[],
  projectRoot: string,
  flags: ParsedCliArgs['flags'],
): Promise<void> {
  const skillId = rest[0] === 'skill' ? rest[1] : rest[0];
  if (!skillId) {
    throw new PrietyError('Usage: priety remove skill <skill-id>', 'INVALID_ARGUMENT', 400);
  }

  const outcome = await removeSkill(skillId, { projectRoot });
  if (flags.json) {
    process.stdout.write(`${JSON.stringify(outcome, null, 2)}\n`);
    return;
  }

  process.stdout.write(`Removed skill "${outcome.removed.skillId}" from .priety/skills/.\n`);
  for (const adapter of outcome.adapters) {
    process.stdout.write(
      `Updated ${path.basename(adapter.targetFile)} (${adapter.registeredSkillCount} skill(s) registered)\n`,
    );
  }
}

async function handleUpdate(
  catalog: SkillCatalog,
  skillId: string | undefined,
  projectRoot: string,
  flags: ParsedCliArgs['flags'],
): Promise<void> {
  const batch = await updateInstalledSkills(catalog, {
    projectRoot,
    skillId,
    force: flags.force,
  });

  if (flags.json) {
    process.stdout.write(`${JSON.stringify(batch, null, 2)}\n`);
    return;
  }

  if (batch.updated.length === 0) {
    process.stdout.write('No installed skills to update.\n');
    return;
  }

  for (const res of batch.updated) {
    if (res.missingFromCatalog) {
      process.stdout.write(
        `! ${res.skillId}: not found in bundled catalog; left local files untouched.\n`,
      );
      continue;
    }
    process.stdout.write(
      `Updated "${res.skillId}": ${res.updatedFiles.length} updated, ${res.addedFiles.length} added, ${res.preservedModifiedFiles.length} locally modified file(s) protected.\n`,
    );
    if (res.preservedModifiedFiles.length > 0) {
      process.stdout.write(
        `  Protected local changes: ${res.preservedModifiedFiles.join(', ')}\n`,
      );
    }
  }
}

async function handlePreset(
  catalog: SkillCatalog,
  rest: string[],
  projectRoot: string,
  flags: ParsedCliArgs['flags'],
): Promise<void> {
  const sub = rest[0] ?? 'list';

  if (sub === 'list') {
    const presets = await discoverPresets(projectRoot);
    if (flags.json) {
      process.stdout.write(`${JSON.stringify({ count: presets.length, presets }, null, 2)}\n`);
      return;
    }
    if (presets.length === 0) {
      process.stdout.write(
        'No presets found. Create presets in .priety/presets/<name>.json or priety.presets.json.\n',
      );
      return;
    }
    process.stdout.write(`Available presets (${presets.length}):\n\n`);
    for (const preset of presets) {
      process.stdout.write(
        `  ${preset.name} (${preset.skills.length} skills)${preset.description ? ` — ${preset.description}` : ''}\n`,
      );
    }
    return;
  }

  if (sub === 'validate') {
    const name = rest[1];
    if (!name) {
      throw new PrietyError('Usage: priety preset validate <name>', 'INVALID_ARGUMENT', 400);
    }
    const presets = await discoverPresets(projectRoot);
    const preset = presets.find((p) => p.name === name);
    if (!preset) {
      throw new PrietyError(`Preset "${name}" not found.`, 'PRESET_NOT_FOUND', 404);
    }
    const result = validatePreset(preset, catalog);
    if (flags.json) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else if (result.missingSkillIds.length === 0) {
      process.stdout.write(
        `Preset "${preset.name}" is valid (${result.resolvedSkills.length}/${preset.skills.length} skills resolved).\n`,
      );
    } else {
      const lines = result.missingSkillIds.map(
        (m) =>
          `  - ${m.skillId}${m.suggestions.length > 0 ? ` (suggestions: ${m.suggestions.join(', ')})` : ''}`,
      );
      throw new PrietyError(
        `Preset "${preset.name}" has missing skill dependencies:\n${lines.join('\n')}`,
        'PRESET_MISSING_SKILL',
        404,
      );
    }
    return;
  }

  if (sub === 'apply') {
    const name = rest[1];
    if (!name) {
      throw new PrietyError('Usage: priety preset apply <name>', 'INVALID_ARGUMENT', 400);
    }
    await handleCreateSkillMd(catalog, [], projectRoot, { ...flags, preset: name });
    return;
  }

  throw new PrietyError(`Unknown preset subcommand "${sub}".`, 'INVALID_ARGUMENT', 400);
}

async function handleVerify(catalog: SkillCatalog, flags: ParsedCliArgs['flags']): Promise<void> {
  if (flags.json) {
    process.stdout.write(`${JSON.stringify(catalog.report, null, 2)}\n`);
    return;
  }

  const r = catalog.report;
  process.stdout.write(`Priety Skill Library Verification Report\n`);
  process.stdout.write(`  Skills root:                  ${r.skillsRoot}\n`);
  process.stdout.write(`  Directories scanned:          ${r.totalDirectoriesScanned}\n`);
  process.stdout.write(`  Valid SKILL.md skills:        ${r.validSkillCount}\n`);
  process.stdout.write(`  Total files in skills/:       ${r.totalFilesInSkills}\n`);
  process.stdout.write(
    `  Top-level w/o direct SKILL.md: ${r.topLevelFoldersWithoutDirectSkillMd.length}\n`,
  );
  for (const folder of r.topLevelFoldersWithoutDirectSkillMd) {
    const kind = folder.hasNestedSkills ? 'contains nested skills' : 'non-skill folder';
    process.stdout.write(
      `    - ${folder.relativePath} (${kind}, ${folder.fileCount} files)\n`,
    );
  }
  process.stdout.write(`  Duplicate skill IDs:          ${r.duplicateIds.length}\n`);
  for (const dup of r.duplicateIds) {
    process.stdout.write(`    - ${dup.id}: ${dup.paths.join(', ')}\n`);
  }
  process.stdout.write(`  Metadata validation issues:   ${r.invalidMetadataSkills.length}\n`);
  for (const invalid of r.invalidMetadataSkills) {
    process.stdout.write(
      `    - ${invalid.id} (${invalid.relativePath}): ${invalid.issues.join('; ')}\n`,
    );
  }
}

export async function runCli(argv: string[]): Promise<number> {
  try {
    const { positionals, flags } = parseArgs(argv);

    if (flags.version) {
      const pkgPath = path.join(resolvePackageRoot(), 'package.json');
      const raw = await fs.readFile(pkgPath, 'utf8');
      const parsed = JSON.parse(raw) as { version?: string };
      process.stdout.write(`${parsed.version ?? '1.0.0'}\n`);
      return 0;
    }

    if (flags.help || positionals.length === 0) {
      printHelp();
      return 0;
    }

    const projectRoot = flags.cwd ?? process.cwd();
    const command = positionals[0] ?? '';
    const rest = positionals.slice(1);

    if (command === 'installed') {
      await handleInstalled(projectRoot, flags);
      return 0;
    }

    if (command === 'remove') {
      await handleRemove(rest, projectRoot, flags);
      return 0;
    }

    const catalog = await loadSkillCatalog({ projectRoot });

    if (command === 'list') {
      await handleList(catalog, flags);
      return 0;
    }

    if (command === 'search') {
      await handleSearch(catalog, rest[0], flags);
      return 0;
    }

    if (command === 'install') {
      await handleInstall(catalog, rest, projectRoot, flags);
      return 0;
    }

    if (command === 'create') {
      if (rest[0] !== 'skill-md') {
        throw new PrietyError(
          `Unknown create target "${rest[0] ?? ''}". Expected: priety create skill-md [skill-id...]`,
          'INVALID_ARGUMENT',
          400,
        );
      }
      await handleCreateSkillMd(catalog, rest.slice(1), projectRoot, flags);
      return 0;
    }

    if (command === 'update') {
      await handleUpdate(catalog, rest[0], projectRoot, flags);
      return 0;
    }

    if (command === 'preset') {
      await handlePreset(catalog, rest, projectRoot, flags);
      return 0;
    }

    if (command === 'verify') {
      await handleVerify(catalog, flags);
      return 0;
    }

    throw new PrietyError(
      `Unknown command "${command}". Run "priety --help" for usage.`,
      'INVALID_ARGUMENT',
      400,
    );
  } catch (error) {
    const appErr = normalizeError(error, 'UNKNOWN_ERROR', 500);
    process.stderr.write(`Error [${appErr.code}]: ${appErr.message}\n`);
    return 1;
  }
}

function isCliEntrypoint(): boolean {
  const argPath = process.argv[1];
  if (!argPath) {
    return false;
  }
  try {
    return realpathSync(argPath) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return argPath.endsWith('cli.js') || argPath.endsWith('cli.ts');
  }
}

if (isCliEntrypoint()) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
