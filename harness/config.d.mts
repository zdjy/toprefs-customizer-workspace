export interface WorkspaceProject {
  id: string
  name: string
  path: string
  repo?: string
  defaultBranch?: string
  note?: string
  group?: string
}
export interface WorkspaceConfig {
  $schema?: string
  version: 1
  workspace: { name: string }
  roles: string[]
  projects: WorkspaceProject[]
}
export const AGENTS_PROJECTS_BEGIN: string
export const AGENTS_PROJECTS_END: string
export const PROJECTS_GROUP_THRESHOLD: number
export const roleDefinitions: Record<string, { name: string; skill: string; directories: string[]; outputs: string }>
export function validateConfig(config: unknown): WorkspaceConfig
export function normalizePortableExamplePath(rawPath: unknown): string | null
export function isPortableExamplePath(rawPath: unknown): boolean
export function toPortableExamplePath(rawPath: unknown, id: string): string
export function validateSharedExampleConfig(config: unknown): WorkspaceConfig
export function buildSharedExampleConfig(localConfig: unknown, existingExampleConfig?: unknown): WorkspaceConfig
export function mergeSharedMetadataIntoLocal(
  localConfig: unknown,
  exampleConfig: unknown,
  selectedIds?: Set<string> | null,
): { changed: boolean; updatedIds: string[]; config: WorkspaceConfig }
export function toGroupFileSlug(groupLabel: string, usedSlugs?: Set<string>): string
export function renderAgentsProjectsBlock(exampleConfig: unknown): string
export function buildAgentsProjectsGroupFiles(exampleConfig: unknown): Record<string, string>
export function replaceAgentsProjectsBlock(agentsRaw: string, exampleConfig: unknown): string | null
export interface McpServerSpec {
  type?: "stdio" | "http" | "sse"
  command?: string
  args?: string[]
  env?: Record<string, string>
  cwd?: string
  url?: string
  headers?: Record<string, string>
  disabled?: boolean
}
export interface McpConfig {
  $schema?: string
  mcpServers: Record<string, McpServerSpec>
}
export const CODEX_MCP_BEGIN: string
export const CODEX_MCP_END: string
export function validateMcpConfig(config: unknown): McpConfig
export function renderCodexMcpBlock(
  mcpConfig: unknown,
  options?: { skipNames?: Set<string>; resolveCwd?: (cwd: string) => string; warn?: (message: string) => void },
): string
export function sanitizeGitRemoteUrl(rawUrl: unknown): string | null
