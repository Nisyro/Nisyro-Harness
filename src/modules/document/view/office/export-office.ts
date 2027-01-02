import { DocumentClient } from '@p10node/office-engine';
import { zipSync } from 'fflate';
import { t } from '../../../../core/protocol/i18n';
import { documentClient } from '../client';

interface Page {
  w: number;
  h: number;
  svg: string;
}

function imageSource(page: Page) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(page.svg)}`;
}

async function png(page: Page) {
  const image = new Image();
  image.src = imageSource(page);
  await image.decode();
  const canvas = document.createElement('canvas');
  const scale = Math.min(2, 4096 / Math.max(page.w, page.h));
  canvas.width = Math.ceil(page.w * scale);
  canvas.height = Math.ceil(page.h * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(t('document.office_share_failed'));
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
  canvas.width = 0;
  if (!blob) throw new Error(t('document.office_share_failed'));
  return new Uint8Array(await blob.arrayBuffer());
}

function printable(pages: Page[]) {
  const styles = pages.map(({ w, h }, i) => `@page p${i}{size:${w}px ${h}px;margin:0}`).join('');
  const images = pages
    .map(
      (page, i) =>
        `<img style="page:p${i};width:${page.w}px;height:${page.h}px" src="${imageSource(page)}">`,
    )
    .join('');
  return `<!DOCTYPE html><meta charset="utf-8"><style>body{margin:0}img{display:block;break-after:page}img:last-child{break-after:auto}${styles}</style>${images}`;
}

export async function exportOffice(name: string, bytes: Uint8Array, kind: 'pdf' | 'image') {
  const title = name.replace(/\.[^.]+$/, '').slice(0, 200);
  const client = await DocumentClient.open(new Blob([new Uint8Array(bytes)]), {
    name,
    worker: false,
  });
  try {
    const result = await client.call('pages.svg');
    if (!('pages' in result) || !result.pages.length) throw new Error(t('document.office_invalid'));
    if (result.total !== result.pages.length) throw new Error(t('document.office_export_limit'));
    const { pages } = result;
    if (kind === 'pdf')
      return await documentClient.exportDocument({ format: 'pdf', title, html: printable(pages) });
    if (pages.length === 1)
      return await documentClient.exportDocument({
        format: 'png',
        title,
        bytes: await png(pages[0]!),
      });
    const images: Record<string, Uint8Array> = {};
    for (const [i, page] of pages.entries())
      images[`${String(i + 1).padStart(3, '0')}.png`] = await png(page);
    return await documentClient.exportDocument({
      format: 'zip',
      title,
      bytes: zipSync(images, { level: 0 }),
    });
  } finally {
    client.destroy();
  }
}
