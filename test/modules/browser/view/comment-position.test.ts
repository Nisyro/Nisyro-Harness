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
