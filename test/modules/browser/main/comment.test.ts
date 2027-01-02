// @vitest-environment jsdom
import { runInThisContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { browserShortcut, commentSelectionSchema } from '../../../../src/modules/browser/contract';
import { commentOverlayCode } from '../../../../src/modules/browser/main/comment';

function runOverlay(request: object) {
  const result = runInThisContext(commentOverlayCode(request)) as {
    ok: boolean;
    value?: unknown;
    message?: string;
  };
  if (!result.ok) throw new Error(result.message);
  return result.value;
}

describe('browserShortcut', () => {
  it('recognizes comment, history, and hard reload shortcuts', () => {
    expect(browserShortcut('e', true, false, false)).toBe('e');
    expect(browserShortcut('E', true, false, true)).toBeNull();
    expect(browserShortcut('h', true, false, false)).toBe('h');
    expect(browserShortcut('r', true, false, false)).toBe('r');
    expect(browserShortcut('r', true, false, true)).toBe('hard-reload');
    expect(browserShortcut('F5', true, false, true)).toBe('hard-reload');
    expect(browserShortcut('t', true, false, true)).toBe('restore');
  });
});

describe('commentOverlay', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement('div');
    container.className = 'card-wrapper';
    const child = document.createElement('p');
    child.className = 'hero-title';
    child.textContent = 'Hello Nisyro';
    child.style.color = 'rgb(31, 35, 40)';
    child.style.fontSize = '14px';
    child.style.fontWeight = '400';
    child.style.lineHeight = '21px';
    child.style.borderRadius = '12px';
    child.style.opacity = '1';
    container.appendChild(child);
    document.body.appendChild(container);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => child,
    });
  });

  afterEach(() => {
    runOverlay({ action: 'disable', revert: true });
    container.remove();
  });

  it('picks an element, switches ancestors, applies style edits with diff, and reverts cleanly', () => {
    runOverlay({ action: 'enable' });
    expect(document.getElementById('__nisyro-comment-overlay')).not.toBeNull();

    const picked = commentSelectionSchema.parse(
      runOverlay({ action: 'pick', x: 10, y: 10, zoom: 1, selectionId: 'sel-1' }),
    );
    expect(picked.selector).toBe('p.hero-title');
    expect(picked.text).toBe('Hello Nisyro');
    expect(picked.ancestors.map((item) => item.selector)).toEqual([
      'p.hero-title',
      'div.card-wrapper',
      'body',
    ]);
    expect(picked.styles.color).toBe('#1F2328');
    expect(picked.styles.fontSize).toBe(14);

    expect(picked.ancestors[0]?.text).toBe(picked.text.slice(0, 80));
    container.querySelector('p')!.getBoundingClientRect = () => new DOMRect(10, 10, 180, 36);
    runOverlay({ action: 'captureSelection', active: true });
    const overlay = document.getElementById('__nisyro-comment-overlay')!;
    expect((overlay.firstElementChild as HTMLElement).style.display).toBe('none');
    expect((overlay.lastElementChild as HTMLElement).style.display).toBe('block');
    expect(getComputedStyle(overlay.lastElementChild!).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    runOverlay({ action: 'captureSelection', active: false });
    expect((overlay.firstElementChild as HTMLElement).style.display).not.toBe('none');
    expect(picked.diff).toEqual([]);

    const styled = commentSelectionSchema.parse(
      runOverlay({
        action: 'applyStyle',
        zoom: 1,
        patch: { color: '#1E6EF4', fontSize: 18, borderRadius: 16, opacity: 80 },
      }),
    );
    expect(styled.styles.color).toBe('#1E6EF4');
    expect(styled.styles.fontSize).toBe(18);
    expect(styled.styles.borderRadius).toBe(16);
    expect(styled.styles.opacity).toBe(80);
    expect(styled.diff.map((item) => item.property)).toEqual(
      expect.arrayContaining(['color', 'font-size', 'border-radius', 'opacity']),
    );

    const parent = commentSelectionSchema.parse(
      runOverlay({ action: 'selectAncestor', index: 1, zoom: 1 }),
    );
    expect(parent.selector).toBe('div.card-wrapper');
    expect(parent.selectedIndex).toBe(1);
    const child = container.querySelector('p')!;
    expect(document.querySelector(picked.path!)).toBe(child);
    expect(child.style.fontSize).toBe('14px');

    runOverlay({ action: 'clear', revert: true });
    runOverlay({ action: 'disable', revert: true });
    expect(document.getElementById('__nisyro-comment-overlay')).toBeNull();
  });

  it('previews zero values and restores the exact inline priority on cancel', () => {
    const child = container.querySelector('p')!;
    child.style.setProperty('font-size', '16px', 'important');
    child.style.borderRadius = '9999px';
    runOverlay({ action: 'enable' });
    commentSelectionSchema.parse(runOverlay({ action: 'pick', x: 1, y: 1 }));
    const result = commentSelectionSchema.parse(
      runOverlay({ action: 'applyStyle', patch: { opacity: 0, lineHeight: 0, fontSize: 24 } }),
    );
    expect(result.styles).toMatchObject({ opacity: 0, lineHeight: 0, fontSize: 24 });
    expect(result.diff.map((item) => item.property)).toEqual(
      expect.arrayContaining(['opacity', 'line-height', 'font-size']),
    );
    runOverlay({ action: 'clear', revert: true });
    expect(child.style.fontSize).toBe('16px');
    expect(child.style.getPropertyPriority('font-size')).toBe('important');
    expect(child.style.borderRadius).toBe('9999px');
  });

  it('records box styles, preserves mixed edges and restores the original inline CSS', () => {
    const child = container.querySelector('p')!;
    child.style.cssText =
      'width:256.2px;height:41px;padding:16px 12px 0 16px;margin:0;border:0 solid black';
    runOverlay({ action: 'enable' });
    const pick = commentSelectionSchema.parse(runOverlay({ action: 'pick', x: 5, y: 5 }));
    expect(pick.styles).toMatchObject({
      width: 256.2,
      height: 41,
      paddingTop: 16,
      paddingRight: 12,
      paddingBottom: 0,
      paddingLeft: 16,
      visible: true,
    });
    const patch = {
      width: 213.5,
      height: 71,
      paddingTop: 5,
      paddingRight: 6,
      paddingLeft: 7,
      paddingBottom: 8,
      marginTop: -10,
      marginLeft: 9,
      marginBottom: 4,
      marginRight: 7,
      borderWidth: 3,
      borderColor: '#123456',
      visible: false,
    };
    const updated = commentSelectionSchema.parse(runOverlay({ action: 'applyStyle', patch }));
    expect(updated.styles).toMatchObject(patch);
    expect(updated.diff.map((item) => item.property)).toEqual(
      expect.arrayContaining([
        'width',
        'height',
        'border-width',
        'border-color',
        'visibility',
        'padding-top',
        'padding-right',
        'padding-bottom',
        'padding-left',
        'margin-top',
        'margin-right',
        'margin-bottom',
        'margin-left',
      ]),
    );
    runOverlay({ action: 'clear', revert: true });
    const again = commentSelectionSchema.parse(runOverlay({ action: 'pick', x: 5, y: 5 }));
    expect(again.styles).toEqual(pick.styles);
  });

  it('persists committed comments with markers, reopens saved comments, and reverts on removal', () => {
    runOverlay({ action: 'enable' });
    runOverlay({ action: 'pick', x: 10, y: 10, zoom: 1, selectionId: 'sel-a' });
    runOverlay({ action: 'applyStyle', zoom: 1, patch: { fontSize: 20 } });

    const committed = runOverlay({
      action: 'commitCurrent',
      commentId: 'c-1',
      commentText: '放大标题字号',
      zoom: 1,
    }) as { commentId: string };
    expect(committed.commentId).toBe('c-1');
    const child = container.querySelector('p')!;
    expect(child.style.fontSize).toBe('20px');

    runOverlay({ action: 'hoverSaved', commentId: 'c-1' });
    const reopened = commentSelectionSchema.parse(
      runOverlay({ action: 'openSaved', commentId: 'c-1', zoom: 1 }),
    );
    expect(reopened.commentId).toBe('c-1');
    expect(reopened.initialComment).toBe('放大标题字号');
    expect(reopened.styles.fontSize).toBe(20);
    runOverlay({ action: 'applyStyle', patch: { fontSize: 30 } });
    runOverlay({ action: 'clear', revert: true });
    expect(child.style.fontSize).toBe('20px');

    runOverlay({ action: 'removeSaved', commentId: 'c-1', revert: true });
    expect(child.style.fontSize).toBe('14px');

    runOverlay({ action: 'clearSavedMarkers' });
    runOverlay({ action: 'disable', revert: true });
  });
});
