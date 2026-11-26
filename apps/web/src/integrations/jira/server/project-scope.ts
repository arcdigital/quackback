/** Effective Jira webhook filter. Imported installs can watch multiple project keys. */
export function jiraStatusProjects(config: Record<string, unknown>): string[] {
  const keys = config.webhookProjectKeys
  if (keys != null && !Array.isArray(keys)) return []
  const refs = keys?.length ? keys : [String(config.channelId ?? '').split(':')[0]]
  if (!refs.every((ref: unknown) => typeof ref === 'string' && /^[A-Za-z0-9_]+$/.test(ref.trim())))
    return []
  return [...new Set<string>(refs.map((ref: string) => ref.trim().toUpperCase()))].sort()
}

export interface JiraProjectIdentity {
  projectId?: string
  projectKey?: string
}

/** Null leaves a delivery for review when Jira omitted the identifying field. */
export function matchesJiraProject(
  config: Record<string, unknown>,
  issue: JiraProjectIdentity
): boolean | null {
  const refs = jiraStatusProjects(config)
  let unknown = refs.length === 0
  for (const ref of refs) {
    const actual = /^\d+$/.test(ref) ? issue.projectId : issue.projectKey?.toUpperCase()
    if (actual === ref) return true
    if (!actual) unknown = true
  }
  return unknown ? null : false
}
