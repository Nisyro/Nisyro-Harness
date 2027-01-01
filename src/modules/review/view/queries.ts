import { queryOptions, skipToken } from '@tanstack/react-query';
import { agentClient, reviewClient } from './client';
import type { ReviewTabTarget } from './tab/tab-id';

export type ChangeTarget = Extract<
  ReviewTabTarget,
  { kind: 'commit-file' | 'turn' | 'uncommitted' }
>;

export function changeFileQuery(target: ChangeTarget) {
  if (target.kind === 'turn') {
    const { sessionId, turnId, path } = target;
    return {
      queryKey: ['review', 'turn-file-change', sessionId, turnId, path],
      queryFn: () => agentClient['read-turn-file-change']({ sessionId, turnId, path }),
      staleTime: Infinity,
    };
  }
  const { projectId, path } = target;
  if (target.kind === 'uncommitted') {
    return {
      queryKey: ['review', 'uncommitted-file', projectId, path],
      queryFn: () => reviewClient.readUncommittedFileChange({ projectId, path }),
    };
  }
  const { hash, base, oldPath } = target;
  return {
    queryKey: ['review', 'project-review', target],
    queryFn: () =>
      reviewClient.readProjectCommitFile({
        projectId,
        hash,
        base,
        path,
        ...(oldPath && { oldPath }),
      }),
    staleTime: Infinity,
  };
}

export function projectChangesQuery(projectId: string) {
  return queryOptions({
    queryKey: ['review', 'uncommitted', projectId],
    queryFn: () => reviewClient.readUncommittedChanges(projectId),
    enabled: Boolean(window.nisyro),
    staleTime: 10_000,
    refetchInterval: 10_000,
  });
}

export function fileTimelineQuery(path: string | null, enabled = true) {
  return queryOptions({
    queryKey: ['review', 'fileTimeline', path],
    queryFn: path === null ? skipToken : () => reviewClient.fileTimeline({ path }),
    enabled: enabled && path !== null && Boolean(window.nisyro),
    refetchInterval: 10_000,
  });
}

export function fileTimelineFilesQuery() {
  return queryOptions({
    queryKey: ['review', 'fileTimeline', 'files'],
    queryFn: () => reviewClient.fileTimelineFiles(),
    enabled: Boolean(window.nisyro),
  });
}

export const PROJECT_TIMELINE_PAGE_SIZE = 50;

export function projectGraphQuery(
  projectId: string,
  allBranches: boolean,
  limit: number,
  open: boolean,
) {
  return queryOptions({
    queryKey: ['review', 'projectGraph', projectId, allBranches, limit],
    queryFn: () => reviewClient.projectGraph({ projectId, allBranches, limit }),
    enabled: open && Boolean(window.nisyro),
    refetchInterval: 10_000,
    placeholderData: (previous, query) =>
      query?.queryKey[2] === projectId && query.queryKey[3] === allBranches ? previous : undefined,
  });
}

export function projectTimelineQuery(
  projectId: string,
  path: string | null,
  limit: number,
  enabled: boolean,
) {
  return queryOptions({
    queryKey: ['review', 'projectTimeline', projectId, path, limit],
    queryFn: () => reviewClient.projectTimeline({ projectId, path, limit }),
    enabled: enabled && Boolean(window.nisyro),
    refetchInterval: 10_000,
    placeholderData: (previous, query) =>
      query?.queryKey[2] === projectId && query.queryKey[3] === path ? previous : undefined,
  });
}

export function projectCommitQuery(projectId: string, hash: string, enabled = true, base?: string) {
  return queryOptions({
    queryKey: ['review', 'project-review', { kind: 'commit', projectId, hash, base }],
    queryFn: () => reviewClient.readProjectCommit({ projectId, hash, base }),
    enabled: enabled && Boolean(window.nisyro),
    staleTime: Infinity,
  });
}

export function projectCommitUrlQuery(projectId: string, hash: string, enabled: boolean) {
  return queryOptions({
    queryKey: ['review', 'projectCommitUrl', projectId, hash],
    queryFn: () => reviewClient.projectCommitUrl({ projectId, hash }),
    enabled: enabled && Boolean(window.nisyro),
    staleTime: Infinity,
  });
}
