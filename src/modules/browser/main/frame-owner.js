export default function frameOwner(point, scroll) {
  const { document, innerWidth, innerHeight, getComputedStyle, DOMMatrixReadOnly } = globalThis;
  if (
    this.localName !== 'iframe' ||
    !this.isConnected ||
    this.closest('[hidden],[inert],[aria-hidden=true]')
  )
    return;
  if (scroll) this.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  const box = this.getBoundingClientRect();
  if (!box.width || !box.height || !this.offsetWidth || !this.offsetHeight) return;
  let transform = new DOMMatrixReadOnly();
  for (let parent = this; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (
      style.opacity === '0' ||
      style.visibility !== 'visible' ||
      style.perspective !== 'none' ||
      style.offsetPath !== 'none'
    )
      return;
    let local = new DOMMatrixReadOnly();
    if (style.rotate !== 'none') {
      const angle = /^(?:z )?(-?[0-9.]+)deg$/.exec(style.rotate);
      if (!angle || !Number.isFinite(Number(angle[1]))) return;
      local = local.rotate(Number(angle[1]));
    }
    if (style.scale !== 'none') {
      const factors = style.scale.split(/\s+/).map(Number);
      if (factors.length > 2 || !factors.every(Number.isFinite)) return;
      local = local.scale(factors[0], factors[1] ?? factors[0]);
    }
    if (style.transform !== 'none') local = local.multiply(new DOMMatrixReadOnly(style.transform));
    if (!local.is2D) return;
    transform = local.multiply(transform);
  }
  const { a, b, c, d } = transform;
  const determinant = a * d - b * c;
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 0.0001) return;
  const w = this.offsetWidth,
    h = this.offsetHeight;
  const width = Math.abs(a * w) + Math.abs(c * h),
    height = Math.abs(b * w) + Math.abs(d * h);
  if (!width || !height) return;
  const inner = getComputedStyle(this);
  const localX = point ? this.clientLeft + Number.parseFloat(inner.paddingLeft) + point.x : w / 2;
  const localY = point ? this.clientTop + Number.parseFloat(inner.paddingTop) + point.y : h / 2;
  const x =
    box.left + box.width / 2 + ((a * (localX - w / 2) + c * (localY - h / 2)) * box.width) / width;
  const y =
    box.top +
    box.height / 2 +
    ((b * (localX - w / 2) + d * (localY - h / 2)) * box.height) / height;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const hit = (x, y) =>
    x >= 0 &&
    x < innerWidth &&
    y >= 0 &&
    y < innerHeight &&
    document.elementFromPoint(x, y) === this;
  const exposed = localX >= 0 && localY >= 0 && localX < w && localY < h && hit(x, y);
  return {
    x,
    y,
    exposed,
    focused: document.activeElement === this,
    title: this.title.slice(0, 150),
  };
}
