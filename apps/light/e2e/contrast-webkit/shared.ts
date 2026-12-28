/**
 * Helpers used by more than one of the rendered WebKit checks in this folder
 * (L-474). A helper used by one screen's file lives in that file instead.
 */
import assert from 'node:assert/strict';
import { type Page } from 'playwright-core';
import { browser, goTo, open, origin } from './session.ts';

export async function openSample(viewport: { width: number; height: number }): Promise<Page> {
  const page = await open('?seen=1', viewport);
  await goTo(page, 'analysis');
  await page.click('[data-testid="analysis-try-sample"]');
  await page.waitForSelector('[data-testid="analysis-sample"] [data-testid="analysis-ats-score"]');
  await page.evaluate(() => document.fonts.ready);
  return page;
}

/**
 * All five Tracker columns fit the smallest window (L-397).
 *
 * The app's smallest window is 1000px. Less the side menu and the board's
 * padding, the board has 728px; five columns and four 8px gaps fit in it when
 * a column's floor is 136px (712px in all). At a 176px floor they needed
 * 912px and Rejected sat mostly off screen. Below the floor — a 768px window,
 * or the detail pane open beside the board — the board scrolls sideways
 * rather than squeezing a column under 136px.
 */
export const COLUMN_FLOOR = 136;

export interface BoardFit {
  readonly problems: string[];
  readonly board: number;
  readonly scroll: number;
  readonly columns: number[];
}

export async function boardFit(page: Page): Promise<BoardFit> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const board = document.querySelector('[data-testid="tracker-board"]');
    if (board === null) return { problems: ['no board'], board: 0, scroll: 0, columns: [] };
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) {
      problems.push(`page: ${String(root.scrollWidth - root.clientWidth)}px too wide`);
    }
    if (board.scrollWidth > board.clientWidth) {
      problems.push(`board: scrolls ${String(board.scrollWidth - board.clientWidth)}px sideways`);
    }
    const outer = board.getBoundingClientRect();
    const right = Math.min(outer.left + board.clientWidth, root.clientWidth);
    const columns = [
      ...board.querySelectorAll<HTMLElement>(':scope > [data-testid^="tracker-column-"]'),
    ];
    if (columns.length !== 5) problems.push(`${String(columns.length)} columns drawn, not 5`);
    for (const column of columns) {
      const box = column.getBoundingClientRect();
      if (box.left < outer.left - 0.5 || box.right > right + 0.5) {
        problems.push(
          `${column.getAttribute('data-testid') ?? '?'}: ${String(box.left)}–${String(box.right)}px, board shows ${String(outer.left)}–${String(right)}px`,
        );
      }
    }
    return {
      problems,
      board: board.clientWidth,
      scroll: board.scrollWidth,
      columns: columns.map((column) => Math.round(column.getBoundingClientRect().width * 10) / 10),
    };
  });
}

export async function openBoard(query: string, width: number, height: number): Promise<Page> {
  const page = await open(`?seen=1&entries=${query}`, { width, height });
  await goTo(page, 'tracker');
  await page.waitForSelector('button[data-testid^="tracker-card-"][data-status]');
  return page;
}

export interface Edges {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export async function sidewaysOverflow(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const over: string[] = [];
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) {
      over.push(`page: ${String(root.scrollWidth - root.clientWidth)}px too wide`);
    }
    const column = document.querySelector('[data-content-column]');
    const area = column?.parentElement?.closest('.overflow-y-auto');
    if (column === null || column === undefined || area === null || area === undefined) {
      return [...over, 'no content column inside a scroll area'];
    }
    if (area.scrollWidth > area.clientWidth) {
      over.push(`scroll area: ${String(area.scrollWidth - area.clientWidth)}px too wide`);
    }
    return over;
  });
}

export const SMALLEST_WINDOW = { width: 1000, height: 700 };

/** "Where to look", a fold since L-398. */
export const WHERE_FOLD = '[data-testid="search-where-fold"]';

/** Open "Where to look" as a person would: a click on its summary line. */
export async function openWhereToLook(page: Page): Promise<void> {
  await page.click(`${WHERE_FOLD} > summary`);
  await page.waitForSelector(`${WHERE_FOLD}[open]`);
}

/** Search with the owner's typing: a grey button, its reason, and the Reed fix. Still folded. */
export async function openTypedSearchFolded(
  viewport: { width: number; height: number },
  query = '?seen=1',
): Promise<Page> {
  const page = await open(query, viewport);
  await goTo(page, 'search');
  await page.fill('[data-testid="search-keywords"]', 'Project Coordinator');
  await page.fill('[data-testid="search-location"]', 'London');
  if (query === '?seen=1') await page.waitForSelector('[data-testid="search-get-reed-key"]');
  return page;
}

/**
 * The same, with "Where to look" opened (L-398). The tests below are about
 * the TALLEST form; with the box folded they would pass on a short one.
 */
export async function openTypedSearch(
  viewport: { width: number; height: number },
  query = '?seen=1',
): Promise<Page> {
  const page = await openTypedSearchFolded(viewport, query);
  await openWhereToLook(page);
  return page;
}

/**
 * "Found one? Bring it in" on Search (L-324).
 *
 * One quiet line under "Also open" shows Tracker with the paste pane open and
 * the cursor in "Link to the advert". jsdom will focus an element a real
 * browser would not, and it does no layout, so whether the pane covers a
 * phone's window and the cursor is really in the box is only knowable here.
 */
export const PHONE = { width: 375, height: 812 };

/** What is wrong with the pane on arrival. Empty means all is well. */
export async function arrivalProblems(page: Page, covers: boolean): Promise<string[]> {
  return page.evaluate(async (mustCover) => {
    // Let any later focus move (the page title's, the pane's own) happen first.
    await new Promise((done) => requestAnimationFrame(done));
    await new Promise((done) => requestAnimationFrame(done));
    const problems: string[] = [];
    const pane = document.querySelector('[data-testid="detail-pane"]');
    const link = document.querySelector('[data-testid="paste-job-url"]');
    if (pane === null || link === null) return ['no pane or no link box'];
    const focused = document.activeElement;
    if (focused !== link) {
      problems.push(
        `focus is on ${focused?.getAttribute('data-testid') ?? focused?.tagName ?? '?'}`,
      );
    }
    const box = pane.getBoundingClientRect();
    const width = window.innerWidth;
    const height = window.innerHeight;
    if (mustCover) {
      const edges = [box.left, box.top, width - box.right, height - box.bottom];
      if (edges.some((edge) => Math.abs(edge) > 0.5)) {
        problems.push(`pane is ${JSON.stringify(edges)} short of the window's edges`);
      }
      const points = [
        [2, 2],
        [width - 2, 2],
        [width / 2, height / 2],
        [2, height - 2],
        [width - 2, height - 2],
      ] as const;
      for (const [x, y] of points) {
        const top = document.elementFromPoint(x, y);
        if (top === null || !pane.contains(top))
          problems.push(`(${String(x)}, ${String(y)}) is not the pane`);
      }
    }
    const linkBox = link.getBoundingClientRect();
    if (linkBox.top < 0 || linkBox.bottom > height || linkBox.left < 0 || linkBox.right > width) {
      problems.push('the link box is off screen');
    }
    return problems;
  }, covers);
}

/**
 * Every screen opens at the top of its scroll areas (L-353).
 *
 * Tailor scrolls to its current step when it opens, and `scrollWithin`
 * measured from the scroll area's outer edge, not from where its content
 * starts — so it counted the area's own top padding (20px, 16px on a phone) as
 * distance to scroll. Tailor opened 20px down, "Your CV" tight under the step
 * bar. Settings, opened at Job boards or the Reed key, uses the same function:
 * its section now lands with that same gap above it rather than flush.
 *
 * jsdom does no layout and has no padding, so only a real engine can see this.
 */

/** Wait until no scroll area has moved for a while: the step scroll is smooth. */
export async function scrollingSettled(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const areas = [...document.querySelectorAll('*')].filter((element) =>
      ['auto', 'scroll'].includes(getComputedStyle(element).overflowY),
    );
    let last = '';
    let still = 0;
    for (let frame = 0; frame < 600 && still < 20; frame += 1) {
      await new Promise((done) => requestAnimationFrame(done));
      const now = areas.map((area) => String(area.scrollTop)).join(',');
      still = now === last ? still + 1 : 0;
      last = now;
    }
  });
}

/** Where a target sits in its scroll area, against the area's own top padding. */
export async function landing(
  page: Page,
  target: string,
): Promise<{ gap: number; padding: number; scrollTop: number; atEnd: boolean }> {
  return page.evaluate((selector) => {
    const element = document.querySelector(selector);
    const area = element?.parentElement?.closest('.overflow-y-auto');
    if (element === null || area === null || area === undefined) throw new Error(`no ${selector}`);
    return {
      gap: element.getBoundingClientRect().top - area.getBoundingClientRect().top,
      padding: parseFloat(getComputedStyle(area).paddingTop),
      scrollTop: area.scrollTop,
      atEnd: area.scrollTop >= area.scrollHeight - area.clientHeight - 1,
    };
  }, target);
}

/** One call to a scroll area's `scrollTo`, and the layout at that same moment. */
export interface ScrollRequest {
  /** The position asked for. */
  readonly top: number;
  /** Where the target's top was, in the area's scrolled content, when asked. */
  readonly sectionAt: number;
  /** The area's own top padding, when asked. */
  readonly padding: number;
}

/**
 * From now on, write down every `scrollTo` on a scroll area holding `target`,
 * with where the target was at that instant — the same layout `scrollWithin`
 * measured, before anything drawn later can move it.
 */
export async function recordScrollRequests(page: Page, target: string): Promise<void> {
  await page.evaluate((selector) => {
    const record: unknown[] = [];
    (window as unknown as { __scrollRequests: unknown[] }).__scrollRequests = record;
    const original = Element.prototype.scrollTo;
    Element.prototype.scrollTo = function scrollTo(this: Element, ...args: unknown[]) {
      const section = document.querySelector(selector);
      const options = args[0] as ScrollToOptions | undefined;
      if (section !== null && this.contains(section) && typeof options?.top === 'number') {
        record.push({
          top: options.top,
          sectionAt:
            this.scrollTop + section.getBoundingClientRect().top - this.getBoundingClientRect().top,
          padding: parseFloat(getComputedStyle(this).paddingTop),
        });
      }
      return (original as (...a: unknown[]) => void).apply(this, args);
    } as Element['scrollTo'];
  }, target);
}

export async function scrollRequests(page: Page): Promise<ScrollRequest[]> {
  return page.evaluate(
    () => (window as unknown as { __scrollRequests: ScrollRequest[] }).__scrollRequests,
  );
}

/**
 * No scroll area has moved or changed height for 20 frames. Not waiting for
 * `document.fonts.ready` when told a font is being held: it would never come.
 */
export async function layoutSettled(page: Page, { fonts }: { fonts: boolean }): Promise<void> {
  await page.evaluate(async (waitForFonts) => {
    if (waitForFonts) await document.fonts.ready;
    let last = '';
    let still = 0;
    for (let frame = 0; frame < 600 && still < 20; frame += 1) {
      await new Promise((done) => requestAnimationFrame(done));
      const now = [...document.querySelectorAll('*')]
        .filter((element) => ['auto', 'scroll'].includes(getComputedStyle(element).overflowY))
        .map((area) => `${String(area.scrollTop)}:${String(area.scrollHeight)}`)
        .join(',');
      still = now === last ? still + 1 : 0;
      last = now;
    }
  }, fonts);
}

/**
 * Drawn marks sit at a readable size beside their words (L-370).
 *
 * The marks were redrawn to fill more of their 1em box and given a heavier
 * line. `src/ui/StateMark.size.test.tsx` holds the drawing's size from its own
 * numbers, but jsdom does no layout, so whether a row grew for it — a taller
 * ATS row, a taller step button — is only knowable here.
 *
 * The harness's `?marks=1` page draws the three real components that put a
 * mark beside words, in states that show all nine marks. Each row is measured
 * against a NO-MARK TWIN: the same row cloned beside it with its marks taken
 * out, laid out in the same table, list or card. No height is written down
 * here, so a change of font or padding cannot make the check stale; only the
 * mark can make a row differ from its twin.
 *
 * At the narrowest window (375px) and at 150% zoom (a 1280px window is 853
 * CSS px wide at 150%) every mark must also sit inside its cell or button, and
 * the page must not scroll sideways.
 */
export const MARK_WINDOWS = {
  desktop: { viewport: { width: 1280, height: 800 }, scale: 1 },
  'zoom 150%': { viewport: { width: 853, height: 533 }, scale: 1.5 },
  'phone 375px': { viewport: { width: 375, height: 800 }, scale: 1 },
} as const;

export type MarkWindow = (typeof MARK_WINDOWS)[keyof typeof MARK_WINDOWS];

export async function openMarks(markWindow: MarkWindow): Promise<Page> {
  const context = await browser.newContext({
    viewport: markWindow.viewport,
    deviceScaleFactor: markWindow.scale,
    colorScheme: 'light',
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/?marks=1`);
  await page.waitForSelector('[data-testid="marks-sheet"] [data-mark]');
  await page.evaluate(() => document.fonts.ready);
  assert.deepEqual(errors, [], 'the sheet threw while drawing');
  // Unstyled, every row would be the same height with or without anything. The
  // card's border is a token-driven style; WebKit snaps its width to the
  // screen's pixels (1px is 0.67 CSS px at 150%), so only its presence counts.
  const border = await page.evaluate(() => {
    const card = document.querySelector('[data-testid="tailor-ats"]');
    if (card === null) return 'no ATS card';
    const style = getComputedStyle(card);
    return `${style.borderTopStyle} ${String(parseFloat(style.borderTopWidth) > 0)}`;
  });
  assert.equal(border, 'solid true', 'the ATS card has no border: the stylesheet did not load');
  return page;
}

export async function openHintSheet(
  viewport: { width: number; height: number },
  touch = false,
): Promise<Page> {
  const context = await browser.newContext({
    viewport,
    hasTouch: touch,
    colorScheme: 'light',
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/?marks=1`);
  await page.waitForSelector('[data-testid="marks-sheet"] [data-mark]');
  await page.evaluate(() => document.fonts.ready);
  assert.deepEqual(errors, [], 'the sheet threw while drawing');
  return page;
}

/** The ATS table's, and the bar list's (L-396), overflow past their card, in px (0 when they fit). */
export async function atsTableOverflow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const card = document.querySelector('[data-testid="tailor-ats"]');
    const table = card?.querySelector('table');
    const bars = card?.querySelector('[data-testid="tailor-ats-bars"]');
    if (card === null || card === undefined || table === null || table === undefined) {
      throw new Error('no ATS table on the sheet');
    }
    if (bars === null || bars === undefined) throw new Error('no ATS bars on the sheet');
    const inner =
      card.getBoundingClientRect().right - parseFloat(getComputedStyle(card).paddingRight);
    return Math.max(
      0,
      ...[table, bars].flatMap((part) => [
        part.getBoundingClientRect().right - inner,
        part.scrollWidth - part.clientWidth,
      ]),
    );
  });
}

/** Tailor on the harness's draft; with `contact`, the confirmed details are on top. */
export async function tailorWithDraft(
  viewport: { width: number; height: number },
  draft: '1' | 'contact' = '1',
): Promise<Page> {
  const page = await open(`?seen=1&draft=${draft}`, viewport);
  await goTo(page, 'tailor');
  await page.waitForSelector('[data-testid="tailor-cv"] [data-block="heading"]');
  return page;
}

/**
 * Page titles: one line, in Inter, and the header no taller (L-382, L-405).
 *
 * The page title grew from 18px on a 28px line to 24px on a 32px line (L-382),
 * and the header bar's padding shrank by the same 4px. It was set in the serif
 * then; since L-405 it is Inter at semibold, which is wider, so "one line" is
 * measured again here at both windows. The header must not grow: the Search form fits the 1000×700 minimum
 * window by only 2px (the L-342 checks above), and the Smoke pictures need the
 * step bar and the ATS table fully on screen. On main before L-382 every
 * screen's header measured 85px at 1000×700 in this harness; that is the cap.
 *
 * L-431 took the icon tile out and grew the title to 30px, on the SAME 32px
 * line, so the cap still holds with no change to it. The check below proves a
 * taller title line would be caught.
 *
 * One line is measured, not written down: the title's height must be its own
 * line height. jsdom does no layout and loads no fonts, so only a real engine
 * can say either.
 */
export const HEADER_CAP_PX = 85;

export const TITLE_WINDOWS = {
  smallest: { width: 1000, height: 700 },
  phone: { width: 375, height: 800 },
} as const;

/** Search with the harness's twelve fake adverts drawn. */
export async function openResults(viewport: { width: number; height: number }): Promise<Page> {
  const page = await openTypedSearch(viewport, '?seen=1&results=1');
  await page.locator('[data-testid="search-submit"]:not([disabled])').click();
  await page.getByText('Project Coordinator 11').first().waitFor();
  return page;
}

/** Every key row: six providers, your own service, and the two job boards. */
export const KEY_ROWS =
  'details[data-testid^="ai-key-row-"], details[data-testid="custom-service-row"], ' +
  'details[data-testid^="key-row-"]';

/** Settings, with the job-board fold opened so its two rows are drawn too. */
export async function settingsWithRows(
  viewport: { width: number; height: number },
  query = '?seen=1',
): Promise<Page> {
  const page = await open(query, viewport);
  await goTo(page, 'settings');
  await page.waitForSelector('[data-testid="ai-key-row-openai"]');
  await page.click('[data-testid="settings-advanced"] > summary');
  await page.locator('[data-testid="key-row-reed"] > summary:visible').waitFor();
  return page;
}

export const YOUR_CV = '[data-testid="l408-your-cv"]';

/** Profile, with the real "Your CV" section holding two CVs in place of the empty one. */
export async function profileWithCvs(
  viewport: { width: number; height: number },
  checks = 3,
): Promise<Page> {
  const page = await open('?seen=1', viewport);
  await goTo(page, 'profile');
  await page.waitForSelector('[data-testid="profile-cv"]');
  await page.evaluate(async (count) => {
    const empty = document.querySelector<HTMLElement>('[data-testid="profile-cv"]');
    const into = document.createElement('div');
    into.setAttribute('data-testid', 'l408-your-cv');
    empty?.before(into);
    if (empty === null || !into.isConnected) throw new Error('nowhere to draw "Your CV"');
    // The harness profile has no CVs; the section drawn here stands in its place.
    empty.hidden = true;
    await (
      window as unknown as {
        __mountYourCv: (into: Element, props: { checks: number }) => Promise<void>;
      }
    ).__mountYourCv(into, { checks: count });
  }, checks);
  await page.waitForSelector(`${YOUR_CV} [data-testid="profile-cv-list"]`);
  await page.locator(`${YOUR_CV} [data-testid="profile-cv-list"]`).scrollIntoViewIfNeeded();
  return page;
}

/**
 * Analysis: one line of choices, and the advert box as the hero (L-446).
 *
 * "Check [CV] […] using [AI]" and a quiet "Upload a CV" on one line; the
 * advert box under it, with the tracked-job chip, the reason and "Check this
 * CV" in the box's bar. Measured with `?analysisCv=long`: one CV whose name is
 * 120 characters with nowhere to break, and two tracked jobs. "With a job" is
 * the real route: Search's "Analyse this job" on an advert the user already
 * tracks, which opens Analysis under that job's step bar, with the gold "only
 * a preview" note above the box. That one is measured with an everyday CV
 * name (`?analysisCv=short`): the step bar also writes the CV's name out, and a
 * 120-character one adds two lines to it, which no layout of the box can win
 * back at 1000×700. The long name's bottom is logged beside it.
 */
export async function analysisComposer(
  viewport: { width: number; height: number },
  name: 'long' | 'short' = 'long',
): Promise<Page> {
  const page = await open(`?seen=1&analysisCv=${name}`, viewport);
  await goTo(page, 'analysis');
  await page.waitForSelector('[data-testid="analysis-job-pick"]');
  await page.waitForSelector('[data-testid="analysis-run-reason"]');
  return page;
}

// --color-navy, #0f2044

/** A drop-down by its id, and the text box on the same screen it must match. */
export type SelectPair = readonly [select: string, textBox: string];

export interface TrackerSelect {
  readonly id: string;
  readonly appearance: string;
  readonly svgs: number;
  /** The id of what a press at the arrow's centre reaches. */
  readonly hit: string | null;
  readonly height: number;
  readonly textBoxHeight: number;
}

export async function trackerSelects(
  page: Page,
  pairs: readonly SelectPair[],
): Promise<TrackerSelect[]> {
  return page.evaluate((each) => {
    return each.map(([id, boxId]) => {
      const select = document.getElementById(id);
      const box = document.getElementById(boxId);
      if (select === null || box === null) throw new Error(`${id} or ${boxId} is not in the page`);
      // A press is only measurable on screen: elementFromPoint answers null outside the window.
      select.scrollIntoView({ block: 'center' });
      const wrapper = select.parentElement!;
      const mark = wrapper.querySelector('svg')?.getBoundingClientRect();
      const hit =
        mark === undefined
          ? null
          : document.elementFromPoint(mark.left + mark.width / 2, mark.top + mark.height / 2);
      return {
        id,
        appearance: getComputedStyle(select).appearance,
        svgs: wrapper.querySelectorAll('svg').length,
        hit: hit?.closest('[id]')?.id ?? null,
        height: select.getBoundingClientRect().height,
        textBoxHeight: box.getBoundingClientRect().height,
      };
    });
  }, pairs);
}

/** What is wrong with the drop-downs. Empty means one arrow each, a press passes, a text box's height. */
export function trackerSelectProblems(seen: readonly TrackerSelect[]): string[] {
  const problems: string[] = [];
  for (const each of seen) {
    if (each.appearance !== 'none') {
      problems.push(`${each.id} draws the browser's own look (appearance ${each.appearance})`);
    }
    if (each.svgs !== 1) problems.push(`${each.id} draws ${String(each.svgs)} arrows`);
    if (each.hit !== each.id) {
      problems.push(`a press on ${each.id}'s arrow reaches ${String(each.hit)}`);
    }
    if (!Number.isInteger(each.height)) {
      problems.push(`${each.id} is ${String(each.height)}px tall, not a whole pixel`);
    }
    if (each.height !== each.textBoxHeight) {
      problems.push(
        `${each.id} is ${String(each.height)}px tall, its text box ${String(each.textBoxHeight)}px`,
      );
    }
  }
  return problems;
}

/**
 * Settings' folds draw the shared mark (L-462). Settings nests folds: the Reed
 * and Adzuna rows sit inside "Job-board keys". Only a real engine can say that
 * the built CSS turns the mark of an open fold and NOT the marks of the closed
 * rows inside it, that the browser's own mark is gone, and that every key row
 * is still a whole 44px or more (the L-364 half-pixel rule).
 */
export const KEYS_FOLD = '[data-testid="settings-advanced"]';

export interface SettingsFoldMark {
  readonly id: string;
  readonly open: boolean;
  readonly rotate: string;
  readonly svgs: number;
  readonly listStyle: string;
  readonly height: number;
  /** How far a closed fold's mark starts inside its title's padding. A browser mark pushes it right. */
  readonly indent: number;
}

export async function settingsFoldMarks(page: Page): Promise<SettingsFoldMark[]> {
  return page.evaluate(
    (selector) =>
      [...document.querySelectorAll<HTMLDetailsElement>(selector)].map((fold) => {
        const summary = fold.querySelector<HTMLElement>(':scope > summary');
        const mark = summary?.firstElementChild;
        if (summary === null || !(mark instanceof HTMLElement)) {
          throw new Error(`${fold.dataset.testid ?? '?'} has no title mark`);
        }
        const style = getComputedStyle(summary);
        return {
          id: fold.dataset.testid ?? '?',
          open: fold.open,
          rotate: getComputedStyle(mark).rotate,
          svgs: summary.querySelectorAll(':scope > span[aria-hidden="true"] svg').length,
          listStyle: style.listStyleType,
          height: summary.getBoundingClientRect().height,
          indent:
            mark.getBoundingClientRect().left -
            summary.getBoundingClientRect().left -
            parseFloat(style.paddingLeft) -
            parseFloat(style.borderLeftWidth),
        };
      }),
    `${KEYS_FOLD}, ${KEY_ROWS}`,
  );
}

/** What is wrong with Settings' fold marks. Empty means each turns with its own fold only. */
export function settingsFoldMarkProblems(seen: readonly SettingsFoldMark[]): string[] {
  const problems: string[] = [];
  if (seen.length !== 10) problems.push(`${String(seen.length)} folds drawn, not 10`);
  for (const each of seen) {
    const want = each.open ? '90deg' : 'none';
    if (each.rotate !== want) {
      problems.push(
        `${each.id} is ${each.open ? 'open' : 'closed'} but its mark is turned ${each.rotate}`,
      );
    }
    if (each.svgs !== 1) problems.push(`${each.id} draws ${String(each.svgs)} marks`);
    if (each.listStyle !== 'none') problems.push(`${each.id} asks for a "${each.listStyle}" mark`);
    if (!each.open && Math.abs(each.indent) > 0.5) {
      problems.push(`${each.id}: something is drawn before our mark, ${String(each.indent)}px in`);
    }
    if (each.id !== 'settings-advanced' && !each.open) {
      if (each.height < 44) problems.push(`${each.id}: title is ${String(each.height)}px tall`);
      if (Math.abs(each.height - Math.round(each.height)) > 0.01) {
        problems.push(`${each.id}: title is ${String(each.height)}px, not a whole pixel`);
      }
    }
  }
  return problems;
}

export async function toggleRow(page: Page, testId: string, open: boolean): Promise<void> {
  await page.click(`[data-testid="${testId}"] > summary`);
  await page.waitForSelector(`[data-testid="${testId}"]${open ? '[open]' : ':not([open])'}`);
}
