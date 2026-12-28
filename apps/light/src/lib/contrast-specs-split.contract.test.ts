/**
 * The rendered WebKit checks stay split by screen, and every part still runs
 * (L-474).
 *
 * ============================================================================
 * WHY THIS EXISTS
 * ============================================================================
 * L-303 moved changelog entries into files of their own, and changelog
 * conflicts went from 8 to 0. The monthly recount on 28 Dec 2026 found the next
 * shared spot: `apps/light/e2e/contrast-webkit.spec.ts`. It had grown to 10,544
 * lines, because every layout fix appended its WebKit check to it. Between #423
 * and #780 it caused 7 of the 9 merges where git stopped and asked a person
 * (#605, #606, #629, #652, #711, #712, #722), each one another local verify
 * and another CI run.
 *
 * So it is now one file per screen in `apps/light/e2e/contrast-webkit/`, with
 * the harness in `session.ts` and helpers used by more than one screen in
 * `shared.ts`. This guards three things:
 *
 *   1. The single file does not come back.
 *   2. `pnpm webkit` reaches every spec in the folder by a glob, so a new file
 *      cannot sit there unrun — the failure class this repository calls a
 *      silently inert guard.
 *   3. No spec under `apps/light/e2e/` grows past {@link MAX_SPEC_LINES} lines.
 *      When one does, split it by what it tests — not by raising the number.
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { REPO_ROOT } from './repo-scan.ts';

/** The biggest part after the split was 1,887 lines (the Tracker). */
export const MAX_SPEC_LINES = 2000;

const E2E = 'apps/light/e2e';
const SPLIT_DIR = `${E2E}/contrast-webkit`;
const OLD_FILE = `${E2E}/contrast-webkit.spec.ts`;
const SPLIT_GLOB = `${SPLIT_DIR}/*.spec.ts`;

export interface SpecSize {
  readonly path: string;
  readonly lines: number;
}

/** The specs longer than `limit` lines. Exactly `limit` is allowed. */
export function oversizedSpecs(sizes: readonly SpecSize[], limit: number): string[] {
  return sizes.filter((size) => size.lines > limit).map((size) => size.path);
}

function lineCount(text: string): number {
  if (text === '') return 0;
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

function specsUnder(folder: string): SpecSize[] {
  const out: SpecSize[] = [];
  for (const entry of readdirSync(join(REPO_ROOT, folder), { withFileTypes: true })) {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      out.push(...specsUnder(path));
    } else if (entry.name.endsWith('.spec.ts')) {
      out.push({ path, lines: lineCount(readFileSync(join(REPO_ROOT, path), 'utf8')) });
    }
  }
  return out;
}

function webkitScript(): string {
  const parsed: unknown = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
  return (parsed as { scripts?: Record<string, string> }).scripts?.['webkit'] ?? '';
}

describe('oversizedSpecs (L-474)', () => {
  it('lets a spec of exactly the limit through', () => {
    expect(oversizedSpecs([{ path: 'a.spec.ts', lines: 2000 }], 2000)).toEqual([]);
  });

  it('names a spec one line over the limit', () => {
    expect(oversizedSpecs([{ path: 'a.spec.ts', lines: 2001 }], 2000)).toEqual(['a.spec.ts']);
  });

  it('names only the specs that are over, in order', () => {
    const sizes = [
      { path: 'small.spec.ts', lines: 10 },
      { path: 'old.spec.ts', lines: 10_544 },
      { path: 'big.spec.ts', lines: 2500 },
    ];
    expect(oversizedSpecs(sizes, 2000)).toEqual(['old.spec.ts', 'big.spec.ts']);
  });

  it('counts lines the way an editor does', () => {
    expect(lineCount('')).toBe(0);
    expect(lineCount('one\n')).toBe(1);
    expect(lineCount('one\ntwo')).toBe(2);
  });
});

describe('the rendered WebKit checks stay split by screen (L-474)', () => {
  it('the single 10,000-line file is gone', () => {
    expect(
      existsSync(join(REPO_ROOT, OLD_FILE)),
      `${OLD_FILE} is back. Put new checks in the screen's file under ${SPLIT_DIR}/.`,
    ).toBe(false);
  });

  it('the folder holds the parts, the harness and the shared helpers', () => {
    const names = readdirSync(join(REPO_ROOT, SPLIT_DIR));
    expect(names).toContain('session.ts');
    expect(names).toContain('shared.ts');
    expect(names.filter((name) => name.endsWith('.spec.ts')).length).toBeGreaterThan(1);
  });

  it('`pnpm webkit` runs every spec in the folder, by a glob', () => {
    const script = webkitScript();
    expect(script, 'a new file in the folder would sit there unrun').toContain(SPLIT_GLOB);
    expect(script).not.toContain(OLD_FILE);
  });

  it('every spec in the folder starts the harness', () => {
    const specs = readdirSync(join(REPO_ROOT, SPLIT_DIR)).filter((n) => n.endsWith('.spec.ts'));
    for (const name of specs) {
      const text = readFileSync(join(REPO_ROOT, SPLIT_DIR, name), 'utf8');
      expect(text, `${name} never calls useHarness(), so it has no browser`).toMatch(
        /^useHarness\(\);$/m,
      );
    }
  });

  it(`no spec under ${E2E} is longer than ${String(MAX_SPEC_LINES)} lines`, () => {
    const specs = specsUnder(E2E);
    expect(specs.length).toBeGreaterThan(0);
    expect(
      oversizedSpecs(specs, MAX_SPEC_LINES),
      'Split it by what it tests. One long file is one place every change edits.',
    ).toEqual([]);
  });
});
