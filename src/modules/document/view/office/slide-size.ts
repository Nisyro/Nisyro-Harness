import { zipSync } from 'fflate';
import { openPackage } from './package';
import { all, encode, parse, presentation } from './xml';

export const EMU_PER_CM = 360000;
export const MIN_SLIDE_CM = 5;
export const MAX_SLIDE_CM = 142;

export type SlideSizePresetKey =
  'widescreen' | 'standard' | 'wide16x10' | 'a4Landscape' | 'a4Portrait';

export interface SlideSizePreset {
  key: SlideSizePresetKey;
  labelKey: string;
  widthCm: number;
  heightCm: number;
  cx: number;
  cy: number;
  type?: string;
}

export interface SlideSizeInfo {
  widthCm: number;
  heightCm: number;
  preset: SlideSizePresetKey | 'custom';
}

export const slideSizePresets: SlideSizePreset[] = [
  {
    key: 'widescreen',
    labelKey: 'document.office_slide_widescreen',
    widthCm: 33.87,
    heightCm: 19.05,
    cx: 12192000,
    cy: 6858000,
    type: 'screen16x9',
  },
  {
    key: 'standard',
    labelKey: 'document.office_slide_standard',
    widthCm: 25.4,
    heightCm: 19.05,
    cx: 9144000,
    cy: 6858000,
    type: 'screen4x3',
  },
  {
    key: 'wide16x10',
    labelKey: 'document.office_slide_16_10',
    widthCm: 25.4,
    heightCm: 15.88,
    cx: 9144000,
    cy: 5715000,
    type: 'screen16x10',
  },
  {
    key: 'a4Landscape',
    labelKey: 'document.office_slide_a4_landscape',
    widthCm: 29.7,
    heightCm: 21,
    cx: 10692000,
    cy: 7560000,
  },
  {
    key: 'a4Portrait',
    labelKey: 'document.office_slide_a4_portrait',
    widthCm: 21,
    heightCm: 29.7,
    cx: 7560000,
    cy: 10692000,
  },
];

function roundCm(emu: number) {
  return Number((emu / EMU_PER_CM).toFixed(2));
}

function matchPreset(widthCm: number, heightCm: number): SlideSizePresetKey | 'custom' {
  const matched = slideSizePresets.find(
    (preset) =>
      Math.abs(preset.widthCm - widthCm) <= 0.15 && Math.abs(preset.heightCm - heightCm) <= 0.15,
  );
  return matched?.key ?? 'custom';
}

export function readSlideSize(bytes: Uint8Array): SlideSizeInfo {
  const { parts } = openPackage(bytes, 'pptx');
  const doc = parse(parts, 'ppt/presentation.xml');
  const node = all(doc, presentation, 'sldSz')[0];
  const rawCx = Number(node?.getAttribute('cx'));
  const rawCy = Number(node?.getAttribute('cy'));
  const cx = Number.isFinite(rawCx) && rawCx > 0 ? rawCx : 12192000;
  const cy = Number.isFinite(rawCy) && rawCy > 0 ? rawCy : 6858000;
  const widthCm = roundCm(cx);
  const heightCm = roundCm(cy);
  return { widthCm, heightCm, preset: matchPreset(widthCm, heightCm) };
}

export function applySlideSize(
  bytes: Uint8Array,
  widthCm: number,
  heightCm: number,
  presetKey?: SlideSizePresetKey | 'custom',
): Uint8Array {
  if (
    !Number.isFinite(widthCm) ||
    !Number.isFinite(heightCm) ||
    widthCm < MIN_SLIDE_CM ||
    widthCm > MAX_SLIDE_CM ||
    heightCm < MIN_SLIDE_CM ||
    heightCm > MAX_SLIDE_CM
  ) {
    throw new RangeError('Slide size out of supported range');
  }
  const { parts } = openPackage(bytes, 'pptx');
  const doc = parse(parts, 'ppt/presentation.xml');
  const preset =
    presetKey && presetKey !== 'custom'
      ? slideSizePresets.find(
          (item) =>
            item.key === presetKey &&
            Math.abs(item.widthCm - widthCm) <= 0.05 &&
            Math.abs(item.heightCm - heightCm) <= 0.05,
        )
      : undefined;
  const cx = preset ? preset.cx : Math.round(widthCm * EMU_PER_CM);
  const cy = preset ? preset.cy : Math.round(heightCm * EMU_PER_CM);
  let node = all(doc, presentation, 'sldSz')[0];
  if (!node) {
    node = doc.createElementNS(presentation, 'p:sldSz');
    doc.documentElement.append(node);
  }
  node.setAttribute('cx', String(cx));
  node.setAttribute('cy', String(cy));
  if (preset?.type) node.setAttribute('type', preset.type);
  else node.removeAttribute('type');
  parts['ppt/presentation.xml'] = encode(doc);
  return new Uint8Array(zipSync(parts, { level: 4 }));
}
