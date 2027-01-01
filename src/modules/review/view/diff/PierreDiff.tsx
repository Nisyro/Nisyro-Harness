import { Fragment, useSyncExternalStore, type CSSProperties } from 'react';
import { EllipsisHorizontalIcon } from '@heroicons/react/24/outline';
import { parseDiffFromFile } from '@pierre/diffs';
import { File, FileDiff, MultiFileDiff } from '@pierre/diffs/react';
import { t as i18nT } from '../../../../core/protocol/i18n';
import { ToolCard } from '../../../../ui/agent/ToolCard';
import { FileIcon } from '../../../../ui/FileIcon';

const tokenStyle = {
  '--diffs-font-family': 'var(--font-mono)',
  '--diffs-header-font-family': 'var(--font-sans)',
  '--diffs-font-size': 'var(--text-ui-chat-body)',
  '--diffs-line-height': 'var(--text-ui-chat-body--line-height)',
  '--diffs-addition-color-override': 'var(--success)',
  '--diffs-deletion-color-override': 'var(--danger)',
  '--diffs-bg-addition-override': 'var(--success-tint)',
  '--diffs-bg-deletion-override': 'var(--danger-tint)',
  '--diffs-bg-addition-emphasis-override': 'color-mix(in srgb, var(--success) 28%, transparent)',
  '--diffs-bg-deletion-emphasis-override': 'color-mix(in srgb, var(--danger) 28%, transparent)',
  '--diffs-fg-number-override': 'var(--ink-3)',
  '--diffs-bg': 'transparent',
  '--diffs-light-bg': 'transparent',
  '--diffs-dark-bg': 'transparent',
} as CSSProperties;

const reviewSurfaceCSS =
  ':host, pre, code { --diffs-bg: transparent; --diffs-light-bg: transparent; --diffs-dark-bg: transparent; background-color: transparent; } [data-separator=line-info], [data-separator=line-info-basic] { background-color: var(--field); }';

const splitSurfaceCSS =
  reviewSurfaceCSS +
  ' [data-diff] { --diffs-gap-style: none; } [data-expand-button], [data-separator-content] { background-color: transparent; } [data-content-buffer] { background-image: none; }';

const transparentSurfaceCSS =
  reviewSurfaceCSS + ' [data-separator] [data-expand-button] { display: none; }';

const baseOptions = {
  diffStyle: 'unified',
  lineDiffType: 'word',
  disableFileHeader: true,
  theme: { light: 'github-light', dark: 'github-dark' },
  unsafeCSS: transparentSurfaceCSS,
} as const;

function fileName(path: string) {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

function subscribeRootClass(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
}

function useAppThemeType() {
  return useSyncExternalStore(subscribeRootClass, () =>
    document.documentElement.classList.contains('dark') ? 'dark' : 'light',
  );
}

const withFinalNewline = (text: string) => (text && !text.endsWith('\n') ? `${text}\n` : text);

export function ReviewDiff({
  path,
  before,
  after,
  split,
}: {
  path: string;
  before: string;
  after: string;
  split: boolean;
}) {
  const themeType = useAppThemeType();
  return (
    <MultiFileDiff
      oldFile={{ name: path, contents: before }}
      newFile={{ name: path, contents: after }}
      options={{
        ...baseOptions,
        themeType,
        overflow: 'wrap',
        diffStyle: split ? 'split' : 'unified',
        hunkSeparators: split ? 'line-info-basic' : 'line-info',
        unsafeCSS: split ? splitSurfaceCSS : reviewSurfaceCSS,
        onPostRender: (node, _instance, phase) => {
          if (phase === 'unmount') return;
          for (const label of node.shadowRoot?.querySelectorAll('[data-unmodified-lines]') ?? []) {
            const match = /^(\d+)/.exec(label.textContent);
            if (match) label.textContent = i18nT('review.unchanged', { count: Number(match[1]) });
          }
        },
      }}
      style={tokenStyle}
    />
  );
}

export function CodeFileCard({
  path,
  content,
  failed,
}: {
  path: string;
  content: string;
  failed: boolean;
}) {
  const themeType = useAppThemeType();
  return (
    <ToolCard
      bodyClassName="max-h-80 overflow-y-auto"
      copyText={content}
      failed={failed}
      icon={<FileIcon path={path} />}
      title={fileName(path)}
      titleTooltip={path || undefined}
    >
      <File
        file={{ name: path, contents: withFinalNewline(content) }}
        options={{
          disableFileHeader: true,
          overflow: 'wrap',
          theme: baseOptions.theme,
          themeType,
          unsafeCSS: transparentSurfaceCSS,
        }}
        style={tokenStyle}
      />
    </ToolCard>
  );
}

type EditDiffContext = {
  startLine: number;
  oldLines: number;
  newLines: number;
  oldSnippet?: string;
  newSnippet?: string;
};

function foldedLinesBetween(
  prev: EditDiffContext | undefined,
  curr: EditDiffContext | undefined,
): number | undefined {
  if (!prev || !curr) return undefined;
  const prevEnd = prev.startLine + prev.newLines - 1;
  const currEnd = curr.startLine + curr.oldLines - 1;
  if (curr.startLine > prevEnd + 1) return curr.startLine - prevEnd - 1;
  if (prev.startLine > currEnd + 1) return prev.startLine - currEnd - 1;
  return 0;
}

export function EditDiffCard({
  path,
  edits,
  failed,
}: {
  path: string;
  edits: readonly { oldText: string; newText: string; context?: EditDiffContext }[];
  failed: boolean;
}) {
  const themeType = useAppThemeType();
  const diffs = edits.map(({ oldText, newText, context }) => {
    const oldSource = context?.oldSnippet ?? oldText;
    const newSource = context?.newSnippet ?? newText;
    const parsed = parseDiffFromFile(
      { name: path, contents: withFinalNewline(oldSource) },
      { name: path, contents: withFinalNewline(newSource) },
      { context: 3 },
    );
    if (!context || context.oldSnippet === undefined || context.startLine <= 1) return parsed;
    const offset = context.startLine - 1;
    return {
      ...parsed,
      isPartial: true,
      hunks: parsed.hunks.map((hunk, hunkIndex) => ({
        ...hunk,
        collapsedBefore: hunkIndex === 0 ? 0 : hunk.collapsedBefore,
        additionStart: hunk.additionStart + offset,
        deletionStart: hunk.deletionStart + offset,
      })),
    };
  });
  const added = diffs.reduce(
    (total, fileDiff) => total + fileDiff.hunks.reduce((sum, hunk) => sum + hunk.additionLines, 0),
    0,
  );
  const deleted = diffs.reduce(
    (total, fileDiff) => total + fileDiff.hunks.reduce((sum, hunk) => sum + hunk.deletionLines, 0),
    0,
  );
  const relabelSeparators = (node: HTMLElement, _instance: unknown, phase: string) => {
    if (phase === 'unmount') return;
    const root = node.shadowRoot;
    if (!root) return;
    for (const label of root.querySelectorAll<HTMLElement>('[data-unmodified-lines]')) {
      const match = /^(\d+)/.exec(label.textContent);
      if (match) label.textContent = i18nT('review.lines_folded', { count: Number(match[1]) });
    }
  };
  return (
    <ToolCard
      bodyClassName="max-h-80 overflow-y-auto"
      failed={failed}
      icon={<FileIcon path={path} />}
      stats={{ added, deleted }}
      title={fileName(path)}
      titleTooltip={path || undefined}
    >
      {diffs.map((fileDiff, index) => {
        const foldedCount =
          index > 0 ? foldedLinesBetween(edits[index - 1]?.context, edits[index]?.context) : 0;
        return (
          <Fragment key={index}>
            {index > 0 &&
              (foldedCount === 0 ? (
                <div className="border-t border-line" />
              ) : (
                <div
                  data-diff-collapsed
                  className="flex h-6 select-none items-center gap-1.5 border-y border-line bg-field px-3 text-ui-subhead text-ink-3"
                >
                  <EllipsisHorizontalIcon aria-hidden className="size-3.5 shrink-0" />
                  <span>
                    {foldedCount === undefined
                      ? i18nT('review.unchanged_lines_folded')
                      : i18nT('review.lines_folded', { count: foldedCount })}
                  </span>
                </div>
              ))}
            <FileDiff
              fileDiff={fileDiff}
              options={{
                ...baseOptions,
                hunkSeparators: 'line-info-basic',
                onPostRender: relabelSeparators,
                overflow: 'wrap',
                themeType,
              }}
              style={tokenStyle}
            />
          </Fragment>
        );
      })}
    </ToolCard>
  );
}
