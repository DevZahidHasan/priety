# `@zahidhasan/priety` (`priety`)

Dynamic AI agent skill discovery, tiered preset installation, and automatic `AGENTS.md` / `GEMINI.md` registration CLI powered by a bundled library of **1,963** agent skills.

Instead of manually copying markdown files or maintaining brittle hardcoded catalogs, `priety` recursively discovers every valid skill directory in its bundled library, preserves all supporting files (`references/`, `scripts/`, `assets/`, `examples/`, `templates/`), installs only the skills your project needs into `.priety/skills/`, and registers them automatically for AI coding agents.

---

## Table of Contents

1. [Requirements](#requirements)
2. [Installation](#installation)
3. [Quick Start](#quick-start)
4. [Tier Presets (`frontend`, `design`, `backend`)](#tier-presets-frontend-design-backend)
5. [CLI Command Reference](#cli-command-reference)
6. [How Installed Skills & Agent Registration Work](#how-installed-skills--agent-registration-work)
7. [Creating Custom Presets](#creating-custom-presets)
8. [Safe Updates & Local Modification Protection](#safe-updates--local-modification-protection)
9. [Programmatic TypeScript / Node.js API](#programmatic-typescript--nodejs-api)
10. [Troubleshooting](#troubleshooting)

---

## Requirements

- **Node.js `>= 20.0.0`**

---

## Installation

### Option 1: Global Install (Recommended)

Install once globally, then run `priety` inside any project folder:

```bash
npm install -g @zahidhasan/priety
```

Verify installation:

```bash
priety --version
priety verify
```

### Option 2: Run Without Installing (`npx`)

Because the npm package is scoped (`@zahidhasan/priety`) and the CLI binary is `priety`, invoke it with `-p`:

```bash
npx -p @zahidhasan/priety priety install frontend-level-low
```

### Option 3: Project DevDependency

```bash
npm install -D @zahidhasan/priety
npx priety install frontend-level-low
```

---

## Quick Start

Inside your project root:

```bash
# 1. Install a curated stack preset (e.g., lightweight frontend skills)
priety install frontend-level-low

# 2. Or search and install individual skills
priety search security
priety create skill-md 007 3d-web-experience

# 3. Or launch the interactive search & multi-select picker
priety create skill-md

# 4. Check what is installed in your project
priety installed
```

After installation:
- Full skill directories are copied to `.priety/skills/<skill-id>/`
- `AGENTS.md` and `GEMINI.md` are automatically created/updated with links to only your installed skills

---

## Tier Presets (`frontend`, `design`, `backend`)

`priety` ships with 9 built-in stack presets arranged by capability level (`low`, `medium`, `high`). Install any preset with `priety install <preset-name>`:

### Frontend Tiers

| Preset | Skills Included | Best For |
| --- | --- | --- |
| `frontend-level-low` | `frontend-developer`, `tailwind-patterns`, `react-patterns`, `baseline-ui`, `frontend-api-integration-patterns` | Simple landing pages, small React/Tailwind apps |
| `frontend-level-medium` | `frontend-architecture`, `nextjs-best-practices`, `tanstack-query-expert`, `zustand-store-ts`, `react-component-performance`, `frontend-data-contracts`, `frontend-security-coder`, `fixing-accessibility` | Production React / Next.js apps with structured state & typed APIs |
| `frontend-level-high` | `frontend-architecture`, `frontend-dev-guidelines`, `senior-frontend`, `nextjs-app-router-patterns`, `react-best-practices`, `react-component-performance`, `frontend-data-contracts`, `frontend-optimistic-mutations`, `frontend-security-coder`, `frontend-observability`, `frontend-lighthouse`, `frontend-seo`, `web-performance-optimization`, `fixing-accessibility`, `fixing-motion-performance` | Large-scale production web apps needing performance budgets, SEO, observability & security |

### Design Tiers

| Preset | Skills Included | Best For |
| --- | --- | --- |
| `design-level-low` | `frontend-design`, `minimalist-ui`, `tailwind-design-system`, `ui-a11y`, `web-design-guidelines` | Clean, accessible UIs with simple visual polish |
| `design-level-medium` | `design-system`, `design-thinking`, `shadcn`, `radix-ui-design-system`, `ui-ux-designer`, `ui-review`, `ux-audit`, `wcag-audit-patterns` | Component libraries, Radix/shadcn systems, UX & WCAG 2.2 audits |
| `design-level-high` | `ui-ux-pro-max`, `high-end-visual-design`, `design-taste-frontend`, `design-system`, `design-spatial`, `design-ux`, `emil-design-eng`, `gpt-taste`, `deterministic-design`, `design-spells`, `animejs-animation`, `3d-web-experience`, `styleseed-design-review` | High-craft visual design, micro-interactions, GSAP/Anime.js motion, layout audits & 3D WebGL |

### Backend Tiers

| Preset | Skills Included | Best For |
| --- | --- | --- |
| `backend-level-low` | `nodejs-backend-patterns`, `api-patterns`, `error-handling-patterns`, `zod-validation-expert`, `database-design` | Simple REST/Node.js APIs with schema validation & clean errors |
| `backend-level-medium` | `backend-dev-guidelines`, `api-design-principles`, `api-security-best-practices`, `auth-implementation-patterns`, `postgres-best-practices`, `architecture-patterns`, `backend-security-coder`, `nodejs-best-practices` | Production backend APIs with auth, security & PostgreSQL tuning |
| `backend-level-high` | `monopoly`, `backend-architect`, `backend-dev-guidelines`, `architecture-patterns`, `domain-driven-design`, `microservices-patterns`, `cqrs-implementation`, `saga-orchestration`, `api-security-best-practices`, `backend-security-coder`, `security-auditor`, `postgres-best-practices`, `observability-engineer`, `distributed-tracing`, `performance-engineer` | Distributed systems, DDD/CQRS/Saga, microservices, tracing, security audits & scaling |

---

## CLI Command Reference

### Global Options

- `--cwd <path>` — Target a specific project directory instead of the current working directory
- `--force`, `-f` — Overwrite locally modified skill files during `install`, `create`, or `update`
- `--json` — Output machine-readable JSON
- `--help`, `-h` — Show CLI help
- `--version`, `-v` — Show package version

---

### `priety install [preset|skill-id...]`

Install a preset tier or one or more individual skills:

```bash
# Install a preset tier
priety install frontend-level-low
priety install design-level-high
priety install backend-level-medium

# Install specific individual skills
priety install 007 3d-web-experience content-creator

# Open interactive skill picker (when called with no arguments)
priety install

# Explicitly force preset resolution
priety install --preset frontend-level-high
```

---

### `priety create skill-md [skill-id...]`

Install one or more skills from the discovered library, or launch the interactive selector when invoked with no arguments:

```bash
# Install specific skills (including nested skills like libreoffice/base -> "base")
priety create skill-md 3d-web-experience 00-andruia-consultant 007

# Install from a preset
priety create skill-md --preset backend-level-low

# Open interactive terminal selector
priety create skill-md
```

**Interactive Selector Controls:**
- **Type any text**: Filter live by skill ID, name, or description
- **`Backspace`**: Edit search query
- **`Up` / `Down` arrows**: Navigate skills
- **`Space`**: Toggle multi-select (`[x]`)
- **`Enter`**: Install selected skills (or the highlighted skill if none toggled)
- **`Esc` / `Ctrl+C`**: Cancel without changes

---

### `priety list`

List all discovered skills in the library (`1,963` skills):

```bash
priety list
priety list --validate
priety list --json
```

---

### `priety search <keyword>`

Search across skill IDs, names, descriptions, categories, and tags:

```bash
priety search tailwind
priety search postgres
priety search security --json
```

---

### `priety installed`

Show all skills currently installed in `.priety/skills/`, including file counts and whether any files were locally modified:

```bash
priety installed
priety installed --json
```

---

### `priety remove skill <skill-id>`

Safely uninstall a skill from `.priety/skills/<skill-id>/`, update `.priety/manifest.json`, and remove its entry from `AGENTS.md` and `GEMINI.md`:

```bash
priety remove skill 007
```

---

### `priety update [skill-id]`

Update installed skills from the bundled library while protecting local modifications:

```bash
# Update all installed skills (preserves locally edited files)
priety update

# Update a single skill
priety update 007

# Force overwrite locally modified files
priety update 007 --force
```

---

### `priety preset <list|validate|apply>`

Manage bundled and custom project presets:

```bash
# List all available presets (bundled + project-defined)
priety preset list

# Validate that every skill ID in a preset exists in the catalog
priety preset validate frontend-level-high

# Apply a preset
priety preset apply design-level-low
```

---

### `priety verify`

Audit the bundled skills catalog (total directories scanned, valid `SKILL.md` count, folders without direct `SKILL.md`, duplicate IDs, and metadata validation status):

```bash
priety verify
priety verify --json
```

---

## How Installed Skills & Agent Registration Work

When you install a skill (for example `007` or `content-creator`):

1. **Directory Structure Preserved**:
   Every file and subdirectory (`SKILL.md`, `references/`, `scripts/`, `assets/`, `examples/`, `templates/`) is copied intact into:
   ```text
   .priety/
     manifest.json
     skills/
       007/
         SKILL.md
         references/
         scripts/
   ```
   `SKILL.md` content is never modified, so internal relative references continue to work.

2. **Managed Agent Registration**:
   `AGENTS.md` and `GEMINI.md` are updated inside managed markers:
   ```markdown
   <!-- priety:skills:start -->
   ## Installed Priety Skills

   The following skills are installed in this project. Read the linked `SKILL.md` before applying a skill:

   - **007** (007): [`.priety/skills/007/SKILL.md`](.priety/skills/007/SKILL.md) — ...
   <!-- priety:skills:end -->
   ```
   - Only skills actually installed in `.priety/skills/` are registered.
   - Any custom instructions you wrote outside `<!-- priety:skills:start -->` and `<!-- priety:skills:end -->` are preserved untouched.

---

## Creating Custom Presets

You can define your own project presets without modifying `priety` CLI code.

### Option A: `.priety/presets/<name>.json`

Create `.priety/presets/fullstack-starter.json`:

```json
{
  "name": "fullstack-starter",
  "description": "Custom team preset for Next.js + PostgreSQL projects",
  "skills": [
    "nextjs-app-router-patterns",
    "tailwind-patterns",
    "postgres-best-practices",
    "auth-implementation-patterns"
  ]
}
```

### Option B: `priety.presets.json` in Project Root

```json
{
  "team-api": {
    "description": "Backend API team standard",
    "skills": [
      "nodejs-backend-patterns",
      "zod-validation-expert",
      "api-security-best-practices"
    ]
  }
}
```

Then validate or install it directly:

```bash
priety preset validate fullstack-starter
priety install fullstack-starter
```

If a preset references an unknown skill ID, `priety` reports the missing dependency clearly along with closest matching skill IDs.

---

## Safe Updates & Local Modification Protection

During installation, `priety` stores SHA-256 checksums of every installed file in `.priety/manifest.json`.

When you run `priety update`:
- **Unmodified files** that changed upstream are updated cleanly.
- **New supporting files** added upstream are copied into `.priety/skills/<skill-id>/`.
- **Locally modified or custom files** are **protected and skipped** by default, with a clear report of preserved files.
- Pass `--force` only if you intentionally want to discard local edits and restore the bundled files.

---

## Programmatic TypeScript / Node.js API

`@zahidhasan/priety` also exports its full strictly-typed TypeScript API (`"main": "./dist/index.js"`, `"types": "./dist/index.d.ts"`):

```ts
import {
  loadSkillCatalog,
  searchSkills,
  installSkills,
  removeSkill,
  updateInstalledSkills,
  applyPreset,
} from '@zahidhasan/priety';

const catalog = await loadSkillCatalog({ projectRoot: process.cwd() });
const matches = searchSkills(catalog, 'postgres');

await installSkills(catalog, ['007', '3d-web-experience'], {
  projectRoot: process.cwd(),
});
```

---

## Troubleshooting

- **Windows PowerShell blocks `npm` (`npm.ps1` execution policy error)**:
  Use `npm.cmd` in PowerShell, or run commands from Command Prompt (`cmd.exe`).
- **Interactive mode fails in CI / non-TTY pipe**:
  `priety install` / `priety create skill-md` without arguments requires an interactive TTY terminal. In CI or scripts, pass explicit skill IDs or `--preset <name>`.
- **Unknown skill or preset error**:
  Run `priety search <keyword>` or `priety preset list` to find exact available IDs and preset names.
