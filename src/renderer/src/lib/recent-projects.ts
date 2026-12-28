import type { Project, SessionMeta } from '@shared/types'

export interface RecentProject {
  project: Project
  /** Its latest chat's last change; without a chat, when the project was added. */
  usedAt: number
}

/** The projects worked in last, the latest first. */
export function recentProjects(projects: readonly Project[], sessions: readonly SessionMeta[], limit: number): RecentProject[] {
  const used = new Map<string, number>()
  for (const meta of sessions) if (!meta.archived) used.set(meta.projectId, Math.max(used.get(meta.projectId) ?? 0, meta.updatedAt))
  return projects
    .map((project) => ({ project, usedAt: used.get(project.id) ?? project.createdAt }))
    .sort((a, b) => b.usedAt - a.usedAt)
    .slice(0, limit)
}
