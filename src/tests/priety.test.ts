import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import {
  AgentAdapterRegistry,
  PrietyError,
  applyPreset,
  discoverPresets,
  discoverSkills,
  installSkills,
  listInstalledSkills,
  loadSkillCatalog,
  parseSkillDocument,
  removeSkill,
  runCli,
  searchSkills,
  suggestSimilarSkills,
  updateInstalledSkills,
  validatePreset,
} from '../index.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

after(async () => {
  for (const dir of tempDirs) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('Priety Recursive Discovery & Catalog', () => {
  it('discovers all valid skills in the authoritative ./skills directory without duplicates', async () => {
    const catalog = await loadSkillCatalog();

    assert.ok(catalog.skills.length >= 1900, `Expected >= 1900 skills, got ${catalog.skills.length}`);
    assert.equal(catalog.report.duplicateIds.length, 0);
    assert.equal(catalog.report.invalidMetadataSkills.length, 0);

    // Check specific real skills mentioned in requirements
    assert.ok(catalog.byId.has('3d-web-experience'));
    assert.ok(catalog.byId.has('00-andruia-consultant'));
    assert.ok(catalog.byId.has('007'));
    // Check nested skills discovered recursively
    assert.ok(catalog.byId.has('base'));
    assert.ok(catalog.byId.has('aws-security-audit'));
    assert.ok(catalog.byId.has('aurora-ui'));

    // Check non-skill folders are excluded as standalone skills
    assert.ok(!catalog.byId.has('docs'));
    assert.ok(!catalog.byId.has('windows-privilege-escalation'));
    assert.ok(!catalog.byId.has('libreoffice'));

    // Check supporting files & subdirectories are captured for multi-file skills
    const skill007 = catalog.byId.get('007');
    assert.ok(skill007);
    assert.ok(skill007.files.includes('SKILL.md'));
    assert.ok(skill007.files.some((f) => f.startsWith('references/')));
    assert.ok(skill007.files.some((f) => f.startsWith('scripts/')));

    const contentCreator = catalog.byId.get('content-creator');
    assert.ok(contentCreator);
    assert.ok(contentCreator.files.some((f) => f.startsWith('assets/')));
    assert.ok(contentCreator.files.some((f) => f.startsWith('references/')));
    assert.ok(contentCreator.files.some((f) => f.startsWith('scripts/')));
  });

  it('detects duplicate IDs safely and falls back gracefully when frontmatter is missing', async () => {
    const fixtureRoot = await makeTempDir('priety-discovery-');

    await fs.mkdir(path.join(fixtureRoot, 'no-fm-skill', 'references'), { recursive: true });
    await fs.writeFile(
      path.join(fixtureRoot, 'no-fm-skill', 'SKILL.md'),
      '# Heading\n\nPlain body without YAML frontmatter.\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(fixtureRoot, 'no-fm-skill', 'references', 'guide.md'),
      '# Guide\n',
      'utf8',
    );

    await fs.mkdir(path.join(fixtureRoot, 'group-a', 'shared-id'), { recursive: true });
    await fs.writeFile(
      path.join(fixtureRoot, 'group-a', 'shared-id', 'SKILL.md'),
      '---\nname: Shared A\ndescription: First copy\n---\n',
      'utf8',
    );

    await fs.mkdir(path.join(fixtureRoot, 'group-b', 'shared-id'), { recursive: true });
    await fs.writeFile(
      path.join(fixtureRoot, 'group-b', 'shared-id', 'SKILL.md'),
      '---\nname: Shared B\ndescription: Duplicate copy\n---\n',
      'utf8',
    );

    await fs.mkdir(path.join(fixtureRoot, 'empty-folder'), { recursive: true });

    const catalog = await discoverSkills({ skillsRoot: fixtureRoot });

    assert.equal(catalog.skills.length, 2);
    assert.equal(catalog.report.duplicateIds.length, 1);
    assert.equal(catalog.report.duplicateIds[0]?.id, 'shared-id');
    assert.deepEqual(catalog.report.duplicateIds[0]?.paths, ['group-a/shared-id', 'group-b/shared-id']);

    const noFm = catalog.byId.get('no-fm-skill');
    assert.ok(noFm);
    assert.equal(noFm.name, 'No Fm Skill');
    assert.equal(noFm.description, 'Plain body without YAML frontmatter.');
    assert.equal(noFm.validation.valid, false);
    assert.ok(noFm.files.includes('references/guide.md'));
  });

  it('parses YAML frontmatter with trailing spaces, quotes, and multiline descriptions', () => {
    const doc = parseSkillDocument(
      '--- \nname: "Sample"\ndescription: First line\n  second line\ntags: [one, two]\n---\nBody\n',
    );
    assert.equal(doc.validation.valid, true);
    assert.equal(doc.frontmatter.name, 'Sample');
    assert.equal(doc.frontmatter.description, 'First line second line');
    assert.deepEqual(doc.frontmatter.tags, ['one', 'two']);
  });
});

describe('Priety Search & Suggestions', () => {
  it('searches across IDs, names, and descriptions and suggests similar IDs', async () => {
    const catalog = await loadSkillCatalog();
    const results = searchSkills(catalog, '3d-web-experience');
    assert.ok(results.length >= 1);
    assert.equal(results[0]?.id, '3d-web-experience');

    const suggestions = suggestSimilarSkills(catalog, '3d-web-experince', 5);
    assert.ok(suggestions.includes('3d-web-experience'));
  });
});

describe('Priety Installation, Structure Preservation, Adapters, Update, & Removal', () => {
  it('installs skills preserving full directory structure, registers only installed skills, protects local edits on update, and removes cleanly', async () => {
    const catalog = await loadSkillCatalog();
    const projectRoot = await makeTempDir('priety-proj-');

    // Pre-existing user content in AGENTS.md must be preserved
    await fs.writeFile(
      path.join(projectRoot, 'AGENTS.md'),
      '# Custom Project Agents\n\nKeep this custom section.\n',
      'utf8',
    );

    const targets = ['3d-web-experience', '00-andruia-consultant', '007', 'content-creator', 'base'];
    const batch = await installSkills(catalog, targets, { projectRoot });
    assert.equal(batch.installed.length, targets.length);

    // Verify exact byte-for-byte SKILL.md and supporting files preservation
    for (const id of targets) {
      const sourceSkill = catalog.byId.get(id);
      assert.ok(sourceSkill);
      const installedDir = path.join(projectRoot, '.priety', 'skills', id);

      for (const relFile of sourceSkill.files) {
        const srcBytes: Buffer = await fs.readFile(path.join(sourceSkill.sourcePath, relFile));
        const destBytes: Buffer = await fs.readFile(path.join(installedDir, relFile));
        assert.equal(
          Buffer.compare(srcBytes, destBytes),
          0,
          `File mismatch for ${id}/${relFile}`,
        );
      }
    }

    // Verify AGENTS.md and GEMINI.md registration
    const agentsMd = await fs.readFile(path.join(projectRoot, 'AGENTS.md'), 'utf8');
    const geminiMd = await fs.readFile(path.join(projectRoot, 'GEMINI.md'), 'utf8');

    assert.ok(agentsMd.includes('Keep this custom section.'));
    for (const id of targets) {
      const expectedLink = `.priety/skills/${id}/SKILL.md`;
      assert.ok(agentsMd.includes(expectedLink), `AGENTS.md missing ${expectedLink}`);
      assert.ok(geminiMd.includes(expectedLink), `GEMINI.md missing ${expectedLink}`);
    }
    // Uninstalled skill must NOT appear
    assert.ok(!agentsMd.includes('.priety/skills/ab-testing/SKILL.md'));
    assert.ok(!geminiMd.includes('.priety/skills/ab-testing/SKILL.md'));

    // Modify a local file and delete another to verify update protection + restoration
    const modifiedSkillMd = path.join(projectRoot, '.priety', 'skills', '007', 'SKILL.md');
    const original007 = await fs.readFile(modifiedSkillMd, 'utf8');
    await fs.writeFile(modifiedSkillMd, `${original007}\n<!-- local edit -->\n`, 'utf8');

    const installedBeforeUpdate = await listInstalledSkills(projectRoot);
    const info007 = installedBeforeUpdate.find((s) => s.id === '007');
    assert.ok(info007);
    assert.deepEqual(info007.locallyModifiedFiles, ['SKILL.md']);

    // Simulate an update where bundle changed vs local edit: use a cloned skills fixture
    const bundleFixture = await makeTempDir('priety-bundle-');
    const skill007Src = catalog.byId.get('007');
    assert.ok(skill007Src);
    await fs.cp(skill007Src.sourcePath, path.join(bundleFixture, '007'), { recursive: true });
    await fs.writeFile(
      path.join(bundleFixture, '007', 'SKILL.md'),
      `${original007}\n<!-- upstream change -->\n`,
      'utf8',
    );
    await fs.writeFile(
      path.join(bundleFixture, '007', 'NEW_REFERENCE.md'),
      '# New Ref\n',
      'utf8',
    );

    const updatedCatalog = await discoverSkills({ skillsRoot: bundleFixture });
    const updateRes = await updateInstalledSkills(updatedCatalog, {
      projectRoot,
      skillId: '007',
    });

    assert.equal(updateRes.updated.length, 1);
    assert.deepEqual(updateRes.updated[0]?.preservedModifiedFiles, ['SKILL.md']);
    assert.deepEqual(updateRes.updated[0]?.addedFiles, ['NEW_REFERENCE.md']);

    const afterUpdate007 = await fs.readFile(modifiedSkillMd, 'utf8');
    assert.ok(afterUpdate007.includes('<!-- local edit -->'));
    assert.ok(!afterUpdate007.includes('<!-- upstream change -->'));

    // Remove a skill and verify adapters clean it up
    await removeSkill('007', { projectRoot });
    const agentsAfterRemove = await fs.readFile(path.join(projectRoot, 'AGENTS.md'), 'utf8');
    assert.ok(!agentsAfterRemove.includes('.priety/skills/007/SKILL.md'));
    assert.ok(agentsAfterRemove.includes('.priety/skills/3d-web-experience/SKILL.md'));

    // Explicit adapter sync preserves clean state
    const registry = new AgentAdapterRegistry();
    const syncRes = await registry.syncAll(projectRoot);
    assert.equal(syncRes.length, 2);
  });

  it('throws informative error with suggestions for unknown skill', async () => {
    const catalog = await loadSkillCatalog();
    const projectRoot = await makeTempDir('priety-err-');

    await assert.rejects(
      () => installSkills(catalog, ['3d-web-experince'], { projectRoot }),
      (err: unknown) => {
        assert.ok(err instanceof PrietyError);
        assert.equal(err.code, 'SKILL_NOT_FOUND');
        assert.ok(err.message.includes('3d-web-experience'));
        return true;
      },
    );
  });
});

describe('Priety Dynamic Presets', () => {
  it('loads user-defined presets dynamically and reports missing skill dependencies clearly', async () => {
    const catalog = await loadSkillCatalog();
    const projectRoot = await makeTempDir('priety-preset-');

    const presetsDir = path.join(projectRoot, '.priety', 'presets');
    await fs.mkdir(presetsDir, { recursive: true });

    await fs.writeFile(
      path.join(presetsDir, 'web3d.json'),
      JSON.stringify({
        name: 'web3d',
        description: 'Web 3D & security starter',
        skills: ['3d-web-experience', '007'],
      }),
      'utf8',
    );

    await fs.writeFile(
      path.join(presetsDir, 'broken.json'),
      JSON.stringify({
        name: 'broken',
        description: 'Contains a missing skill',
        skills: ['3d-web-experience', 'nonexistent-skill-xyz'],
      }),
      'utf8',
    );

    const presets = await discoverPresets(projectRoot);
    assert.ok(presets.some((p) => p.name === 'web3d'));
    assert.ok(presets.some((p) => p.name === 'broken'));

    const bundledTierNames = [
      'frontend-level-low',
      'frontend-level-medium',
      'frontend-level-high',
      'design-level-low',
      'design-level-medium',
      'design-level-high',
      'backend-level-low',
      'backend-level-medium',
      'backend-level-high',
    ];
    for (const tierName of bundledTierNames) {
      const foundPreset = presets.find((p) => p.name === tierName);
      assert.ok(foundPreset, `Missing bundled preset ${tierName}`);
      const check = validatePreset(foundPreset, catalog);
      assert.deepEqual(
        check.missingSkillIds,
        [],
        `Bundled preset ${tierName} has missing skills`,
      );
    }

    const broken = presets.find((p) => p.name === 'broken');
    assert.ok(broken);
    const brokenValidation = validatePreset(broken, catalog);
    assert.equal(brokenValidation.missingSkillIds.length, 1);
    assert.equal(brokenValidation.missingSkillIds[0]?.skillId, 'nonexistent-skill-xyz');

    await assert.rejects(
      () => applyPreset('broken', catalog, { projectRoot }),
      (err: unknown) => {
        assert.ok(err instanceof PrietyError);
        assert.equal(err.code, 'PRESET_MISSING_SKILL');
        assert.ok(err.message.includes('nonexistent-skill-xyz'));
        return true;
      },
    );

    const applied = await applyPreset('web3d', catalog, { projectRoot });
    assert.equal(applied.installed.length, 2);
  });
});

describe('Priety CLI end-to-end', () => {
  it('runs list, search, create skill-md, installed, remove skill, and verify cleanly', async () => {
    const projectRoot = await makeTempDir('priety-cli-');
    const catalog = await loadSkillCatalog();

    assert.equal(await runCli(['list', '--json']), 0);
    assert.equal(await runCli(['verify', '--json']), 0);
    assert.equal(await runCli(['search', '00-andruia-consultant', '--json']), 0);
    assert.equal(
      await runCli(['create', 'skill-md', '00-andruia-consultant', '--cwd', projectRoot]),
      0,
    );
    assert.equal(await runCli(['installed', '--cwd', projectRoot]), 0);
    assert.equal(
      await runCli(['remove', 'skill', '00-andruia-consultant', '--cwd', projectRoot]),
      0,
    );

    const installedAfter = await listInstalledSkills(projectRoot);
    assert.equal(installedAfter.length, 0);
    assert.equal(catalog.skills.length, catalog.report.validSkillCount);
  });

  it('supports priety install <tier-preset> and individual skills dynamically', async () => {
    const feLowRoot = await makeTempDir('priety-fe-low-');
    assert.equal(await runCli(['install', 'frontend-level-low', '--cwd', feLowRoot]), 0);
    const feLowInstalled = await listInstalledSkills(feLowRoot);
    assert.ok(feLowInstalled.some((s) => s.id === 'frontend-developer'));
    assert.ok(feLowInstalled.some((s) => s.id === 'tailwind-patterns'));
    assert.ok(!feLowInstalled.some((s) => s.id === 'frontend-lighthouse'));

    const beHighRoot = await makeTempDir('priety-be-high-');
    assert.equal(await runCli(['install', 'backend-level-high', '--cwd', beHighRoot]), 0);
    const beHighInstalled = await listInstalledSkills(beHighRoot);
    assert.ok(beHighInstalled.some((s) => s.id === 'monopoly'));
    assert.ok(beHighInstalled.some((s) => s.id === 'microservices-patterns'));

    const singleSkillRoot = await makeTempDir('priety-single-');
    assert.equal(await runCli(['install', '007', '--cwd', singleSkillRoot]), 0);
    const singleInstalled = await listInstalledSkills(singleSkillRoot);
    assert.equal(singleInstalled.length, 1);
    assert.equal(singleInstalled[0]?.id, '007');

    assert.equal(await runCli(['install', 'nonexistent-tier-xyz', '--cwd', singleSkillRoot]), 1);
  });
});
