import { expect, it } from 'vitest';
import { commentPosition } from '../../../../src/modules/browser/view/comment-position';

it('places the editor below the selection and above bottom chat without resizing the page', () => {
  const target = { x: 120, y: 40, width: 256, height: 41 };
  const box = commentPosition(target, 810, 600, 320, 490, {
    x: 80,
    y: 460,
    width: 650,
    height: 130,
  });
  expect(box).toEqual({ x: 88, y: 91, width: 320, height: 359 });
});
it('flips above, fits a narrow pane and uses a side for a tall target', () => {
  const top = commentPosition({ x: 160, y: 510, width: 80, height: 38 }, 290, 600, 320, 440);
  expect(top.y + top.height).toBe(500);
  expect(top.width).toBe(270);
  const side = commentPosition({ x: 0, y: 0, width: 400, height: 600 }, 800, 600, 320, 470);
  expect(side.x).toBeGreaterThan(400);
});

it('keeps a full panel against the nearest relevant page edge for oversized selections', () => {
  const target = { x: 0, y: -100, width: 800, height: 1600 };
  expect(commentPosition(target, 800, 700, 320, 496)).toMatchObject({ y: 10, height: 496 });
  expect(commentPosition({ ...target, y: -930 }, 800, 700, 320, 496)).toMatchObject({
    y: 194,
    height: 496,
  });
  expect(commentPosition({ ...target, y: -910 }, 800, 700, 320, 72)).toMatchObject({
    y: 618,
    height: 72,
  });
  expect(
    commentPosition({ x: 0, y: 190, width: 800, height: 300 }, 800, 700, 320, 496),
  ).toMatchObject({ y: 194, height: 496 });
});
it('keeps the manually moved panel in the viewport through scrolling and resizing', () => {
  const target = { x: 0, y: 0, width: 780, height: 1200 };
  const moved = { x: 355, y: 130 };
  expect(commentPosition(target, 800, 700, 320, 496, undefined, moved)).toMatchObject(moved);
  expect(commentPosition({ ...target, y: -800 }, 400, 420, 320, 496, undefined, moved)).toEqual({
    x: 70,
    y: 10,
    width: 320,
    height: 400,
  });
});
