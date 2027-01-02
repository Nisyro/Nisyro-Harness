import type { CommentRect } from '../contract';

export function commentPosition(
  target: CommentRect,
  width: number,
  height: number,
  preferredWidth: number,
  preferredHeight: number,
  chat?: CommentRect,
) {
  const gap = 10;
  const w = Math.min(preferredWidth, Math.max(1, width - 2 * gap));
  const clamp = (value: number, limit: number) => Math.max(gap, Math.min(value, limit - gap));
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
  const choose = (items: typeof rooms) =>
    items.find((room) => room.x === x && room.height >= Math.min(preferredHeight, 320)) ??
    best(items);
  let room = choose(choices);
  if (room.height < Math.min(preferredHeight, 175)) room = choose(rooms);
  if (room.height < 96) {
    for (const left of [target.x + target.width + gap, gap]) {
      const available = left === gap ? target.x - 2 * gap : width - left - gap;
      if (available >= 220)
        return {
          x: left,
          y: gap,
          width: Math.min(w, available),
          height: Math.min(preferredHeight, height - 2 * gap),
        };
    }
    const top = target.y + target.height / 2 > height / 2;
    const h = Math.max(1, Math.min(preferredHeight, height / 2 - gap));
    return { x, y: top ? gap : height - h - gap, width: w, height: h };
  }
  const h = Math.min(preferredHeight, room.height);
  const y =
    room.x === x
      ? room.above
        ? room.y + room.height - h
        : room.y
      : Math.max(room.y, Math.min(room.y + room.height - h, target.y));
  return { x: room.x, y, width: w, height: h };
}
