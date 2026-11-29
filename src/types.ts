export type SkillRiskLevel = 'safe' | 'moderate' | 'critical' | 'unknown' | string;

export interface SkillFrontmatter {
  id?: string;
  name?: string;
  description?: string;
  category?: string;
  risk?: SkillRiskLevel;
  source?: string;
  author?: string;
  version?: string;
  tags?: string[];
  tools?: string[];
  dateAdded?: string;
  raw: Record<string, string | string[]>;
}

export interface DirectoryNode {
  name: string;
  relativePath: string;
  kind: 'file' | 'directory';
  size?: number;
  children?: DirectoryNode[];
}

export interface SkillMetadataValidation {
  valid: boolean;
  hasFrontmatter: boolean;
  issues: string[];
}

export interface DiscoveredSkill {
  id: string;
  name: string;
  description: string;
  sourcePath: string;
  relativePath: string;
  skillMdPath: string;
  frontmatter: SkillFrontmatter;
  validation: SkillMetadataValidation;
  files: string[];
  directoryTree: DirectoryNode;
  totalBytes: number;
}

export interface DuplicateSkillConflict {
  id: string;
  paths: string[];
}

export interface FolderWithoutSkillMd {
  relativePath: string;
  hasNestedSkills: boolean;
  fileCount: number;
}

export interface DiscoveryReport {
  skillsRoot: string;
  totalDirectoriesScanned: number;
  validSkillCount: number;
  topLevelFoldersWithoutDirectSkillMd: FolderWithoutSkillMd[];
  nonSkillLeafFolders: string[];
  duplicateIds: DuplicateSkillConflict[];
  invalidMetadataSkills: Array<{
    id: string;
    relativePath: string;
    issues: string[];
  }>;
  totalFilesInSkills: number;
}

export interface SkillCatalog {
  skills: DiscoveredSkill[];
  byId: ReadonlyMap<string, DiscoveredSkill>;
  report: DiscoveryReport;
}

export interface CatalogOverrideEntry {
  name?: string;
  description?: string;
  category?: string;
  hidden?: boolean;
}

export type CatalogOverrides = Record<string, CatalogOverrideEntry>;

export interface InstalledSkillManifestEntry {
  id: string;
  name: string;
  description: string;
  sourceRelativePath: string;
  installedAt: string;
  updatedAt: string;
  fileHashes: Record<string, string>;
}

export interface InstalledManifest {
  schemaVersion: 1;
  updatedAt: string;
  skills: Record<string, InstalledSkillManifestEntry>;
}

export interface InstalledSkillInfo {
  id: string;
  name: string;
  description: string;
  installPath: string;
  relativeInstallPath: string;
  skillMdRelativePath: string;
  fileCount: number;
  installedAt: string;
  updatedAt: string;
  locallyModifiedFiles: string[];
}

export interface InstallResult {
  skillId: string;
  name: string;
  installPath: string;
  filesCopied: number;
  overwritten: boolean;
}

export interface RemoveResult {
  skillId: string;
  removedPath: string;
  existed: boolean;
}

export interface UpdateSkillResult {
  skillId: string;
  updatedFiles: string[];
  addedFiles: string[];
  preservedModifiedFiles: string[];
  removedFromBundleFiles: string[];
  missingFromCatalog: boolean;
}

export interface SkillPreset {
  name: string;
  description: string;
  skills: string[];
  sourcePath: string;
}

export interface PresetValidationResult {
  preset: SkillPreset;
  resolvedSkills: DiscoveredSkill[];
  missingSkillIds: Array<{
    skillId: string;
    suggestions: string[];
  }>;
}

export interface AgentAdapterResult {
  adapterName: string;
  targetFile: string;
  registeredSkillCount: number;
}

export interface AgentAdapter {
  readonly name: string;
  readonly filename: string;
  sync(projectRoot: string, installedSkills: InstalledSkillInfo[]): Promise<AgentAdapterResult>;
}
