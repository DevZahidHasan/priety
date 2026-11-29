import readline from 'node:readline';
import { searchSkills } from './catalog.js';
import { PrietyError } from './errors.js';
import { DiscoveredSkill, SkillCatalog } from './types.js';

interface KeyEvent {
  name?: string;
  ctrl?: boolean;
  meta?: boolean;
  sequence?: string;
}

const PAGE_SIZE = 12;

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) {
    return text;
  }
  return `${text.slice(0, Math.max(0, maxLen - 1))}…`;
}

/**
 * Opens an interactive terminal UI allowing the user to search and select
 * one or multiple discovered skills.
 */
export async function promptInteractiveSkillSelection(
  catalog: SkillCatalog,
): Promise<string[]> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new PrietyError(
      'Interactive selection requires a TTY terminal. Pass one or more skill IDs: "priety create skill-md <skill-id>".',
      'INVALID_ARGUMENT',
      400,
    );
  }

  return await new Promise<string[]>((resolve, reject) => {
    let query = '';
    let cursor = 0;
    let scrollOffset = 0;
    const selectedIds = new Set<string>();
    let filtered: DiscoveredSkill[] = catalog.skills;

    const stdin = process.stdin;
    const stdout = process.stdout;
    const wasRaw = Boolean(stdin.isRaw);

    readline.emitKeypressEvents(stdin);
    stdin.setRawMode(true);
    stdin.resume();

    const cleanup = (): void => {
      stdin.removeListener('keypress', onKeypress);
      stdin.setRawMode(wasRaw);
      stdin.pause();
      stdout.write('\x1B[?25h\n');
    };

    const refreshFilter = (): void => {
      filtered = query.length === 0 ? catalog.skills : searchSkills(catalog, query);
      if (filtered.length === 0) {
        cursor = 0;
        scrollOffset = 0;
      } else {
        cursor = Math.min(cursor, filtered.length - 1);
        if (cursor < scrollOffset) {
          scrollOffset = cursor;
        } else if (cursor >= scrollOffset + PAGE_SIZE) {
          scrollOffset = cursor - PAGE_SIZE + 1;
        }
      }
    };

    const render = (): void => {
      const cols = Math.max(60, stdout.columns ?? 80);
      const lines: string[] = [];

      lines.push(
        `\x1B[1mPriety Skill Selector\x1B[0m (${catalog.skills.length} discovered, ${selectedIds.size} selected)`,
      );
      lines.push(
        `Search: \x1B[36m${query || '(type to filter)'}\x1B[0m`,
      );
      lines.push(
        '\x1B[2mControls: ↑/↓ move · Space toggle · Enter install · Esc/Ctrl+C cancel\x1B[0m',
      );
      lines.push('');

      if (filtered.length === 0) {
        lines.push('  No matching skills found.');
      } else {
        const end = Math.min(filtered.length, scrollOffset + PAGE_SIZE);
        for (let idx = scrollOffset; idx < end; idx++) {
          const skill = filtered[idx];
          if (!skill) {
            continue;
          }
          const isCursor = idx === cursor;
          const isSelected = selectedIds.has(skill.id);
          const pointer = isCursor ? '\x1B[36m>\x1B[0m' : ' ';
          const checkbox = isSelected ? '\x1B[32m[x]\x1B[0m' : '[ ]';
          const descBudget = Math.max(15, cols - skill.id.length - 14);
          const desc = skill.description ? ` - ${truncate(skill.description, descBudget)}` : '';
          const label = isCursor ? `\x1B[1m${skill.id}\x1B[0m` : skill.id;
          lines.push(`${pointer} ${checkbox} ${label}\x1B[2m${desc}\x1B[0m`);
        }

        if (filtered.length > PAGE_SIZE) {
          lines.push(
            `\x1B[2m  Showing ${scrollOffset + 1}-${end} of ${filtered.length} matches\x1B[0m`,
          );
        }
      }

      stdout.write('\x1B[?25l\x1B[2J\x1B[H');
      stdout.write(lines.join('\n'));
    };

    const onKeypress = (_str: string, key: KeyEvent): void => {
      if (key.ctrl && key.name === 'c') {
        cleanup();
        reject(new PrietyError('Skill selection cancelled by user.', 'INVALID_ARGUMENT', 499));
        return;
      }

      if (key.name === 'escape') {
        cleanup();
        reject(new PrietyError('Skill selection cancelled by user.', 'INVALID_ARGUMENT', 499));
        return;
      }

      if (key.name === 'return' || key.name === 'enter') {
        if (selectedIds.size === 0) {
          const highlighted = filtered[cursor];
          if (highlighted) {
            selectedIds.add(highlighted.id);
          }
        }
        const chosen = Array.from(selectedIds);
        cleanup();
        resolve(chosen);
        return;
      }

      if (key.name === 'up') {
        if (filtered.length > 0) {
          cursor = cursor > 0 ? cursor - 1 : filtered.length - 1;
          if (cursor < scrollOffset) {
            scrollOffset = cursor;
          } else if (cursor >= scrollOffset + PAGE_SIZE) {
            scrollOffset = cursor - PAGE_SIZE + 1;
          }
        }
        render();
        return;
      }

      if (key.name === 'down') {
        if (filtered.length > 0) {
          cursor = cursor < filtered.length - 1 ? cursor + 1 : 0;
          if (cursor < scrollOffset) {
            scrollOffset = cursor;
          } else if (cursor >= scrollOffset + PAGE_SIZE) {
            scrollOffset = cursor - PAGE_SIZE + 1;
          }
        }
        render();
        return;
      }

      if (key.name === 'space') {
        const highlighted = filtered[cursor];
        if (highlighted) {
          if (selectedIds.has(highlighted.id)) {
            selectedIds.delete(highlighted.id);
          } else {
            selectedIds.add(highlighted.id);
          }
        }
        render();
        return;
      }

      if (key.name === 'backspace') {
        if (query.length > 0) {
          query = query.slice(0, -1);
          cursor = 0;
          scrollOffset = 0;
          refreshFilter();
        }
        render();
        return;
      }

      if (
        !key.ctrl &&
        !key.meta &&
        typeof key.sequence === 'string' &&
        key.sequence.length === 1 &&
        key.sequence >= ' ' &&
        key.sequence !== '\x7f'
      ) {
        query += key.sequence;
        cursor = 0;
        scrollOffset = 0;
        refreshFilter();
        render();
      }
    };

    stdin.on('keypress', onKeypress);
    render();
  });
}
