import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '../../../../core/protocol/contract';
import { t } from '../../../../core/protocol/i18n';
import { showToast } from '../../../../ui/Toast';
import { reviewClient } from '../client';
import { PROJECT_TIMELINE_PAGE_SIZE, projectGraphQuery } from '../queries';

export function useSourceControl(projectId: string, enabled: boolean) {
  const client = useQueryClient();
  const graph = useQuery(projectGraphQuery(projectId, true, PROJECT_TIMELINE_PAGE_SIZE, enabled));
  const index = useQuery({
    queryKey: ['review', 'index', projectId],
    queryFn: () => reviewClient.projectIndex(projectId),
    enabled: enabled && Boolean(window.nisyro),
    refetchInterval: 10_000,
  });
  const refresh = () => {
    for (const key of [
      'projectGraph',
      'index',
      'uncommitted',
      'uncommitted-file',
      'projectTimeline',
    ]) {
      void client.invalidateQueries({ queryKey: ['review', key, projectId] });
    }
    void client.invalidateQueries({ queryKey: ['workspace', 'branch', projectId] });
  };
  const update = useMutation({
    mutationFn: ({ paths, stage }: { paths: string[]; stage: boolean }) =>
      reviewClient.updateIndex({ projectId, version: index.data!.version, paths, stage }),
    onSettled: refresh,
    onError: (cause, { stage }) =>
      showToast({
        variant: 'error',
        title: t('review.failed', { value0: t(stage ? 'review.stage' : 'review.unstage') }),
        description: errorMessage(cause),
      }),
  });
  return {
    projectId,
    graph: graph.data,
    index: index.data,
    error: index.error ?? graph.error,
    update,
    refresh,
  };
}
export type SourceControl = ReturnType<typeof useSourceControl>;
