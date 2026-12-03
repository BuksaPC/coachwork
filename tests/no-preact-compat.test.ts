import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Importing preact/compat anywhere makes every <input onChange> fire per input event (React semantics), so slider
// gestures end on each sample and a single drag becomes many undo steps.
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(p) ? [p] : []; });
describe('preact/compat', () => {
  it('is never imported by the app', () => {
    expect(files('src').filter((f) => /from ['"]preact\/compat['"]/.test(readFileSync(f, 'utf8')))).toEqual([]);
  });
});
