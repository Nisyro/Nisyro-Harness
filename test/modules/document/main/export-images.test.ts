import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, vi, expect } from 'vitest';
import { provideTestHostPorts } from '../../../core/host-mock';
import { hostPorts } from '../../../../src/core/ports';
import { exportDocument } from '../../../../src/modules/document/main/export';

vi.mock('electron', () => ({}));
vi.mock(
  '../../../../src/modules/workspace',
  async () => import('../../../../src/modules/workspace/main/disk-name'),
);

it('saves numbered PNGs in separate directories without overwriting a previous export', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'office-images-'));
  const pickFiles = vi.fn().mockResolvedValue([parent]);
  provideTestHostPorts({
    workspaceClient: () => ({}),
    desktop: { ...hostPorts().desktop, pickFiles, reveal: vi.fn() },
  });
  try {
    const images = [new Uint8Array([1]), new Uint8Array([2])];
    const save = () => exportDocument({ format: 'images', title: 'Slides', images });
    const first = await save();
    expect(first).toBeTruthy();
    expect(readdirSync(first!)).toEqual(['001.png', '002.png']);
    expect([...readFileSync(join(first!, '002.png'))]).toEqual([2]);
    expect(await save()).not.toBe(first);
    pickFiles.mockResolvedValueOnce([]);
    expect(await save()).toBeNull();
    expect(readdirSync(parent)).toHaveLength(2);
  } finally {
    provideTestHostPorts({});
    rmSync(parent, { recursive: true, force: true });
  }
});
