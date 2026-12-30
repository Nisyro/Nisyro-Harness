export default function frameOwner(point, scroll) {
  const { document, innerWidth, innerHeight, getComputedStyle } = globalThis;
  if (
    this.localName !== 'iframe' ||
    !this.isConnected ||
    this.closest('[hidden],[inert],[aria-hidden=true]')
  )
    return;
  if (scroll) this.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  const box = this.getBoundingClientRect();
  if (!box.width || !box.height || !this.offsetWidth || !this.offsetHeight) return;
  for (let parent = this; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (
      style.opacity === '0' ||
      style.visibility !== 'visible' ||
      style.transform !== 'none' ||
      style.rotate !== 'none' ||
      style.scale !== 'none' ||
      style.translate !== 'none'
    )
      return;
  }
  const scaleX = box.width / this.offsetWidth;
  const scaleY = box.height / this.offsetHeight;
  const x = point
    ? box.left + (this.clientLeft + point.x) * scaleX
    : (Math.max(0, box.left) + Math.min(innerWidth, box.right)) / 2;
  const y = point
    ? box.top + (this.clientTop + point.y) * scaleY
    : (Math.max(0, box.top) + Math.min(innerHeight, box.bottom)) / 2;
  const exposed =
    x >= 0 &&
    x < innerWidth &&
    y >= 0 &&
    y < innerHeight &&
    document.elementFromPoint(x, y) === this;
  return {
    x,
    y,
    exposed,
    focused: document.activeElement === this,
    title: this.title.slice(0, 150),
  };
}
