import path from 'node:path';

export interface TowerFloorConfig {
  floorIndex: number;
  code: string;
  name: string;
  shortName: string;
  workspacePaths: string[];
  projectId: string;
  keywords: string[];
  defaultRole: string;
}

export interface TowerProjectsConfig {
  version: number;
  machineName: string;
  updatedAt?: string;
  floors: TowerFloorConfig[];
}

export type FloorMatchedBy = 'projectId' | 'workspacePath' | 'keyword' | 'default';

export interface FloorMatchResult {
  floorIndex: number;
  matchedBy: FloorMatchedBy;
  floor: TowerFloorConfig | { floorIndex: number; shortName?: string; defaultRole?: string; workspacePaths?: string[] };
}

export interface SessionFloorMatchInput {
  workspacePaths?: string[];
  cwd?: string;
  projectId?: string;
  text?: string;
}

export interface ToolCallLike {
  name?: string;
  args?: Record<string, unknown> | null;
}

/**
 * Normalizes Windows/POSIX filesystem paths for reliable prefix matching.
 */
export function normalizeFsPath(p: unknown): string {
  if (!p || typeof p !== 'string') return '';
  let cleaned = p.trim();
  if (!cleaned) return '';
  cleaned = cleaned.replace(/\\/g, '/').replace(/\/+$/g, '');
  if (/^[a-zA-Z]:/.test(cleaned)) {
    cleaned = cleaned.toLowerCase();
  }
  return cleaned;
}

/**
 * Checks whether `candidatePath` is equal to or inside `rootPath`.
 */
export function isPathInside(candidatePath: unknown, rootPath: unknown): boolean {
  const cand = normalizeFsPath(candidatePath);
  const root = normalizeFsPath(rootPath);
  if (!cand || !root) return false;
  return cand === root || cand.startsWith(`${root}/`);
}

/**
 * Resolves which floor a conversation belongs to.
 * Priority:
 *  1. Exact Antigravity projectId match
 *  2. Deepest matching workspacePath / cwd prefix (supports subfolders!)
 *  3. Fallback keyword match on title/summary/path
 *  4. Default to Penthouse (5) if unmatched
 */
export function resolveFloorForSession(
  projectsConfig: Partial<TowerProjectsConfig> | null | undefined,
  { workspacePaths = [], cwd = '', projectId = '', text = '' }: SessionFloorMatchInput = {},
): FloorMatchResult {
  const floors = Array.isArray(projectsConfig?.floors) ? projectsConfig.floors : [];

  // 1. Exact projectId match
  if (projectId) {
    const byProject = floors.find((f) => f.projectId && f.projectId === projectId);
    if (byProject) {
      return { floorIndex: byProject.floorIndex, matchedBy: 'projectId', floor: byProject };
    }
  }

  // 2. Deepest folder path match across cwd + workspacePaths
  const candidatePaths: string[] = [];
  if (cwd) candidatePaths.push(cwd);
  if (Array.isArray(workspacePaths)) {
    for (const wp of workspacePaths) {
      if (wp && !candidatePaths.includes(wp)) candidatePaths.push(wp);
    }
  }

  let bestMatch: TowerFloorConfig | null = null;
  let bestDepth = -1;
  for (const floor of floors) {
    const roots = Array.isArray(floor.workspacePaths) ? floor.workspacePaths : [];
    for (const root of roots) {
      const normRoot = normalizeFsPath(root);
      if (!normRoot) continue;
      for (const cand of candidatePaths) {
        if (isPathInside(cand, normRoot) && normRoot.length > bestDepth) {
          bestDepth = normRoot.length;
          bestMatch = floor;
        }
      }
    }
  }
  if (bestMatch) {
    return { floorIndex: bestMatch.floorIndex, matchedBy: 'workspacePath', floor: bestMatch };
  }

  // 3. Fallback keyword match across path + title/summary/prompt text
  const haystack = `${candidatePaths.join(' ')} ${text}`.toLowerCase();
  for (const floor of floors) {
    const keywords = Array.isArray(floor.keywords) ? floor.keywords : [];
    if (keywords.some((kw) => kw && haystack.includes(String(kw).toLowerCase()))) {
      return { floorIndex: floor.floorIndex, matchedBy: 'keyword', floor };
    }
  }

  // 4. Default to Penthouse (floor 5)
  const fallback = floors.find((f) => f.floorIndex === 5) ?? floors[0] ?? { floorIndex: 5 };
  return { floorIndex: fallback.floorIndex, matchedBy: 'default', floor: fallback };
}

/**
 * Validates that a target workspacePath is explicitly whitelisted in tower.projects.json.
 * Essential security boundary before executing any command on the local PC.
 */
export function isWorkspaceWhitelisted(
  projectsConfig: Partial<TowerProjectsConfig> | null | undefined,
  targetPath: unknown,
): boolean {
  if (!targetPath || typeof targetPath !== 'string') return false;
  const floors = Array.isArray(projectsConfig?.floors) ? projectsConfig.floors : [];
  for (const floor of floors) {
    const roots = Array.isArray(floor.workspacePaths) ? floor.workspacePaths : [];
    for (const root of roots) {
      if (root && isPathInside(targetPath, root)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Turns a raw Antigravity toolCall into a clean, concise Portuguese status string for the 3D HUD.
 */
export function summarizeToolCall(toolCall?: ToolCallLike | null, error = ''): string {
  const name = String(toolCall?.name || '').toLowerCase();
  const args = toolCall?.args && typeof toolCall.args === 'object' ? toolCall.args : {};
  const filePath = args.Path || args.path || args.filePath || args.TargetFile || '';
  const baseName = filePath ? path.basename(String(filePath)) : '';
  const cmd = args.CommandLine || args.command || '';

  if (error) {
    return `Erro em ${name || 'ferramenta'}: ${String(error).slice(0, 32)}`;
  }

  if (name.includes('edit') || name.includes('replace')) {
    return baseName ? `Editando ${baseName}` : 'Editando arquivo';
  }
  if (name.includes('write')) {
    return baseName ? `Criando ${baseName}` : 'Gravando arquivo';
  }
  if (name.includes('read') || name.includes('view')) {
    return baseName ? `Lendo ${baseName}` : 'Lendo código';
  }
  if (name.includes('run_command') || name.includes('bash') || name.includes('terminal')) {
    const shortCmd = String(cmd).trim().replace(/\s+/g, ' ').slice(0, 26);
    return shortCmd ? `Rodando: ${shortCmd}` : 'Executando comando';
  }
  if (name.includes('search') || name.includes('grep') || name.includes('find')) {
    return 'Pesquisando no projeto';
  }
  if (name.includes('browser')) {
    return 'Testando no navegador';
  }
  if (name.includes('subagent')) {
    return 'Coordenando subagente';
  }
  return name ? `Usando ${name.slice(0, 24)}` : 'Trabalhando no projeto';
}

/**
 * Extracts a short display name for a live conversation employee.
 */
export function formatEmployeeName(
  title?: string | null,
  prompt?: string | null,
  conversationId?: string | null,
  floorShortName?: string | null,
): string {
  const cleanTitle = String(title || '').trim();
  if (cleanTitle) {
    return cleanTitle.length > 22 ? `${cleanTitle.slice(0, 21)}…` : cleanTitle;
  }
  const cleanPrompt = String(prompt || '').trim().replace(/\s+/g, ' ');
  if (cleanPrompt) {
    const words = cleanPrompt.split(' ').slice(0, 3).join(' ');
    return words.length > 22 ? `${words.slice(0, 21)}…` : words;
  }
  const shortId = String(conversationId || '').slice(0, 4).toUpperCase();
  return `${floorShortName || 'Agente'} #${shortId || '01'}`;
}
