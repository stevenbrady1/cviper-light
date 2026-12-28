/**
 * Rendered WebKit checks for Tailor.
 *
 * One of the files that used to be `contrast-webkit.spec.ts`, split by screen
 * so two changes rarely edit the same test file (L-475). The harness, the
 * honest limits and how this runs are in `session.ts`.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type Page } from 'playwright-core';
import { contrast, goTo, judge, open, useHarness } from './session.ts';
import {
  analysisComposer,
  atsTableOverflow,
  openHintSheet,
  scrollingSettled,
  sidewaysOverflow,
  tailorWithDraft,
} from './shared.ts';

useHarness();

/**
 * No box that scrolls inside Tailor's page (L-322).
 *
 * The CV text was a `max-h-72 overflow-y-auto` box inside Tailor's own scroll
 * area, so the mouse wheel got caught in it. Now a long CV is clipped to the
 * same height with "Show all" under it, and a CV that fits has no button.
 * "Long" is counted in lines (`COLLAPSED_LINES`, 11); these checks prove the
 * count against the real layout: 12 lines really are clipped, so the button is
 * never a no-op, and 11 are not.
 *
 * The rule is general, not about the CV: nothing inside Tailor's reading view
 * scrolls vertically except Tailor's own scroll area. A later slice (the
 * tailored CV shown as a page) must pass it too. The correction text box is
 * not open in any of these checks.
 */
const CV_WINDOWS = {
  'desktop 1000x700': { width: 1000, height: 700 },
  'phone 375x812': { width: 375, height: 812 },
} as const;

/** Tailor, its CV panel open, with the harness's CV of `cv` length. */
async function tailorWithCv(
  cv: 'long' | 'short',
  viewport: { width: number; height: number },
): Promise<Page> {
  const page = await open(`?seen=1&cv=${cv}`, viewport);
  await goTo(page, 'tailor');
  await page.click('[data-testid="tailor-cv-preview-toggle"]');
  await page.waitForSelector('[data-testid="tailor-cv-preview-text"]:visible');
  return page;
}

/** Every element in Tailor, other than its own scroll area, that can scroll vertically. */
async function innerScrollers(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const view = document.querySelector('[data-testid="view-tailor"]');
    if (view === null) return ['no Tailor view'];
    return [...view.querySelectorAll('*')]
      .filter((element) => element.getAttribute('data-testid') !== 'tailor-scroll')
      .filter((element) => ['auto', 'scroll'].includes(getComputedStyle(element).overflowY))
      .filter((element) => element.scrollHeight > element.clientHeight)
      .map(
        (element) =>
          `${element.getAttribute('data-testid') ?? element.tagName.toLowerCase()}: ` +
          `${String(element.scrollHeight)} in ${String(element.clientHeight)}px`,
      );
  });
}

/** The CV text's own heights, and whether "Show all" is there. */
async function cvText(page: Page): Promise<{
  scrollHeight: number;
  clientHeight: number;
  lines: number;
  button: string | null;
}> {
  return page.evaluate(() => {
    const text = document.querySelector('[data-testid="tailor-cv-preview-text"]');
    if (text === null) throw new Error('no CV text');
    return {
      scrollHeight: text.scrollHeight,
      clientHeight: text.clientHeight,
      lines: (text.textContent ?? '').split('\n').length,
      button: document.querySelector('[data-testid="tailor-cv-show-all"]')?.textContent ?? null,
    };
  });
}

/** Wheel down over the middle of the CV text; how far the page and the text moved. */
async function wheelOverCv(page: Page): Promise<{ page: number; text: number; room: number }> {
  const start = await page.evaluate(() => {
    const area = document.querySelector('[data-testid="tailor-scroll"]');
    const text = document.querySelector('[data-testid="tailor-cv-preview-text"]');
    if (area === null || text === null) throw new Error('no scroll area or CV text');
    area.scrollTop = 0;
    // The part of the text inside the scroll area, so the pointer is really over it.
    const shown = area.getBoundingClientRect();
    const box = text.getBoundingClientRect();
    const bottom = Math.min(box.bottom, shown.bottom);
    return {
      x: box.left + box.width / 2,
      y: (box.top + bottom) / 2,
      room: area.scrollHeight - area.clientHeight,
    };
  });
  await page.mouse.move(start.x, start.y);
  await page.mouse.wheel(0, 120);
  await scrollingSettled(page);
  return page.evaluate((room) => {
    const area = document.querySelector('[data-testid="tailor-scroll"]');
    const text = document.querySelector('[data-testid="tailor-cv-preview-text"]');
    return { page: area?.scrollTop ?? -1, text: text?.scrollTop ?? -1, room };
  }, start.room);
}

describe('no box that scrolls inside Tailor (L-322)', () => {
  for (const [name, viewport] of Object.entries(CV_WINDOWS)) {
    it(`a long CV, collapsed, is clipped under "Show all"; the page does not scroll sideways (${name})`, async () => {
      const page = await tailorWithCv('long', viewport);
      const seen = await cvText(page);
      console.log(`long CV collapsed (${name}): ${JSON.stringify(seen)}`);
      assert.equal(seen.lines, 12);
      assert.equal(seen.button, 'Show all');
      // 288px is `max-h-72`; clipped means there really is more to show.
      assert.equal(seen.clientHeight, 288);
      assert.ok(
        seen.scrollHeight > seen.clientHeight,
        `12 lines fit in ${String(seen.clientHeight)}px: "Show all" would do nothing`,
      );
      assert.deepEqual(await sidewaysOverflow(page), []);
      assert.deepEqual(await innerScrollers(page), []);
      await page.context().close();
    });

    it(`a CV of exactly 11 lines is not clipped and has no button (${name})`, async () => {
      const page = await tailorWithCv('short', viewport);
      const seen = await cvText(page);
      console.log(`short CV (${name}): ${JSON.stringify(seen)}`);
      assert.equal(seen.lines, 11);
      assert.equal(seen.button, null);
      assert.ok(
        seen.scrollHeight <= seen.clientHeight,
        `11 lines are clipped: ${String(seen.scrollHeight)} in ${String(seen.clientHeight)}px`,
      );
      assert.deepEqual(await innerScrollers(page), []);
      await page.context().close();
    });

    it(`the wheel over the CV text scrolls the page, collapsed and after "Show all" (${name})`, async () => {
      const page = await tailorWithCv('long', viewport);
      const collapsed = await wheelOverCv(page);
      console.log(`wheel, collapsed (${name}): ${JSON.stringify(collapsed)}`);
      assert.ok(collapsed.room > 0, 'Tailor has no room to scroll, so the wheel proves nothing');
      assert.equal(collapsed.text, 0, 'the wheel scrolled the CV text');
      assert.ok(collapsed.page > 0, 'the wheel did not scroll the page');

      await page.click('[data-testid="tailor-cv-show-all"]');
      const seen = await cvText(page);
      console.log(`long CV expanded (${name}): ${JSON.stringify(seen)}`);
      assert.equal(seen.button, 'Show less');
      assert.ok(
        seen.scrollHeight <= seen.clientHeight,
        `after "Show all" the text is still clipped: ${String(seen.scrollHeight)} in ${String(seen.clientHeight)}px`,
      );
      assert.deepEqual(await innerScrollers(page), []);
      assert.deepEqual(await sidewaysOverflow(page), []);

      const expanded = await wheelOverCv(page);
      console.log(`wheel, expanded (${name}): ${JSON.stringify(expanded)}`);
      assert.equal(expanded.text, 0, 'the wheel scrolled the CV text');
      assert.ok(expanded.page > 0, 'the wheel did not scroll the page');
      await page.context().close();
    });
  }

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a box that scrolls inside Tailor is reported', async () => {
    const page = await tailorWithCv('long', CV_WINDOWS['desktop 1000x700']);
    await page.evaluate(() => {
      const text = document.querySelector<HTMLElement>('[data-testid="tailor-cv-preview-text"]');
      if (text === null) throw new Error('no CV text');
      text.style.overflowY = 'auto';
    });
    const found = await innerScrollers(page);
    assert.ok(
      found.some((line) => line.startsWith('tailor-cv-preview-text: ')),
      `the scrolling CV text went unreported: ${JSON.stringify(found)}`,
    );
    await page.context().close();
  });
});

/**
 * The ATS Score's two numbers as bars (L-396).
 *
 * Keyword coverage and bullet strength each draw a Before bar and an After bar
 * as wide as the number beside them, out of their track. jsdom does no layout,
 * so whether a 43 really is 43% of its track, and whether the bars fit a phone,
 * is only knowable here. The `?marks=1` sheet draws a rise (16 → 43) and a fall
 * (84 → 81).
 */
const BAR_WINDOWS = {
  'desktop 1000x700': { width: 1000, height: 700 },
  'phone 375x812': { width: 375, height: 812 },
} as const;

interface BarReport {
  readonly bars: readonly { id: string; number: number; track: number; bar: number }[];
  readonly problems: readonly string[];
}

/** Each bar against its number and its track; the bar list against its card and the window. */
async function barProblems(page: Page): Promise<BarReport> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const list = document.querySelector('[data-testid="tailor-ats-bars"]');
    const card = document.querySelector('[data-testid="tailor-ats"]');
    if (list === null || card === null) return { bars: [], problems: ['no ATS bars'] };
    const bars = [...list.querySelectorAll('[data-testid$="-track"]')].map((track) => {
      const id = (track.getAttribute('data-testid') ?? '?').replace(/-track$/, '');
      const fill = track.querySelector(`[data-testid="${id}-bar"]`);
      const line = track.closest(`[data-testid="${id}"]`);
      const number = Number(line?.querySelector('.font-mono')?.textContent);
      const room = track.getBoundingClientRect();
      const box = fill?.getBoundingClientRect();
      if (fill === null || box === undefined || !Number.isFinite(number)) {
        problems.push(`${id}: no bar or no number`);
        return { id, number, track: room.width, bar: 0 };
      }
      const expected = (room.width * number) / 100;
      if (Math.abs(box.width - expected) > 1) {
        problems.push(
          `${id}: ${String(box.width)}px for ${String(number)}, not ${String(expected)}px`,
        );
      }
      if (box.left < room.left - 0.5 || box.right > room.right + 0.5) {
        problems.push(`${id}: spills out of its track`);
      }
      return { id, number, track: room.width, bar: box.width };
    });
    if (bars.length !== 4) problems.push(`${String(bars.length)} bars, not 4`);
    const inner =
      card.getBoundingClientRect().right - parseFloat(getComputedStyle(card).paddingRight);
    if (list.getBoundingClientRect().right > inner + 0.5)
      problems.push('bars: wider than the card');
    if (list.scrollWidth > list.clientWidth) problems.push('bars: scroll sideways');
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) {
      problems.push(`page: ${String(root.scrollWidth - root.clientWidth)}px too wide`);
    }
    return { bars, problems };
  });
}

describe('the ATS Score numbers are drawn as bars (L-396)', () => {
  for (const [name, viewport] of Object.entries(BAR_WINDOWS)) {
    it(`each bar's width matches its number to within 1px, ${name}`, async () => {
      const page = await openHintSheet(viewport);
      const report = await barProblems(page);
      console.log(`ATS bars (${name}): ${JSON.stringify(report)}`);
      assert.deepEqual(
        report.bars.map((bar) => bar.number),
        [16, 43, 84, 81],
      );
      assert.deepEqual(report.problems, []);
      await page.context().close();
    });
  }

  it('the bars do not scroll sideways at 375px', async () => {
    const page = await openHintSheet(BAR_WINDOWS['phone 375x812']);
    const report = await barProblems(page);
    assert.deepEqual(
      report.problems.filter((line) => /^(bars|page):/.test(line)),
      [],
    );
    assert.equal(await atsTableOverflow(page), 0, 'the ATS bars or table are wider than the card');
    await page.context().close();
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a bar the wrong width, and a bar list too wide for its card, are reported', async () => {
    const page = await openHintSheet(BAR_WINDOWS['phone 375x812']);
    await page.evaluate(() => {
      const bar = document.querySelector<HTMLElement>(
        '[data-testid="tailor-ats-keyword-after-bar"]',
      );
      const list = document.querySelector<HTMLElement>('[data-testid="tailor-ats-bars"]');
      if (bar === null || list === null) throw new Error('no ATS bars');
      bar.style.width = '60%';
      list.style.maxWidth = 'none';
      list.style.width = '600px';
    });
    const report = await barProblems(page);
    assert.ok(
      report.problems.some((line) => line.startsWith('tailor-ats-keyword-after: ')),
      `the wrong width went unnoticed: ${JSON.stringify(report.problems)}`,
    );
    assert.ok(
      report.problems.includes('bars: wider than the card'),
      `the too-wide bars went unnoticed: ${JSON.stringify(report.problems)}`,
    );
    assert.ok((await atsTableOverflow(page)) > 0, 'the overflow check missed the bars');
    await page.context().close();
  });
});

/**
 * The tailored CV as a page, with one main save button (L-400).
 *
 * The draft is drawn as a white sheet, at most 768px (`max-w-3xl`) and centred
 * in the column, and the save row is a blue "Save as PDF…" with the other
 * formats in the shared "More formats" menu. jsdom cannot say whether the sheet
 * scrolls inside itself (the L-322 rule above), runs past the window, or where
 * the menu opens; this can. The `?draft=` switch opens Tailor on a finished
 * draft, the way a restart brings one back.
 */
const SHEET_WINDOWS = {
  'desktop 1000x700': { width: 1000, height: 700 },
  'phone 375x812': { width: 375, height: 812 },
} as const;

const SHEET_MAX_PX = 768;

const SAVE_ROW = [
  'tailor-save-pdf-cv',
  'tailor-save-more',
  'tailor-review-run',
  'tailor-letter-run',
];

interface SheetReport {
  readonly width: number;
  /** Sheet centre minus column centre, in px. */
  readonly offCentre: number;
  /** How many lines the save row's four buttons take. */
  readonly rowLines: number;
  readonly problems: readonly string[];
}

/** The sheet against its column, anything poking out of it, and the save row's lines. */
async function sheetReport(page: Page): Promise<SheetReport> {
  return page.evaluate((row) => {
    const problems: string[] = [];
    const sheet = document.querySelector('[data-testid="tailor-cv"]');
    const column = document.querySelector('[data-content-column]');
    if (sheet === null || column === null) {
      return { width: 0, offCentre: 0, rowLines: 0, problems: ['no sheet or no column'] };
    }
    const box = sheet.getBoundingClientRect();
    const room = column.getBoundingClientRect();
    if (box.left < room.left - 0.5 || box.right > room.right + 0.5) {
      problems.push(`sheet ${String(box.left)}–${String(box.right)} is outside its column`);
    }
    if (sheet.scrollWidth > sheet.clientWidth) problems.push('sheet: scrolls sideways');
    for (const part of sheet.querySelectorAll('[data-block]')) {
      if (part.getBoundingClientRect().right > box.right + 0.5) {
        problems.push(`"${(part.textContent ?? '').slice(0, 20)}" runs past the sheet`);
      }
    }
    // A button starts a new line when it sits wholly below the one before it.
    // (A bordered button is 2px taller than the blue one, so tops alone differ.)
    let rowLines = 0;
    let lineBottom = -Infinity;
    for (const id of row) {
      const button = document.querySelector(`[data-testid="${id}"]`);
      if (button === null) {
        problems.push(`no ${id}`);
        continue;
      }
      const { top, bottom } = button.getBoundingClientRect();
      if (top >= lineBottom) {
        rowLines += 1;
        lineBottom = bottom;
      } else {
        lineBottom = Math.max(lineBottom, bottom);
      }
    }
    return {
      width: box.width,
      offCentre: (box.left + box.right) / 2 - (room.left + room.right) / 2,
      rowLines,
      problems,
    };
  }, SAVE_ROW);
}

/** Scroll Tailor's own area so `selector` is wholly in view, top first when it is taller. */
async function scrollTailorTo(page: Page, selector: string): Promise<void> {
  await page.evaluate((target) => {
    const area = document.querySelector('[data-testid="tailor-scroll"]');
    const element = document.querySelector(target);
    if (area === null || element === null) throw new Error(`no scroll area or ${target}`);
    const seen = area.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    if (box.bottom > seen.bottom && box.height < seen.height) {
      area.scrollTop += box.bottom - seen.bottom + 8;
    } else if (box.top < seen.top || box.height >= seen.height) {
      area.scrollTop += box.top - seen.top - 8;
    }
  }, selector);
  await scrollingSettled(page);
}

/** The open "More formats" list against the window and the scroll area; covered or cut-off items. */
async function formatsMenuProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const trigger = document.querySelector('[data-testid="tailor-save-more"]');
    const list = trigger?.nextElementSibling;
    const area = document.querySelector('[data-testid="tailor-scroll"]');
    if (
      trigger?.getAttribute('aria-expanded') !== 'true' ||
      list === null ||
      list === undefined ||
      area === null
    ) {
      return ['the menu is not open'];
    }
    const box = list.getBoundingClientRect();
    const seen = area.getBoundingClientRect();
    if (box.left < 0 || box.right > window.innerWidth) {
      problems.push(`list ${String(box.left)}–${String(box.right)} runs past the window`);
    }
    if (box.top < seen.top || box.bottom > seen.bottom) {
      problems.push(`list ${String(box.top)}–${String(box.bottom)} is outside the scroll area`);
    }
    const items = [...list.querySelectorAll('button')];
    if (items.length !== 2) problems.push(`${String(items.length)} items, not 2`);
    for (const item of items) {
      const part = item.getBoundingClientRect();
      const onTop = document.elementFromPoint(
        part.left + part.width / 2,
        part.top + part.height / 2,
      );
      if (onTop === null || !item.contains(onTop)) {
        problems.push(`"${item.textContent ?? ''}" is covered or cut off`);
      }
    }
    return problems;
  });
}

describe('the tailored CV is a page, with one main save button (L-400)', () => {
  for (const [name, viewport] of Object.entries(SHEET_WINDOWS)) {
    it(`nothing inside the sheet scrolls on its own, and nothing scrolls sideways (${name})`, async () => {
      const page = await tailorWithDraft(viewport, 'contact');
      const report = await sheetReport(page);
      console.log(`sheet (${name}): ${JSON.stringify(report)}`);
      assert.deepEqual(report.problems, []);
      assert.deepEqual(await innerScrollers(page), []);
      assert.deepEqual(await sidewaysOverflow(page), []);
      assert.ok(report.width <= SHEET_MAX_PX + 0.5, `the sheet is ${String(report.width)}px wide`);
      // One blue button on screen, and it is Save as PDF.
      const primary = await page.evaluate(() =>
        [...document.querySelectorAll('[data-primary="true"]')].map((button) =>
          button.getAttribute('data-testid'),
        ),
      );
      assert.deepEqual(primary, ['tailor-save-pdf-cv']);
      await page.context().close();
    });

    it(`a real click opens More formats, it stays open, and it is wholly inside the window (${name})`, async () => {
      const page = await tailorWithDraft(viewport);
      await scrollTailorTo(page, '[data-testid="tailor-save-more"]');
      await page.click('[data-testid="tailor-save-more"]');
      await page.waitForSelector('[data-testid="tailor-save-more"][aria-expanded="true"]');
      await scrollTailorTo(page, '[data-testid="tailor-save-more"] + div');
      const problems = await formatsMenuProblems(page);
      console.log(`More formats open (${name}): ${JSON.stringify(problems)}`);
      assert.deepEqual(problems, []);
      assert.deepEqual(await sidewaysOverflow(page), []);
      assert.equal(
        await page.locator('[data-testid="tailor-save-docx-cv"]').textContent(),
        'Save as Word…',
      );
      assert.equal(
        await page.getAttribute('[data-testid="tailor-save-more"]', 'aria-expanded'),
        'true',
        'the menu closed by itself',
      );
      await page.context().close();
    });
  }

  it('the sheet is never wider than about 768px and is centred at 1264', async () => {
    const page = await tailorWithDraft({ width: 1264, height: 720 });
    const report = await sheetReport(page);
    console.log(`sheet (1264x720): ${JSON.stringify(report)}`);
    assert.deepEqual(report.problems, []);
    assert.ok(report.width <= SHEET_MAX_PX + 0.5, `the sheet is ${String(report.width)}px wide`);
    assert.ok(report.width >= SHEET_MAX_PX - 0.5, 'the column is too narrow to show the cap');
    assert.ok(
      Math.abs(report.offCentre) <= 1,
      `the sheet is ${String(report.offCentre)}px off centre`,
    );
    await page.context().close();
  });

  for (const [name, viewport] of Object.entries(SHEET_WINDOWS)) {
    it(`colour contrast on the sheet, top and bottom (${name})`, async () => {
      const page = await tailorWithDraft(viewport, 'contact');
      // axe measures only text on screen, so the sheet is brought into view.
      await scrollTailorTo(page, '[data-testid="tailor-cv"]');
      judge(`tailored CV, top (${name})`, await contrast(page));
      await page.evaluate(() => {
        const area = document.querySelector('[data-testid="tailor-scroll"]');
        const sheet = document.querySelector('[data-testid="tailor-cv"]');
        if (area === null || sheet === null) throw new Error('no scroll area or sheet');
        const bottom = sheet.getBoundingClientRect().bottom;
        area.scrollTop += bottom - area.getBoundingClientRect().bottom + 8;
      });
      await scrollingSettled(page);
      judge(`tailored CV, bottom (${name})`, await contrast(page));
      await page.context().close();
    });
  }

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a sheet that scrolls inside itself, and one too wide, are reported', async () => {
    const page = await tailorWithDraft(SHEET_WINDOWS['phone 375x812']);
    await page.evaluate(() => {
      const sheet = document.querySelector<HTMLElement>('[data-testid="tailor-cv"]');
      if (sheet === null) throw new Error('no sheet');
      sheet.style.maxHeight = '120px';
      sheet.style.overflowY = 'auto';
      sheet.style.maxWidth = 'none';
      sheet.style.width = '900px';
    });
    const inner = await innerScrollers(page);
    assert.ok(
      inner.some((line) => line.startsWith('tailor-cv: ')),
      `the scrolling sheet went unreported: ${JSON.stringify(inner)}`,
    );
    const report = await sheetReport(page);
    assert.ok(
      report.problems.some((line) => line.includes('outside its column')),
      `the too-wide sheet went unreported: ${JSON.stringify(report.problems)}`,
    );
    assert.ok((await sidewaysOverflow(page)).length > 0, 'the sideways check missed the sheet');
    await page.context().close();
  });
});

/**
 * Tailor: one line of choices, and the advert box as the hero (L-445).
 *
 * "Rewrite [CV] using [AI]", Show CV and Upload a CV on one line; the advert
 * box under it, with "Tailor CV" and its reason in the box's bar. Measured on
 * the real screen opened from tracker card c's "Tailor", so a job is chosen
 * and its step bar shows, with the harness's one CV and its text folded.
 * Without `ollama`, there is no AI: the reason is the long "needs AI" one and
 * the no-AI help sits under the box. With `ollama=ready`, the AI chip and the
 * button can take focus.
 */
async function tailorComposer(
  viewport: { width: number; height: number },
  ollama: '' | 'ready' = '',
): Promise<Page> {
  const ai = ollama === '' ? '' : `&ollama=${ollama}`;
  const page = await open(`?seen=1&entries=1&cv=short${ai}`, viewport);
  await goTo(page, 'tracker');
  await page.waitForSelector('[data-testid="tracker-card-c"]');
  await page.click('[data-testid="tracker-card-c"]');
  await page.click('[data-testid="detail-tailor"]');
  await page.waitForSelector('[data-testid="job-steps"] [data-testid="job-step-tailor"]');
  await page.waitForSelector('[data-testid="tailor-cv-preview-toggle"][aria-expanded="false"]');
  await page.waitForSelector(
    ollama === '' ? '[data-testid="tailor-no-ai"]' : '[data-testid="tailor-run"]:enabled',
  );
  return page;
}

/** "Tailor CV" and its reason, if drawn: each wholly inside the scroll area as it opened. */
async function runButtonOffScreen(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const area = document.querySelector('[data-testid="tailor-scroll"]');
    if (area === null) return ['no scroll area'];
    if (area.scrollTop !== 0)
      return [`the scroll area opened scrolled by ${String(area.scrollTop)}px`];
    const room = area.getBoundingClientRect();
    const bottom = Math.min(room.top + area.clientHeight, window.innerHeight);
    const problems: string[] = [];
    for (const id of ['tailor-run', 'tailor-run-reason']) {
      const element = document.querySelector(`[data-testid="${id}"]`);
      if (element === null) {
        if (id === 'tailor-run') problems.push('tailor-run: not drawn');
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
 * Tab from the CV chip through everything in Tailor's scroll area. Each focus
 * ring (the 4px box-shadow of `:focus-visible`) must sit wholly inside the
 * scroll area once focus has landed, and the element must be the top thing at
 * its own middle. The browser scrolls a focused control only to its own edge,
 * so Tailor's scroll area keeps `scroll-py-2` (8px) for the ring: without it
 * the tracked-job chip's ring was cut at 375px.
 */
async function focusWalk(page: Page): Promise<{ walked: string[]; problems: string[] }> {
  await page.focus('[data-testid="tailor-cv-pick"]');
  const walked: string[] = [];
  const problems: string[] = [];
  for (let step = 0; step < 30; step += 1) {
    const seen = await page.evaluate(async () => {
      // WebKit brings a focused box into view in a later frame, not during focus.
      await new Promise((done) => requestAnimationFrame(done));
      await new Promise((done) => requestAnimationFrame(done));
      const element = document.activeElement;
      const area = document.querySelector('[data-testid="tailor-scroll"]');
      if (!(element instanceof HTMLElement) || area === null || !area.contains(element)) {
        return null;
      }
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

/** The line's chips and buttons, the tracked-job chip and "Tailor CV": any under 44px tall. */
async function shortTargets(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [
      'tailor-cv-pick',
      'tailor-provider',
      'tailor-cv-preview-toggle',
      'tailor-upload',
      'tailor-job-pick',
      'tailor-run',
    ].flatMap((id) => {
      const element = document.querySelector(`[data-testid="${id}"]`);
      if (element === null) return [`${id}: not drawn`];
      const height = element.getBoundingClientRect().height;
      return height < 43.5 ? [`${id}: ${String(height)}px tall`] : [];
    }),
  );
}

describe('Tailor: one line of choices, and the advert box as the hero (L-445)', () => {
  for (const ollama of ['', 'ready'] as const) {
    it(`at 1000×700, a job chosen and the CV folded, "Tailor CV" and its reason are on screen (${ollama === '' ? 'no AI' : 'AI ready'})`, async () => {
      const page = await tailorComposer({ width: 1000, height: 700 }, ollama);
      const problems = await runButtonOffScreen(page);
      const bottom = await page.evaluate(
        () => document.querySelector('[data-testid="tailor-run"]')?.getBoundingClientRect().bottom,
      );
      console.log(`Tailor CV at 1000x700 (${ollama || 'no AI'}): bottom ${String(bottom)}px`);
      assert.deepEqual(problems, []);
      await page.context().close();
    });
  }

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a 900px advert box pushes "Tailor CV" off screen, and it is reported', async () => {
    const page = await tailorComposer({ width: 1000, height: 700 });
    await page.evaluate(() => {
      const box = document.querySelector<HTMLElement>('[data-testid="tailor-job-text"]');
      if (box === null) throw new Error('no advert box');
      box.style.height = '900px';
    });
    const problems = await runButtonOffScreen(page);
    assert.ok(
      problems.some((line) => line.startsWith('tailor-run: off screen')),
      `the hidden button went unreported: ${JSON.stringify(problems)}`,
    );
    await page.context().close();
  });

  for (const width of [375, 768, 1000] as const) {
    it(`nothing scrolls sideways at ${String(width)}px`, async () => {
      const page = await tailorComposer({ width, height: 800 });
      assert.deepEqual(await sidewaysOverflow(page), []);
      await page.context().close();
    });
  }

  for (const [name, viewport] of [
    ['desktop 1000x700', { width: 1000, height: 700 }],
    ['phone 375x812', { width: 375, height: 812 }],
  ] as const) {
    it(`passes the colour-contrast pass (${name})`, async () => {
      const page = await tailorComposer(viewport);
      judge(`tailor composer, job chosen, CV folded (${name})`, await contrast(page));
      await page.context().close();
    });

    it(`Tab never hides a focus ring (${name})`, async () => {
      const page = await tailorComposer(viewport, 'ready');
      const { walked, problems } = await focusWalk(page);
      console.log(`Tailor focus walk (${name}): ${walked.join(', ')}`);
      for (const expected of [
        'tailor-cv-pick',
        'tailor-provider',
        'tailor-cv-preview-toggle',
        'tailor-upload',
        'tailor-job-text',
        'tailor-job-pick',
        'tailor-run',
      ]) {
        assert.ok(walked.includes(expected), `Tab never reached ${expected}: ${walked.join(', ')}`);
      }
      assert.deepEqual(problems, []);
      await page.context().close();
    });
  }

  it('at 375px every chip and button on the line and in the bar is at least 44px tall', async () => {
    const page = await tailorComposer({ width: 375, height: 812 }, 'ready');
    assert.deepEqual(await shortTargets(page), []);
    await page.context().close();
  });

  it('the check can fail: a squashed chip is reported', async () => {
    const page = await tailorComposer({ width: 375, height: 812 }, 'ready');
    await page.evaluate(() => {
      const chip = document.querySelector<HTMLElement>('[data-testid="tailor-cv-pick"]');
      if (chip === null) throw new Error('no CV chip');
      chip.style.minHeight = '0';
      chip.style.height = '20px';
    });
    const short = await shortTargets(page);
    assert.ok(
      short.some((line) => line.startsWith('tailor-cv-pick: ')),
      `the squashed chip went unreported: ${JSON.stringify(short)}`,
    );
    await page.context().close();
  });
});

/**
 * No empty notices row above the advert box (L-447).
 *
 * Tailor's folded CV text stays mounted (Show CV's `aria-controls` names it),
 * so the composer's notices slot is there with nothing showing in it. As one
 * of the composer's rows it took a second 12px gap between the line of choices
 * and the box. The composer hides a slot whose every child is `hidden`, so the
 * line and the box are one gap apart, as on Analysis, whose slot is not drawn.
 */
async function lineToBoxGap(
  page: Page,
  scope: string,
): Promise<{ between: number; gap: number; problems: string[] }> {
  return page.evaluate((scope) => {
    const sentence = document.querySelector(`${scope} [data-slot="sentence"]`);
    const box = document.querySelector(`${scope} [data-slot="box"]`);
    const column = sentence?.parentElement;
    if (!sentence || !box || !column) return { between: NaN, gap: NaN, problems: ['no composer'] };
    const gap = Number.parseFloat(getComputedStyle(column).rowGap);
    const between = box.getBoundingClientRect().top - sentence.getBoundingClientRect().bottom;
    return {
      between,
      gap,
      problems:
        Math.abs(between - gap) > 0.5
          ? [`${String(between)}px between the line and the box, not one ${String(gap)}px gap`]
          : [],
    };
  }, scope);
}

describe('Tailor: no empty gap above the advert box (L-447)', () => {
  it('with the CV folded, the line and the box are one composer gap apart, as on Analysis', async () => {
    const tailor = await tailorComposer({ width: 1000, height: 700 });
    // The case that matters: the slot is in the page, holding the mounted, folded CV text.
    assert.equal(
      await tailor.evaluate(
        () =>
          document
            .querySelector('[data-testid="tailor-scroll"] [data-slot="notices"]')
            ?.contains(document.querySelector('[data-testid="tailor-cv-preview"][hidden]')) ===
          true,
      ),
      true,
      'the folded CV text is not mounted in the notices slot',
    );
    const t = await lineToBoxGap(tailor, '[data-testid="tailor-scroll"]');
    await tailor.context().close();

    const analysis = await analysisComposer({ width: 1000, height: 700 });
    const a = await lineToBoxGap(analysis, '[data-testid="view-analysis"]');
    await analysis.context().close();

    console.log(
      `line to box: Tailor ${String(t.between)}px, Analysis ${String(a.between)}px, gap ${String(t.gap)}px`,
    );
    assert.equal(t.gap, 12);
    assert.deepEqual([...t.problems, ...a.problems], []);
    assert.equal(t.between, a.between);
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: the empty slot drawn again adds a second gap, and it is reported', async () => {
    const page = await tailorComposer({ width: 1000, height: 700 });
    await page.evaluate(() => {
      const slot = document.querySelector<HTMLElement>(
        '[data-testid="tailor-scroll"] [data-slot="notices"]',
      );
      if (slot === null) throw new Error('no notices slot');
      slot.style.display = 'block';
    });
    const { problems } = await lineToBoxGap(page, '[data-testid="tailor-scroll"]');
    assert.ok(
      problems.some((line) => line.includes('not one 12px gap')),
      `the second gap went unreported: ${JSON.stringify(problems)}`,
    );
    await page.context().close();
  });
});
