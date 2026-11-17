export interface WorkspaceProject {
  id: string
  name: string
  path: string
  repo?: string
  defaultBranch?: string
  note?: string
}
export interface WorkspaceConfig {
  $schema?: string
  version: 1
  workspace: { name: string }
  roles: string[]
  projects: WorkspaceProject[]
}
export const roleDefinitions: Record<string, { name: string; skill: string; directories: string[]; outputs: string }>
export function validateConfig(config: unknown): WorkspaceConfig
