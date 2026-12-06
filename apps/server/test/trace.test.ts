import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { matrix, trace } from '../../../scripts/trace.ts';

describe('safety traceability', () => {
  it('every hazard and safety requirement has a verifying test or a recorded manual review', () => {
    const t = trace();
    expect(t.ids.length).toBeGreaterThan(15);
    expect(t.unknown).toEqual([]);
    expect(t.missing).toEqual([]);
  });
  it('the committed matrix is up to date', () => {
    expect(readFileSync(join(import.meta.dirname, '../../../docs/certification/TRACEABILITY.md'), 'utf8')).toBe(matrix(trace()));
  });
});
