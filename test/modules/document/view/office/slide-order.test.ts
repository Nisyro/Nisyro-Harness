// @vitest-environment jsdom
import { strToU8, zipSync } from 'fflate';
import { expect, it } from 'vitest';
import { openPackage } from '../../../../../src/modules/document/view/office/package';
import { reorderSlides } from '../../../../../src/modules/document/view/office/slide-order';
import { all, parse, presentation, rel } from '../../../../../src/modules/document/view/office/xml';

const p14 = 'http://schemas.microsoft.com/office/powerpoint/2010/main';

function deck(withSections = false) {
  const extLst = withSections
    ? `<p:extLst><p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"><p14:sectionLst xmlns:p14="${p14}"><p14:section name="Intro" id="{1}"><p14:sldIdLst><p14:sldId id="256"/><p14:sldId id="257"/></p14:sldIdLst></p14:section><p14:section name="Outro" id="{2}"><p14:sldIdLst><p14:sldId id="258"/></p14:sldIdLst></p14:section></p14:sectionLst></p:ext></p:extLst>`
    : '';
  return zipSync({
    '[Content_Types].xml': strToU8('<Types/>'),
    'ppt/presentation.xml': strToU8(
      `<p:presentation xmlns:p="${presentation}" xmlns:r="${rel}"><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/><p:sldId id="258" r:id="rId3"/></p:sldIdLst>${extLst}</p:presentation>`,
    ),
    'ppt/_rels/presentation.xml.rels': strToU8(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="slides/slide1.xml"/><Relationship Id="rId2" Target="slides/slide2.xml"/><Relationship Id="rId3" Target="slides/slide3.xml"/></Relationships>`,
    ),
    'ppt/slides/slide1.xml': strToU8(`<p:sld xmlns:p="${presentation}"/>`),
    'ppt/slides/slide2.xml': strToU8(`<p:sld xmlns:p="${presentation}"/>`),
    'ppt/slides/slide3.xml': strToU8(`<p:sld xmlns:p="${presentation}"/>`),
  });
}

function slideIds(bytes: Uint8Array) {
  const { parts } = openPackage(bytes, 'pptx');
  const doc = parse(parts, 'ppt/presentation.xml');
  return all(doc, presentation, 'sldId').map((node) => node.getAttribute('id'));
}

function sectionSlideIds(bytes: Uint8Array) {
  const { parts } = openPackage(bytes, 'pptx');
  const doc = parse(parts, 'ppt/presentation.xml');
  return all(doc, p14, 'section').map((section) =>
    all(section, p14, 'sldId').map((node) => node.getAttribute('id')),
  );
}

it('reorders PPTX slides forward, backward, and ignores no-op moves', () => {
  const base = deck();
  expect(slideIds(reorderSlides(base, 0, 2))).toEqual(['257', '258', '256']);
  expect(slideIds(reorderSlides(base, 2, 0))).toEqual(['258', '256', '257']);
  expect(slideIds(reorderSlides(base, 1, 2))).toEqual(['256', '258', '257']);
  expect(reorderSlides(base, 1, 1)).toBe(base);
});

it('syncs section slide lists when moving slides across sections', () => {
  const base = deck(true);
  const moved = reorderSlides(base, 0, 2);
  expect(slideIds(moved)).toEqual(['257', '258', '256']);
  expect(sectionSlideIds(moved)).toEqual([['257'], ['258', '256']]);
});

it('rejects out-of-range slide indices', () => {
  const base = deck();
  expect(() => reorderSlides(base, -1, 1)).toThrow(RangeError);
  expect(() => reorderSlides(base, 0, 3)).toThrow(RangeError);
  expect(() => reorderSlides(base, 1.5, 0)).toThrow(RangeError);
});
