import fs from 'node:fs/promises';
import path from 'node:path';
import { PrietyError, normalizeError } from './errors.js';
import { listInstalledSkills } from './manifest.js';
import { toPosixPath } from './paths.js';
import { AgentAdapter, AgentAdapterResult, InstalledSkillInfo } from './types.js';

const START_MARKER = '<!-- priety:skills:start -->';
const END_MARKER = '<!-- priety:skills:end -->';

function buildManagedSkillsBlock(installedSkills: InstalledSkillInfo[]): string {
  const lines: string[] = [START_MARKER, '## Installed Priety Skills', ''];

  if (installedSkills.length === 0) {
    lines.push('_No skills currently installed._');
  } else {
    lines.push(
      'The following skills are installed in this project. Read the linked `SKILL.md` before applying a skill:',
      '',
    );
    const sorted = [...installedSkills].sort((a, b) => a.id.localeCompare(b.id));
    for (const skill of sorted) {
      const relPath = toPosixPath(skill.skillMdRelativePath);
      const desc = skill.description ? ` — ${skill.description}` : '';
      lines.push(`- **${skill.id}** (${skill.name}): [\`${relPath}\`](${relPath})${desc}`);
    }
  }

  lines.push('', END_MARKER);
  return lines.join('\n');
}

function mergeManagedBlock(existingContent: string | null, managedBlock: string, title: string): string {
  if (existingContent === null || existingContent.trim().length === 0) {
    return `# ${title}\n\n${managedBlock}\n`;
  }

  const startIdx = existingContent.indexOf(START_MARKER);
  const endIdx = existingContent.indexOf(END_MARKER);

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = existingContent.slice(0, startIdx).replace(/\s+$/, '');
    const after = existingContent.slice(endIdx + END_MARKER.length).replace(/^\s+/, '');
    const sections = [before, managedBlock, after].filter((part) => part.length > 0);
    return `${sections.join('\n\n')}\n`;
  }

  const trimmed = existingContent.replace(/\s+$/, '');
  return `${trimmed}\n\n${managedBlock}\n`;
}

export abstract class MarkdownRegistryAdapter implements AgentAdapter {
  public abstract readonly name: string;
  public abstract readonly filename: string;
  protected abstract readonly defaultHeading: string;

  public async sync(
    projectRoot: string,
    installedSkills: InstalledSkillInfo[],
  ): Promise<AgentAdapterResult> {
    const targetFile = path.join(projectRoot, this.filename);
    try {
      let existing: string | null = null;
      try {
        existing = await fs.readFile(targetFile, 'utf8');
      } catch (error) {
        const nodeErr = error as NodeJS.ErrnoException;
        if (nodeErr.code !== 'ENOENT') {
          throw error;
        }
      }

      if (existing === null && installedSkills.length === 0) {
        return {
          adapterName: this.name,
          targetFile,
          registeredSkillCount: 0,
        };
      }

      const block = buildManagedSkillsBlock(installedSkills);
      const nextContent = mergeManagedBlock(existing, block, this.defaultHeading);
      await fs.writeFile(targetFile, nextContent, 'utf8');

      return {
        adapterName: this.name,
        targetFile,
        registeredSkillCount: installedSkills.length,
      };
    } catch (error) {
      const normalized = normalizeError(error, 'ADAPTER_FAILED', 500);
      throw new PrietyError(
        `Adapter ${this.name} failed updating ${targetFile}: ${normalized.message}`,
        'ADAPTER_FAILED',
        500,
      );
    }
  }
}

export class AgentsMdAdapter extends MarkdownRegistryAdapter {
  public readonly name = 'agents-md';
  public readonly filename = 'AGENTS.md';
  protected readonly defaultHeading = 'AGENTS';
}

export class GeminiMdAdapter extends MarkdownRegistryAdapter {
  public readonly name = 'gemini-md';
  public readonly filename = 'GEMINI.md';
  protected readonly defaultHeading = 'GEMINI';
}

export class AgentAdapterRegistry {
  private readonly adapters: AgentAdapter[];

  public constructor(adapters: AgentAdapter[] = [new AgentsMdAdapter(), new GeminiMdAdapter()]) {
    this.adapters = adapters;
  }

  public async syncAll(projectRoot: string): Promise<AgentAdapterResult[]> {
    try {
      const installedSkills = await listInstalledSkills(projectRoot);
      const results: AgentAdapterResult[] = [];
      for (const adapter of this.adapters) {
        results.push(await adapter.sync(projectRoot, installedSkills));
      }
      return results;
    } catch (error) {
      const normalized = normalizeError(error, 'ADAPTER_FAILED', 500);
      throw new PrietyError(normalized.message, 'ADAPTER_FAILED', normalized.status);
    }
  }
}
