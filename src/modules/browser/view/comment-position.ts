import type { CommentRect } from '../contract';

export function commentPosition(
  target: CommentRect,
  width: number,
  height: number,
  preferredWidth: number,
  preferredHeight: number,
  chat?: CommentRect,
  manual?: Pick<CommentRect, 'x' | 'y'>,
) {
  const gap = 10;
  const w = Math.min(preferredWidth, Math.max(1, width - 2 * gap));
  const clamp = (value: number, limit: number) => Math.max(gap, Math.min(value, limit - gap));
  const fullHeight = Math.max(1, Math.min(preferredHeight, height - 2 * gap));
  if (manual)
    return {
      x: clamp(manual.x, width - w),
      y: clamp(manual.y, height - fullHeight),
      width: w,
      height: fullHeight,
    };
  const x = clamp(target.x + (target.width - w) / 2, width - w);
  const below = Math.max(gap, target.y + target.height + gap);
  const above = Math.min(height - gap, target.y - gap);
  const rooms = [
    { x, y: below, width: w, height: height - gap - below, above: false },
    { x, y: gap, width: w, height: above - gap, above: true },
  ];
  for (const left of [target.x + target.width + gap, target.x - gap - w]) {
    if (left >= gap && left + w <= width - gap)
      rooms.push({ x: left, y: gap, width: w, height: height - gap * 2, above: false });
  }
  const choices = rooms.flatMap((room) => {
    if (
      !chat ||
      room.x + w <= chat.x ||
      room.x >= chat.x + chat.width ||
      room.y >= chat.y + chat.height ||
      room.y + room.height <= chat.y
    )
      return [room];
    return [
      { ...room, height: chat.y - room.y - gap },
      {
        ...room,
        y: chat.y + chat.height + gap,
        height: room.y + room.height - chat.y - chat.height - gap,
      },
    ];
  });
  const best = (items: typeof rooms) =>
    items.reduce((a, b) =>
      Math.min(a.height, preferredHeight) >= Math.min(b.height, preferredHeight) ? a : b,
    );
  const unrestricted = best(rooms);
  if (unrestricted.height < fullHeight) {
    const bottom = target.y + target.height;
    const nearBottom =
      bottom >= 0 && bottom <= height + Math.min(height / 4, fullHeight / 2) && bottom > height / 2;
    return { x, y: nearBottom ? height - gap - fullHeight : gap, width: w, height: fullHeight };
  }
  const clear =
    choices.find((room) => room.height >= fullHeight) ??
    choices.find((room) => room.x === x && room.height >= Math.min(320, fullHeight)) ??
    best(choices);
  const room = clear.height >= Math.min(320, fullHeight) ? clear : unrestricted;
  const h = Math.min(fullHeight, room.height);
  const y =
    room.x === x
      ? room.above
        ? room.y + room.height - h
        : room.y
      : Math.max(room.y, Math.min(room.y + room.height - h, target.y));
  return { x: room.x, y, width: w, height: h };
}
