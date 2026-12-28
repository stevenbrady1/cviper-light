/**
 * Rendered WebKit checks for the CV check (Analysis).
 *
 * One of the files that used to be `contrast-webkit.spec.ts`, split by screen
 * so two changes rarely edit the same test file (L-474). The harness, the
 * honest limits and how this runs are in `session.ts`.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type Page } from 'playwright-core';
import { browser, contrast, goTo, judge, open, origin, useHarness } from './session.ts';
import {
  analysisComposer,
  HEADER_CAP_PX,
  openSample,
  sidewaysOverflow,
  TITLE_WINDOWS,
} from './shared.ts';

useHarness();

/**
 * The match score is the hero; the keyword check is a plain row under it (L-391).
 *
 * Both numbers are out of 100, and both used to be in the serif, the keyword
 * one in a white card — so it read as a second score. jsdom does no layout and
 * loads no fonts, so only a real engine can measure which one the eye meets.
 * Measured on the real sample result, in its grey box, as Smoke picture 3 is.
 */
const HERO_WINDOWS = [
  { width: 1000, height: 700 },
  { width: 1264, height: 720 },
  { width: 1440, height: 900 },
  { width: 375, height: 812 },
] as const;

interface HeroReport {
  readonly heroHeight: number;
  readonly scorePx: number;
  readonly keywordPx: number;
  /** True when the verdict pill sits on the numeral's row, not under the bar. */
  readonly pillBeside: boolean;
  readonly problems: readonly string[];
}

async function heroReport(page: Page): Promise<HeroReport> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const inSample = (id: string): HTMLElement | null =>
      document.querySelector(`[data-testid="analysis-sample"] [data-testid="${id}"]`);
    const hero = inSample('analysis-hero');
    const score = inSample('band-scale-score');
    const keyword = inSample('analysis-ats-score');
    const keywordValue = inSample('analysis-ats-score-value');
    const pill = inSample('analysis-verdict');
    if (!hero || !score || !keyword || !keywordValue || !pill) {
      return {
        heroHeight: 0,
        scorePx: 0,
        keywordPx: 0,
        pillBeside: false,
        problems: ['the sample has no hero, score, verdict or keyword row'],
      };
    }
    const scorePx = parseFloat(getComputedStyle(score).fontSize);
    const keywordPx = parseFloat(getComputedStyle(keywordValue).fontSize);
    if (scorePx < keywordPx * 2) {
      problems.push(
        `size: the score is ${String(scorePx)}px, the keyword number ${String(keywordPx)}px`,
      );
    }
    const heroBox = hero.getBoundingClientRect();
    const rowBox = keyword.getBoundingClientRect();
    if (hero.contains(keyword) || keyword.contains(hero)) {
      problems.push('place: the keyword row and the hero are one block');
    }
    if (rowBox.top < heroBox.bottom - 0.5) {
      problems.push(
        `place: the keyword row starts at ${String(rowBox.top)}px, above the hero's bottom ${String(heroBox.bottom)}px`,
      );
    }
    const labels = ['weak', 'possible', 'strong'].map((band) =>
      inSample(`band-scale-label-${band}`)?.getBoundingClientRect(),
    );
    for (let i = 0; i + 1 < labels.length; i += 1) {
      const left = labels[i];
      const right = labels[i + 1];
      if (!left || !right) problems.push('labels: a band label is missing');
      else if (left.right >= right.left) {
        problems.push(`labels: band labels ${String(i)} and ${String(i + 1)} touch`);
      }
    }
    const scoreBox = score.getBoundingClientRect();
    const pillBox = pill.getBoundingClientRect();
    return {
      heroHeight: heroBox.height,
      scorePx,
      keywordPx,
      pillBeside: pillBox.top < scoreBox.bottom,
      problems,
    };
  });
}

describe('the match score is the hero, the keyword check a plain row below (L-391)', () => {
  for (const viewport of HERO_WINDOWS) {
    const size = `${String(viewport.width)}×${String(viewport.height)}`;

    it(`the match score is drawn at least twice the size of the keyword number, ${size}`, async () => {
      const page = await openSample(viewport);
      const report = await heroReport(page);
      console.log(`hero at ${size}: ${JSON.stringify(report)}`);
      assert.deepEqual(
        report.problems.filter((line) => line.startsWith('size') || line.startsWith('the sample')),
        [],
      );
      await page.context().close();
    });

    it(`the keyword row starts below the hero, never beside or inside it, ${size}`, async () => {
      const page = await openSample(viewport);
      const report = await heroReport(page);
      assert.deepEqual(
        report.problems.filter((line) => line.startsWith('place') || line.startsWith('the sample')),
        [],
      );
      await page.context().close();
    });

    it(`the band labels do not touch, ${size}`, async () => {
      const page = await openSample(viewport);
      const report = await heroReport(page);
      assert.deepEqual(
        report.problems.filter(
          (line) => line.startsWith('labels') || line.startsWith('the sample'),
        ),
        [],
      );
      await page.context().close();
    });

    it(`no sideways scroll, ${size}`, async () => {
      const page = await openSample(viewport);
      assert.deepEqual(await sidewaysOverflow(page), []);
      await page.context().close();
    });
  }

  it("the match score's computed font family is Inter at weight 600, and the face loaded (L-407)", async () => {
    const page = await openSample({ width: 1000, height: 700 });
    const seen = await page.evaluate(() => {
      const score = document.querySelector(
        '[data-testid="analysis-sample"] [data-testid="band-scale-score"]',
      );
      const style = score === null ? null : getComputedStyle(score);
      return {
        family: style?.fontFamily.split(',')[0]?.trim().replaceAll(/['"]/g, '') ?? '',
        weight: style?.fontWeight ?? '',
        size: style?.fontSize ?? '',
        // A family name in the computed style proves nothing if the file never
        // arrived: the browser would draw a system fallback under that name.
        loaded: document.fonts.check('600 72px Inter'),
      };
    });
    assert.deepEqual(seen, { family: 'Inter', weight: '600', size: '72px', loaded: true });
    await page.context().close();
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a big keyword number inside the hero, and touching labels, are reported', async () => {
    const page = await openSample({ width: 1000, height: 700 });
    await page.evaluate(() => {
      const inSample = (id: string): HTMLElement | null =>
        document.querySelector(`[data-testid="analysis-sample"] [data-testid="${id}"]`);
      const value = inSample('analysis-ats-score-value');
      if (value) value.style.fontSize = '48px';
      const keyword = inSample('analysis-ats-score');
      if (keyword) inSample('analysis-hero')?.append(keyword);
      const possible = inSample('band-scale-label-possible');
      if (possible) possible.style.left = '2%';
    });
    const report = await heroReport(page);
    for (const kind of ['size:', 'place:', 'labels:']) {
      assert.ok(
        report.problems.some((line) => line.startsWith(kind)),
        `${kind} was not flagged: ${JSON.stringify(report.problems)}`,
      );
    }
    await page.context().close();
  });
});

/**
 * A suggestion's priority label stays on one line, inside its card (L-378).
 *
 * The label is the shared `StatusPill`, which does not shrink: when a long
 * section name squeezes the row on a phone, the section name wraps and the
 * label keeps its one line. Before L-378 the hand-built label shrank and broke
 * onto two lines ("Do this / first"). jsdom does no layout, so only a real
 * browser can say which of the two happened.
 *
 * The harness's `__mountPrioritySuggestions` draws the app's own
 * `AnalysisResult` with one suggestion of each priority and long section
 * names, in a phone-width column. One line is measured, not written down: the
 * label's height must be its own line height plus its padding.
 */
const PRIORITY_WINDOW = { width: 375, height: 800 } as const;

interface PriorityReport {
  readonly labels: readonly string[];
  readonly problems: readonly string[];
}

async function openPriorities(): Promise<Page> {
  const context = await browser.newContext({
    viewport: PRIORITY_WINDOW,
    colorScheme: 'light',
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/?seen=1`);
  await page.waitForSelector('[data-testid="nav-analysis"]');
  await page.evaluate(async () => {
    document.getElementById('root')?.setAttribute('hidden', '');
    const column = document.createElement('main');
    column.className = 'p-4';
    document.body.append(column);
    await (
      window as unknown as { __mountPrioritySuggestions: (into: Element) => Promise<void> }
    ).__mountPrioritySuggestions(column);
  });
  await page.waitForSelector('main [data-testid="analysis-suggestion-low"]');
  await page.evaluate(() => document.fonts.ready);
  assert.deepEqual(errors, [], 'the suggestions threw while drawing');
  return page;
}

async function priorityProblems(page: Page): Promise<PriorityReport> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const labels: string[] = [];
    for (const card of document.querySelectorAll('main [data-testid^="analysis-suggestion-"]')) {
      // The first thing in the card's top row: the label, before or after L-378.
      const label = card.querySelector(':scope > div > span:first-child');
      const name = card.getAttribute('data-testid') ?? '?';
      if (label === null) {
        problems.push(`${name}: no label`);
        continue;
      }
      labels.push(label.textContent ?? '');
      const style = getComputedStyle(label);
      const oneLine =
        parseFloat(style.lineHeight) +
        parseFloat(style.paddingTop) +
        parseFloat(style.paddingBottom);
      const box = label.getBoundingClientRect();
      if (box.height > oneLine + 0.5) {
        problems.push(
          `${name}: label is ${String(box.height)}px tall, one line is ${String(oneLine)}px`,
        );
      }
      const room = card.getBoundingClientRect();
      if (box.left < room.left - 0.5 || box.right > room.right + 0.5) {
        problems.push(`${name}: label is outside its card`);
      }
      // The squeeze is real: the section name beside it did wrap.
      const section = label.nextElementSibling;
      if (section === null || section.getBoundingClientRect().height <= oneLine) {
        problems.push(`${name}: the section name did not wrap, so the row was never squeezed`);
      }
    }
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) {
      problems.push(`page: ${String(root.scrollWidth - root.clientWidth)}px too wide`);
    }
    return { labels, problems };
  });
}

describe('a suggestion priority label stays on one line, inside its card (L-378)', () => {
  it('each priority label keeps one line beside a long section name at 375px', async () => {
    const page = await openPriorities();
    const report = await priorityProblems(page);
    console.log(`priority labels (375px): ${JSON.stringify(report)}`);
    assert.deepEqual(report.labels, ['Do this first', 'Worth doing', 'If you have time']);
    assert.deepEqual(report.problems, []);
    await page.context().close();
  });

  // NEGATIVE — a label allowed to shrink (as the hand-built one did) breaks
  // onto two lines, and is caught.
  it('the check can fail: a label that may shrink wraps, and is reported', async () => {
    const page = await openPriorities();
    await page.evaluate(() => {
      for (const label of document.querySelectorAll<HTMLElement>(
        'main [data-testid^="analysis-suggestion-"] > div > span:first-child',
      )) {
        label.style.flexShrink = '1';
      }
    });
    const report = await priorityProblems(page);
    assert.ok(
      report.problems.some((line) => line.includes('analysis-suggestion-high: label is')),
      `the wrapped label was not flagged: ${JSON.stringify(report.problems)}`,
    );
    await page.context().close();
  });
});

/**
 * "Past checks" in the Analysis header (L-444).
 *
 * The button left the run bar for the page header, as a secondary button. On
 * the smallest window the header must still fit the 85px cap above (the check
 * over every title measures the same header; this one also proves the button
 * is in it). On a phone the header stacks: the button sits under the title, the
 * page does not scroll sideways, and the button is a thumb target, 44px or more.
 */
async function pastChecksProblems(page: Page, headerCap: number | null): Promise<string[]> {
  const problems = await page.evaluate((headerCap) => {
    const title = document.querySelector<HTMLElement>('[data-testid="view-analysis"] h1');
    const header = title?.closest('header');
    if (title === null || title === undefined || header === null || header === undefined) {
      return ['no Analysis title in a header'];
    }
    const button = header.querySelector<HTMLElement>('[data-testid="analysis-history-open"]');
    if (button === null) return ['"Past checks" is not in the page header'];
    const out: string[] = [];
    if (button.hasAttribute('data-primary')) out.push('"Past checks" is marked primary');
    const box = button.getBoundingClientRect();
    const tall = header.getBoundingClientRect().height;
    if (headerCap !== null) {
      if (tall > headerCap + 0.5) {
        out.push(`header is ${String(tall)}px tall, the cap is ${String(headerCap)}px`);
      }
    } else {
      if (box.top < title.getBoundingClientRect().bottom - 0.5) {
        out.push('"Past checks" is not under the title');
      }
      if (box.height < 44) out.push(`"Past checks" is ${String(box.height)}px tall`);
    }
    return out;
  }, headerCap);
  if (headerCap === null) problems.push(...(await sidewaysOverflow(page)));
  return problems;
}

describe('"Past checks" sits in the Analysis header (L-444)', () => {
  it(`at 1000×700 it is in the header, and the header is no taller than ${String(HEADER_CAP_PX)}px`, async () => {
    const page = await open('?seen=1', TITLE_WINDOWS.smallest);
    await goTo(page, 'analysis');
    assert.deepEqual(await pastChecksProblems(page, HEADER_CAP_PX), []);
    await page.context().close();
  });

  it('at 375 wide it sits under the title, 44px or more, with no sideways scroll', async () => {
    const page = await open('?seen=1', { width: 375, height: 800 });
    await goTo(page, 'analysis');
    assert.deepEqual(await pastChecksProblems(page, null), []);
    await page.context().close();
  });

  // NEGATIVE — a button squeezed beside the title, and too short, is caught.
  it('the check can fail: a short button beside the title is reported', async () => {
    const page = await open('?seen=1', { width: 375, height: 800 });
    await goTo(page, 'analysis');
    await page.evaluate(() => {
      const button = document.querySelector<HTMLElement>('[data-testid="analysis-history-open"]');
      const row = button?.closest('[data-slot="actions"]')?.parentElement;
      if (button === null || button === undefined || row === null || row === undefined) {
        throw new Error('no "Past checks" in the header row');
      }
      row.classList.remove('flex-col');
      row.classList.add('flex-row');
      button.classList.remove('min-h-11');
    });
    const problems = await pastChecksProblems(page, null);
    assert.ok(
      problems.some((line) => line.includes('not under the title')),
      `the button beside the title was not reported: ${JSON.stringify(problems)}`,
    );
    assert.ok(
      problems.some((line) => /px tall$/.test(line)),
      `the short button was not reported: ${JSON.stringify(problems)}`,
    );
    await page.context().close();
  });
});

async function analysisWithJob(
  viewport: { width: number; height: number },
  name: 'long' | 'short',
): Promise<Page> {
  const page = await open(`?seen=1&analysisCv=${name}&results=1`, viewport);
  await goTo(page, 'search');
  await page.fill('[data-testid="search-keywords"]', 'Project Coordinator');
  await page.fill('[data-testid="search-location"]', 'London');
  await page.locator('[data-testid="search-submit"]:not([disabled])').click();
  await page.click('[data-testid="result-more-job-0"]');
  await page.click('[data-testid="result-analyse-job-0"]');
  await page.waitForSelector('[data-testid="view-analysis"] [data-testid="job-steps"]');
  await page.waitForSelector('[data-testid="analysis-job-note"]');
  return page;
}

/** "Check this CV" and its reason, if drawn: each wholly inside Analysis's scroll area as it opened. */
async function analysisRunOffScreen(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const area = document
      .querySelector('[data-testid="view-analysis"] [data-content-column]')
      ?.closest('.overflow-y-auto');
    if (area === null || area === undefined) return ['no scroll area'];
    if (area.scrollTop !== 0) {
      return [`the scroll area opened scrolled by ${String(area.scrollTop)}px`];
    }
    const room = area.getBoundingClientRect();
    const bottom = Math.min(room.top + area.clientHeight, window.innerHeight);
    const problems: string[] = [];
    for (const id of ['analysis-run', 'analysis-run-reason']) {
      const element = document.querySelector(`[data-testid="${id}"]`);
      if (element === null) {
        if (id === 'analysis-run') problems.push('analysis-run: not drawn');
        continue;
      }
      const box = element.getBoundingClientRect();
      if (box.height === 0) problems.push(`${id}: drawn with no height`);
      else if (box.top < room.top || box.bottom > bottom + 0.5) {
        problems.push(`${id}: off screen, bottom ${String(box.bottom)} below ${String(bottom)}`);
      } else if (box.left < room.left || box.right > room.right + 0.5) {
        problems.push(`${id}: off screen sideways`);
      }
    }
    return problems;
  });
}

/**
 * Tab from the CV chip through everything in Analysis's scroll area. Each focus
 * ring (the 4px box-shadow of `:focus-visible`) must sit wholly inside the
 * scroll area once focus has landed, and the element must be the top thing at
 * its own middle.
 */
async function analysisFocusWalk(page: Page): Promise<{ walked: string[]; problems: string[] }> {
  await page.focus('[data-testid="analysis-cv"]');
  const walked: string[] = [];
  const problems: string[] = [];
  for (let step = 0; step < 30; step += 1) {
    const seen = await page.evaluate(async () => {
      // WebKit brings a focused box into view in a later frame, not during focus.
      await new Promise((done) => requestAnimationFrame(done));
      await new Promise((done) => requestAnimationFrame(done));
      const element = document.activeElement;
      const area = document
        .querySelector('[data-testid="view-analysis"] [data-content-column]')
        ?.closest('.overflow-y-auto');
      if (!(element instanceof HTMLElement) || !area || !area.contains(element)) return null;
      const name = element.dataset.testid ?? element.tagName.toLowerCase();
      const ring = 4;
      const box = element.getBoundingClientRect();
      const room = area.getBoundingClientRect();
      const inside =
        box.left - ring >= room.left - 0.5 &&
        box.top - ring >= room.top - 0.5 &&
        box.right + ring <= room.left + area.clientWidth + 0.5 &&
        box.bottom + ring <= room.top + area.clientHeight + 0.5;
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      const uncovered = hit !== null && (hit === element || element.contains(hit));
      const problem = !inside
        ? `${name}: its ring is not wholly inside the scroll area (${String(box.top)}–${String(box.bottom)} in ${String(room.top)}–${String(room.top + area.clientHeight)})`
        : !uncovered
          ? `${name}: covered by ${hit?.getAttribute('data-testid') ?? hit?.tagName ?? 'nothing'}`
          : null;
      return { name, problem };
    });
    if (seen === null) break;
    walked.push(seen.name);
    if (seen.problem !== null) problems.push(seen.problem);
    await page.keyboard.press('Tab');
  }
  return { walked, problems };
}

/** The line's chips and buttons, the tracked-job chip and "Check this CV": any under 44px tall. */
async function analysisShortTargets(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [
      'analysis-cv',
      'analysis-cv-more',
      'analysis-provider',
      'analysis-upload',
      'analysis-job-pick',
      'analysis-run',
    ].flatMap((id) => {
      const element = document.querySelector(`[data-testid="${id}"]`);
      if (element === null) return [`${id}: not drawn`];
      const height = element.getBoundingClientRect().height;
      return height < 43.5 ? [`${id}: ${String(height)}px tall`] : [];
    }),
  );
}

/** The long-named CV chip and the opened "…" list: any part outside the scroll area's sides. */
async function analysisChipSpill(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const area = document
      .querySelector('[data-testid="view-analysis"] [data-content-column]')
      ?.closest('.overflow-y-auto');
    if (!area) return ['no scroll area'];
    const room = area.getBoundingClientRect();
    const right = room.left + area.clientWidth;
    const list = document.querySelector('[data-testid="analysis-save-json"]')?.closest('.absolute');
    return [
      ['CV chip', document.querySelector('[data-testid="analysis-cv"]')],
      ['"…" list', list ?? null],
    ].flatMap(([name, element]) => {
      if (!(element instanceof Element)) return [`${String(name)}: not drawn`];
      const box = element.getBoundingClientRect();
      return box.left < room.left - 0.5 || box.right > right + 0.5
        ? [
            `${String(name)}: ${String(box.left)}–${String(box.right)} outside ${String(room.left)}–${String(right)}`,
          ]
        : [];
    });
  });
}

describe('Analysis: one line of choices, and the advert box as the hero (L-446)', () => {
  it('at 1000×700, as opened, "Check this CV" and its reason are on screen', async () => {
    const page = await analysisComposer({ width: 1000, height: 700 });
    const problems = await analysisRunOffScreen(page);
    const bottom = await page.evaluate(
      () => document.querySelector('[data-testid="analysis-run"]')?.getBoundingClientRect().bottom,
    );
    console.log(`Check this CV at 1000x700, as opened: bottom ${String(bottom)}px`);
    assert.deepEqual(problems, []);
    await page.context().close();
  });

  it('at 1000×700, under a job’s step bar and its note, "Check this CV" is on screen', async () => {
    const long = await analysisWithJob({ width: 1000, height: 700 }, 'long');
    console.log(
      `Check this CV at 1000x700, with a job, its note and the 120-character name (not judged): ` +
        `${JSON.stringify(await analysisRunOffScreen(long))}`,
    );
    await long.context().close();

    const page = await analysisWithJob({ width: 1000, height: 700 }, 'short');
    const problems = await analysisRunOffScreen(page);
    const bottom = await page.evaluate(
      () => document.querySelector('[data-testid="analysis-run"]')?.getBoundingClientRect().bottom,
    );
    console.log(`Check this CV at 1000x700, with a job and its note: bottom ${String(bottom)}px`);
    assert.deepEqual(problems, []);
    await page.context().close();
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a 900px advert box pushes "Check this CV" off screen, and it is reported', async () => {
    const page = await analysisComposer({ width: 1000, height: 700 });
    await page.evaluate(() => {
      const box = document.querySelector<HTMLElement>('[data-testid="analysis-job-text"]');
      if (box === null) throw new Error('no advert box');
      box.style.height = '900px';
    });
    const problems = await analysisRunOffScreen(page);
    assert.ok(
      problems.some((line) => line.startsWith('analysis-run: off screen')),
      `the hidden button went unreported: ${JSON.stringify(problems)}`,
    );
    await page.context().close();
  });

  for (const width of [375, 768, 1000] as const) {
    it(`with the 120-character CV name nothing scrolls sideways at ${String(width)}px, and the chip and its "…" list stay inside`, async () => {
      const page = await analysisComposer({ width, height: 800 });
      await page.click('[data-testid="analysis-cv-more"]');
      await page.waitForSelector('[data-testid="analysis-save-json"]');
      assert.deepEqual([...(await sidewaysOverflow(page)), ...(await analysisChipSpill(page))], []);
      await page.context().close();
    });
  }

  for (const [name, viewport] of [
    ['desktop 1000x700', { width: 1000, height: 700 }],
    ['phone 375x812', { width: 375, height: 812 }],
  ] as const) {
    it(`passes the colour-contrast pass with a CV and tracked jobs (${name})`, async () => {
      const page = await analysisComposer(viewport);
      judge(`analysis composer, long CV name, two tracked jobs (${name})`, await contrast(page));
      await page.context().close();
    });

    it(`Tab never hides a focus ring (${name})`, async () => {
      const page = await analysisComposer(viewport);
      // An advert, so "Check this CV" can be pressed and so takes focus.
      await page.fill(
        '[data-testid="analysis-job-text"]',
        'Data Analyst. Build SQL and Python reporting on customer data and present it to leaders.',
      );
      await page.waitForSelector('[data-testid="analysis-run"]:enabled');
      const { walked, problems } = await analysisFocusWalk(page);
      console.log(`Analysis focus walk (${name}): ${walked.join(', ')}`);
      // Changed on purpose (L-463): the "…" follows Upload a CV at the end of the line.
      const expected = [
        'analysis-cv',
        'analysis-provider',
        'analysis-upload',
        'analysis-cv-more',
        'analysis-job-text',
        'analysis-job-pick',
        'analysis-run',
      ];
      assert.deepEqual(
        walked.filter((id) => expected.includes(id)),
        expected,
        `Tab order: ${walked.join(', ')}`,
      );
      assert.deepEqual(problems, []);
      await page.context().close();
    });
  }

  it('at 375px every chip and button on the line and in the bar is at least 44px tall', async () => {
    const page = await analysisComposer({ width: 375, height: 812 });
    assert.deepEqual(await analysisShortTargets(page), []);
    await page.context().close();
  });
});

/**
 * The "…" ends Analysis's line (L-463): Upload a CV, then the "…", on one row
 * at the right end of the line, so the "…" never starts a line of its own.
 */
async function analysisLineEnd(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const upload = document.querySelector('[data-testid="analysis-upload"]');
    const more = document.querySelector('[data-testid="analysis-cv-more"]');
    const row = upload?.closest('[data-slot="sentence"]');
    if (!upload || !more || !row) return ['the line end is not drawn'];
    const a = upload.getBoundingClientRect();
    const b = more.getBoundingClientRect();
    const line = row.getBoundingClientRect();
    const problems: string[] = [];
    if (Math.abs(a.top + a.height / 2 - (b.top + b.height / 2)) > 1) {
      problems.push(`not one row: Upload a CV at ${String(a.top)}, "…" at ${String(b.top)}`);
    }
    if (b.left < a.right) problems.push('"…" is not after Upload a CV');
    if (line.right - b.right > 0.5) {
      problems.push(`"…" does not end the line: ${String(b.right)} against ${String(line.right)}`);
    }
    return problems;
  });
}

describe('Analysis: the "…" ends the line, after Upload a CV (L-463)', () => {
  for (const width of [375, 768, 1280] as const) {
    it(`at ${String(width)}px, with the 120-character CV name, Upload a CV and its "…" share the line end, and the list stays inside`, async () => {
      const page = await analysisComposer({ width, height: 800 });
      assert.deepEqual(await analysisLineEnd(page), []);
      await page.click('[data-testid="analysis-cv-more"]');
      await page.waitForSelector('[data-testid="analysis-save-json"]');
      assert.deepEqual([...(await sidewaysOverflow(page)), ...(await analysisChipSpill(page))], []);
      await page.context().close();
    });
  }

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a "…" pushed under Upload a CV is reported', async () => {
    const page = await analysisComposer({ width: 375, height: 800 });
    await page.evaluate(() => {
      const group = document.querySelector<HTMLElement>(
        '[data-testid="analysis-upload"]',
      )?.parentElement;
      if (!group) throw new Error('no line-end group');
      group.style.flexDirection = 'column';
    });
    const problems = await analysisLineEnd(page);
    assert.ok(
      problems.some((line) => line.startsWith('not one row')),
      `the split went unreported: ${JSON.stringify(problems)}`,
    );
    await page.context().close();
  });
});
