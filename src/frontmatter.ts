import { SkillFrontmatter, SkillMetadataValidation } from './types.js';

export interface ParsedSkillDocument {
  frontmatter: SkillFrontmatter;
  validation: SkillMetadataValidation;
  body: string;
}

const UPPERCASE_WORDS = new Set(['ai', 'api', 'cli', 'css', 'db', 'ui', 'ux', '3d', '2d', 'vr', 'ar', 'mcp', 'sdk', 'sql', 'aws', 'gcp', 'ios', 'seo', 'a11y', 'llm', 'ml', 'ci', 'cd']);

/**
 * Derives a clean human-readable display name from a skill folder ID.
 */
export function formatDisplayNameFromId(id: string): string {
  const parts = id.split(/[-_]+/).filter((part) => part.length > 0);
  if (parts.length === 0) {
    return id;
  }
  return parts
    .map((part) => {
      const lower = part.toLowerCase();
      if (UPPERCASE_WORDS.has(lower)) {
        return lower.toUpperCase();
      }
      if (/^\d+$/.test(part)) {
        return part;
      }
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(' ');
}

function unquoteYamlScalar(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
      return trimmed
        .slice(1, -1)
        .replace(/\\"/g, '"')
        .replace(/\\n/g, '\n')
        .replace(/\\\\/g, '\\');
    }
    if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
      return trimmed.slice(1, -1).replace(/''/g, "'");
    }
  }
  return trimmed;
}

function parseInlineArray(value: string): string[] {
  const inner = value.slice(1, -1).trim();
  if (inner.length === 0) {
    return [];
  }
  const items: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < inner.length; i++) {
    const ch = inner.charAt(i);
    if (quote !== null) {
      if (ch === quote && inner.charAt(i - 1) !== '\\') {
        quote = null;
      }
      current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === ',') {
      const cleaned = unquoteYamlScalar(current);
      if (cleaned.length > 0) {
        items.push(cleaned);
      }
      current = '';
    } else {
      current += ch;
    }
  }

  const tail = unquoteYamlScalar(current);
  if (tail.length > 0) {
    items.push(tail);
  }
  return items;
}

function getIndent(line: string): number {
  let count = 0;
  while (count < line.length && (line.charAt(count) === ' ' || line.charAt(count) === '\t')) {
    count++;
  }
  return count;
}

function parseYamlBlock(yamlText: string): Record<string, string | string[]> {
  const lines = yamlText.split(/\r?\n/);
  const result: Record<string, string | string[]> = {};

  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      i++;
      continue;
    }

    const keyMatch = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!keyMatch) {
      i++;
      continue;
    }

    const key = (keyMatch[1] ?? '').trim();
    const rawRest = (keyMatch[2] ?? '').trim();

    // Block scalar (> or |)
    if (rawRest === '>' || rawRest === '>-' || rawRest === '|' || rawRest === '|-') {
      const isFolded = rawRest.startsWith('>');
      const blockLines: string[] = [];
      let j = i + 1;
      while (j < lines.length) {
        const nextLine = lines[j] ?? '';
        if (nextLine.trim().length === 0) {
          blockLines.push('');
          j++;
          continue;
        }
        if (getIndent(nextLine) === 0) {
          break;
        }
        blockLines.push(nextLine.trim());
        j++;
      }
      const joined = isFolded
        ? blockLines.filter((l) => l.length > 0).join(' ')
        : blockLines.join('\n').trim();
      result[key] = joined;
      i = j;
      continue;
    }

    // Inline array: [a, b, c]
    if (rawRest.startsWith('[') && rawRest.endsWith(']')) {
      result[key] = parseInlineArray(rawRest);
      i++;
      continue;
    }

    // Empty value followed by list items or nested lines
    if (rawRest.length === 0) {
      const listItems: string[] = [];
      let j = i + 1;
      while (j < lines.length) {
        const nextLine = lines[j] ?? '';
        const nextTrimmed = nextLine.trim();
        if (nextTrimmed.length === 0) {
          j++;
          continue;
        }
        if (/^-\s+/.test(nextTrimmed)) {
          listItems.push(unquoteYamlScalar(nextTrimmed.replace(/^-\s+/, '')));
          j++;
          continue;
        }
        if (getIndent(nextLine) > 0 && !/^[A-Za-z0-9_-]+\s*:/.test(nextTrimmed)) {
          listItems.push(unquoteYamlScalar(nextTrimmed));
          j++;
          continue;
        }
        break;
      }
      result[key] = listItems.length > 0 ? listItems : '';
      i = j;
      continue;
    }

    // Standard scalar, potentially wrapped across indented continuation lines
    const parts: string[] = [rawRest];
    let j = i + 1;
    const startsWithQuote = rawRest.startsWith('"') || rawRest.startsWith("'");
    const endsWithMatchingQuote =
      (rawRest.startsWith('"') && rawRest.endsWith('"') && rawRest.length >= 2) ||
      (rawRest.startsWith("'") && rawRest.endsWith("'") && rawRest.length >= 2);

    while (j < lines.length) {
      const nextLine = lines[j] ?? '';
      const nextTrimmed = nextLine.trim();
      if (nextTrimmed.length === 0) {
        break;
      }
      if (getIndent(nextLine) > 0 && !/^-\s+/.test(nextTrimmed)) {
        if (startsWithQuote && endsWithMatchingQuote) {
          break;
        }
        parts.push(nextTrimmed);
        j++;
        continue;
      }
      break;
    }

    result[key] = unquoteYamlScalar(parts.join(' '));
    i = j;
  }

  return result;
}

function asString(value: string | string[] | undefined): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (Array.isArray(value) && value.length > 0) {
    return value.join(', ');
  }
  return undefined;
}

function asStringArray(value: string | string[] | undefined): string[] | undefined {
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  }
  return undefined;
}

/**
 * Parses a SKILL.md document, extracting YAML frontmatter when present
 * and validating available metadata without mutating the source file.
 */
export function parseSkillDocument(content: string): ParsedSkillDocument {
  const issues: string[] = [];
  const normalized = content.replace(/^\uFEFF/, '');

  if (normalized.trim().length === 0) {
    issues.push('SKILL.md is empty');
    return {
      frontmatter: { raw: {} },
      validation: { valid: false, hasFrontmatter: false, issues },
      body: '',
    };
  }

  const fmMatch = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(normalized);
  if (!fmMatch) {
    const startsWithFence = /^---[ \t]*(?:\r?\n|$)/.test(normalized);
    if (startsWithFence) {
      issues.push('Unclosed YAML frontmatter block');
    } else {
      issues.push('Missing YAML frontmatter block');
    }
    return {
      frontmatter: { raw: {} },
      validation: { valid: false, hasFrontmatter: false, issues },
      body: normalized,
    };
  }

  const yamlText = fmMatch[1] ?? '';
  const body = normalized.slice(fmMatch[0].length);
  const raw = parseYamlBlock(yamlText);

  const name = asString(raw['name']);
  const description = asString(raw['description']);

  if (!name) {
    issues.push('Missing frontmatter "name" field');
  }
  if (!description) {
    issues.push('Missing frontmatter "description" field');
  }

  const frontmatter: SkillFrontmatter = {
    id: asString(raw['id']),
    name,
    description,
    category: asString(raw['category']),
    risk: asString(raw['risk']),
    source: asString(raw['source']),
    author: asString(raw['author']),
    version: asString(raw['version']),
    tags: asStringArray(raw['tags']),
    tools: asStringArray(raw['tools']),
    dateAdded: asString(raw['date_added']),
    raw,
  };

  return {
    frontmatter,
    validation: {
      valid: issues.length === 0,
      hasFrontmatter: true,
      issues,
    },
    body,
  };
}
