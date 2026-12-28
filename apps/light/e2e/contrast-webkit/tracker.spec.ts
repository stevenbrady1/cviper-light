/**
 * Rendered WebKit checks for the Tracker.
 *
 * One of the files that used to be `contrast-webkit.spec.ts`, split by screen
 * so two changes rarely edit the same test file (L-475). The harness, the
 * honest limits and how this runs are in `session.ts`.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type axeCore from 'axe-core';
import { type Page } from 'playwright-core';
import {
  AXE_SOURCE,
  contrast,
  type ContrastReport,
  goTo,
  judge,
  open,
  useHarness,
  VIEWPORTS,
} from './session.ts';
import {
  arrivalProblems,
  boardFit,
  COLUMN_FLOOR,
  type Edges,
  MARK_WINDOWS,
  openBoard,
  openMarks,
  PHONE,
  type SelectPair,
  SMALLEST_WINDOW,
  trackerSelectProblems,
  trackerSelects,
} from './shared.ts';

useHarness();

/**
 * Tracker column headings whose content is wider than the heading (L-311).
 *
 * With an application open the board's columns used to shrink to their
 * minimum (the pane sat beside the board until L-401; it now floats over it),
 * and the Interviewing heading — its name, "Edit stages" and the count — was
 * wider than that: the count ran into the next column's name ("1OFFER"). jsdom
 * does no layout, so only a real engine can see this.
 */
async function overflowingColumnHeadings(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-testid^="tracker-count-"]')].flatMap((count) => {
      const header = count.closest('header');
      if (header === null) return [`${count.getAttribute('data-testid') ?? '?'}: no header`];
      const over = header.scrollWidth - header.clientWidth;
      return over > 0
        ? [`${count.getAttribute('data-testid') ?? '?'}: ${String(over)}px too wide`]
        : [];
    }),
  );
}

describe('the Tracker board lays out (L-311)', () => {
  for (const width of [1000, 1024, 1280, 1440]) {
    it(`every column heading fits its column at ${String(width)}px, with an application open`, async () => {
      const page = await open('?seen=1&entries=1', { width, height: 800 });
      await goTo(page, 'tracker');
      await page.waitForSelector('[data-testid="tracker-card-c"]');
      await page.click('[data-testid="tracker-card-c"]');
      await page.waitForSelector('[data-testid="detail-pane"]');
      const counts = await page.locator('[data-testid^="tracker-count-"]').count();
      assert.ok(counts >= 5, `only ${String(counts)} column headings drawn`);
      assert.deepEqual(await overflowingColumnHeadings(page), []);
      await page.context().close();
    });
  }

  it('the check can fail: a heading pushed wider than its column is reported', async () => {
    const page = await open('?seen=1&entries=1', VIEWPORTS.desktop);
    await goTo(page, 'tracker');
    await page.waitForSelector('[data-testid="tracker-count-offer"]');
    await page.evaluate(() => {
      const count = document.querySelector('[data-testid="tracker-count-offer"]');
      if (count !== null) count.textContent = '0'.repeat(400);
    });
    const report = await overflowingColumnHeadings(page);
    assert.ok(
      report.some((line) => line.startsWith('tracker-count-offer')),
      `the widened heading was not flagged: ${JSON.stringify(report)}`,
    );
    await page.context().close();
  });
});

/**
 * The funnel strip above the board wraps on a phone and never runs past the
 * window (L-383). "Applied so far" and "Interview or offer" (L-388; it was
 * "Interviewed so far", the same length) are longer labels, so at 375px the strip
 * may take one more row, never a sideways scroll.
 */
async function funnelOverflow(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const strip = document.querySelector('[data-testid="tracker-funnel"]');
    if (strip === null) return ['no funnel strip'];
    const over: string[] = [];
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) {
      over.push(`page: ${String(root.scrollWidth - root.clientWidth)}px too wide`);
    }
    if (strip.scrollWidth > strip.clientWidth) {
      over.push(`strip: ${String(strip.scrollWidth - strip.clientWidth)}px too wide`);
    }
    for (const part of strip.querySelectorAll('dt, dd, p')) {
      const right = part.getBoundingClientRect().right;
      if (right > root.clientWidth + 0.5) {
        over.push(`"${part.textContent ?? ''}" ends at ${String(right)}px`);
      }
    }
    return over;
  });
}

describe('the Tracker funnel strip fits a phone (L-383)', () => {
  it('at 375px the strip wraps and nothing runs past the window', async () => {
    const page = await open('?seen=1&entries=1', { width: 375, height: 700 });
    await goTo(page, 'tracker');
    await page.waitForSelector('[data-testid="tracker-funnel"]');
    const height = await page.evaluate(
      () =>
        document.querySelector('[data-testid="tracker-funnel"]')?.getBoundingClientRect().height,
    );
    console.log(`funnel strip at 375px: ${String(height)}px tall`);
    assert.deepEqual(await funnelOverflow(page), []);
    await page.context().close();
  });

  it('the check can fail: a label too wide for the window is reported', async () => {
    const page = await open('?seen=1&entries=1', { width: 375, height: 700 });
    await goTo(page, 'tracker');
    await page.waitForSelector('[data-testid="tracker-funnel"]');
    await page.evaluate(() => {
      const label = document.querySelector('[data-testid="tracker-funnel"] dt');
      if (label !== null) label.textContent = 'W'.repeat(200);
    });
    const report = await funnelOverflow(page);
    assert.ok(report.length > 0, 'the widened label was not flagged');
    await page.context().close();
  });

  // L-387: the strip's one hint "i", on "Applied so far", is at least 24×24 and
  // takes no extra row: the strip is no taller than with the "i" taken out.
  for (const width of [375, 1264]) {
    it(`its one hint "i" is at least 24×24 and adds no row, at ${String(width)}px`, async () => {
      const page = await openTrackerAt(width);
      const report = await funnelHintReport(page);
      console.log(`funnel hint at ${String(width)}px: ${JSON.stringify(report)}`);
      assert.equal(report.count, 1, `${String(report.count)} "i" on the strip, not 1`);
      assert.ok(report.width >= 24 && report.height >= 24, `"i" is ${JSON.stringify(report)}`);
      assert.equal(report.withIt, report.without, 'the "i" gave the strip another row');
      assert.deepEqual(await funnelOverflow(page), []);
      await page.context().close();
    });
  }

  it('the check can fail: an "i" too wide for its row is reported as another row', async () => {
    const page = await openTrackerAt(375);
    await page.evaluate(() => {
      const button = document.querySelector<HTMLElement>(
        '[data-testid="tracker-funnel"] [data-testid="hint-info"]',
      );
      if (button !== null) button.style.minWidth = '260px';
    });
    const report = await funnelHintReport(page);
    assert.ok(
      report.withIt > report.without,
      `the extra row was not seen: ${JSON.stringify(report)}`,
    );
    await page.context().close();
  });
});

async function openTrackerAt(width: number): Promise<Page> {
  const page = await open('?seen=1&entries=1', { width, height: 700 });
  await goTo(page, 'tracker');
  await page.waitForSelector('[data-testid="tracker-funnel"]');
  return page;
}

/** The strip's "i" count and size, and the strip's height with and without the first "i". */
async function funnelHintReport(page: Page): Promise<{
  count: number;
  width: number;
  height: number;
  withIt: number;
  without: number;
}> {
  return page.evaluate(() => {
    const strip = document.querySelector('[data-testid="tracker-funnel"]');
    if (strip === null) throw new Error('no funnel strip');
    const buttons = [...strip.querySelectorAll<HTMLElement>('[data-testid="hint-info"]')];
    const button = buttons[0];
    if (button === undefined) return { count: 0, width: 0, height: 0, withIt: 0, without: 0 };
    const box = button.getBoundingClientRect();
    const withIt = strip.getBoundingClientRect().height;
    button.style.display = 'none';
    const without = strip.getBoundingClientRect().height;
    button.style.display = '';
    return { count: buttons.length, width: box.width, height: box.height, withIt, without };
  });
}

/**
 * Richer cards (L-393): the title may take three lines and company · location
 * two, an undated next action shows as one muted line, and an overdue one adds
 * a red dot in the card's corner (L-409). `?entries=long` stretches every part
 * of a card: a 200-letter word for a title, a long company, long action words.
 * jsdom does no layout, so only a real engine can say the card still fits its
 * column.
 */
async function openLongBoard(width: number, height: number): Promise<Page> {
  const page = await open('?seen=1&entries=long', { width, height });
  await goTo(page, 'tracker');
  await page.waitForSelector('[data-testid="tracker-card-late"]');
  return page;
}

interface CardFit {
  readonly problems: string[];
  readonly cards: { id: string; width: number; height: number; column: number }[];
}

async function cardFit(page: Page): Promise<CardFit> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const cards: { id: string; width: number; height: number; column: number }[] = [];
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) {
      problems.push(`page: ${String(root.scrollWidth - root.clientWidth)}px too wide`);
    }
    const found = document.querySelectorAll<HTMLElement>(
      'button[data-testid^="tracker-card-"][data-status]',
    );
    if (found.length === 0) problems.push('no tracker cards drawn');
    for (const card of found) {
      const id = (card.getAttribute('data-testid') ?? '').replace('tracker-card-', '');
      const box = card.getBoundingClientRect();
      const column = card.closest('[data-testid^="tracker-column-"]')?.getBoundingClientRect();
      cards.push({
        id,
        width: Math.round(box.width),
        height: Math.round(box.height),
        column: Math.round(column?.width ?? 0),
      });
      if (column === undefined) problems.push(`${id}: not in a column`);
      else if (box.width > column.width + 0.5) {
        problems.push(`${id}: card ${String(box.width)}px in a ${String(column.width)}px column`);
      }
      if (card.scrollWidth > card.clientWidth) {
        problems.push(`${id}: ${String(card.scrollWidth - card.clientWidth)}px spills sideways`);
      }
      // The lines that wrap must break a long word, never run past the card.
      for (const line of card.querySelectorAll<HTMLElement>('.break-words')) {
        if (line.scrollWidth > line.clientWidth) {
          problems.push(
            `${id}: "${(line.textContent ?? '').slice(0, 20)}…" runs ${String(line.scrollWidth - line.clientWidth)}px past its line`,
          );
        }
      }
      const when = card.querySelector(`[data-testid="tracker-card-due-when-${id}"]`);
      if (when !== null) {
        const due = when.getBoundingClientRect();
        if (
          due.width === 0 ||
          due.left < box.left ||
          due.right > box.right ||
          due.top < box.top ||
          due.bottom > box.bottom
        ) {
          problems.push(`${id}: "${when.textContent ?? ''}" is not wholly inside the card`);
        }
      }
    }
    return { problems, cards };
  });
}

async function overdueDot(
  page: Page,
): Promise<{ count: number; width: number; height: number; inside: boolean }> {
  return page.evaluate(() => {
    const card = document.querySelector('[data-testid="tracker-card-late"]');
    const dots = card?.querySelectorAll('[data-testid="tracker-card-overdue-late"]') ?? [];
    const dot = dots[0];
    if (card === null || dot === undefined) return { count: 0, width: 0, height: 0, inside: false };
    const box = dot.getBoundingClientRect();
    const outer = card.getBoundingClientRect();
    return {
      count: dots.length,
      width: box.width,
      height: box.height,
      inside:
        box.left >= outer.left &&
        box.right <= outer.right &&
        box.top >= outer.top &&
        box.bottom <= outer.bottom,
    };
  });
}

describe('richer Tracker cards fit their column (L-393)', () => {
  for (const [width, height] of [
    [1000, 700],
    [1264, 720],
    [1440, 900],
    [375, 812],
  ] as const) {
    it(`at ${String(width)}px no card is wider than its column, the due words sit inside the card, and the page does not scroll sideways`, async () => {
      const page = await openLongBoard(width, height);
      const fit = await cardFit(page);
      console.log(`cards at ${String(width)}px: ${JSON.stringify(fit.cards)}`);
      assert.ok(fit.cards.length >= 3, `only ${String(fit.cards.length)} cards measured`);
      assert.deepEqual(fit.problems, []);
      await page.context().close();
    });

    it(`at ${String(width)}px the overdue dot is at least 8×8 and inside its card`, async () => {
      const page = await openLongBoard(width, height);
      const dot = await overdueDot(page);
      console.log(`overdue dot at ${String(width)}px: ${JSON.stringify(dot)}`);
      assert.equal(dot.count, 1, `${String(dot.count)} overdue dots on the card, not 1`);
      assert.ok(dot.width >= 8 && dot.height >= 8, `the dot is ${JSON.stringify(dot)}`);
      assert.ok(dot.inside, 'the dot is not wholly inside the card');
      await page.context().close();
    });
  }

  // `?entries=1` cards have no next action, so the board pass above never sees
  // the new muted line, the gold "due" or the red "overdue" words. This does.
  it('the stretched board passes colour contrast, the new action lines included', async () => {
    const page = await openLongBoard(1264, 720);
    await page.waitForSelector('[data-testid="tracker-card-next-long"]');
    judge('stretched board', await contrast(page));
    await page.context().close();
  });

  it('the check can fail: a 400-letter title with breaking turned off is reported', async () => {
    const page = await openLongBoard(1264, 720);
    await page.evaluate(() => {
      const title = document.querySelector('[data-testid="tracker-card-long"] .break-words');
      if (!(title instanceof HTMLElement)) throw new Error('no wrapping title line');
      title.textContent = 'W'.repeat(400);
      title.style.overflowWrap = 'normal';
      title.style.wordBreak = 'normal';
    });
    const fit = await cardFit(page);
    assert.ok(
      fit.problems.some((line) => line.startsWith('long:')),
      `the unbreakable title was not flagged: ${JSON.stringify(fit.problems)}`,
    );
    await page.context().close();
  });
});

/** The dated action line on a card: how much of the user's words survive above the due. */
async function dueLine(page: Page): Promise<{ action: string; shown: number; full: number }[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-testid^="tracker-card-due-action-"]')].map(
      (span) => ({
        action: span.textContent ?? '',
        shown: span.clientWidth,
        full: span.scrollWidth,
      }),
    ),
  );
}

describe('all five Tracker columns fit the smallest window (L-397)', () => {
  for (const query of ['1', 'long'] as const) {
    for (const [width, height] of [
      [1000, 700],
      [1264, 720],
      [1440, 900],
      [1920, 900],
    ] as const) {
      it(`at ${String(width)}px (?entries=${query}) all five columns are wholly on screen and the board does not scroll sideways`, async () => {
        const page = await openBoard(query, width, height);
        const fit = await boardFit(page);
        console.log(`board at ${String(width)}px (?entries=${query}): ${JSON.stringify(fit)}`);
        assert.deepEqual(fit.problems, []);
        if (query === 'long') {
          const cards = await cardFit(page);
          console.log(`  due line: ${JSON.stringify(await dueLine(page))}`);
          assert.deepEqual(cards.problems, []);
          const dot = await overdueDot(page);
          assert.ok(dot.count === 1 && dot.inside, `overdue dot: ${JSON.stringify(dot)}`);
        }
        await page.context().close();
      });
    }

    it(`at 768px (?entries=${query}) the board scrolls sideways rather than crushing columns below ${String(COLUMN_FLOOR)}px`, async () => {
      const page = await openBoard(query, 768, 800);
      const fit = await boardFit(page);
      console.log(`board at 768px (?entries=${query}): ${JSON.stringify(fit)}`);
      assert.ok(fit.scroll > fit.board, 'the board does not scroll sideways at 768px');
      assert.equal(fit.columns.length, 5);
      for (const column of fit.columns)
        assert.ok(column >= COLUMN_FLOOR - 0.5, `${String(column)}px`);
      await page.context().close();
    });

    // Since L-401 the detail pane floats over the board instead of sitting
    // beside it, so the board keeps its 728px at 1000: the columns keep their
    // width, the board does not scroll, and cards still fit.
    it(`at 1000px with a card open (?entries=${query}) every column keeps its closed width (at least ${String(COLUMN_FLOOR)}px) and the board does not scroll sideways`, async () => {
      const page = await openBoard(query, 1000, 700);
      const closed = await boardFit(page);
      await page.locator('button[data-testid^="tracker-card-"][data-status]').first().click();
      await page.waitForSelector('[data-testid="detail-pane"]');
      const fit = await boardFit(page);
      console.log(`board at 1000px with a card open (?entries=${query}): ${JSON.stringify(fit)}`);
      assert.deepEqual(fit.problems, []);
      assert.deepEqual(fit.columns, closed.columns, 'a column changed width when the card opened');
      for (const column of fit.columns)
        assert.ok(column >= COLUMN_FLOOR - 0.5, `${String(column)}px`);
      if (query === 'long') {
        const cards = await cardFit(page);
        console.log(`  due line: ${JSON.stringify(await dueLine(page))}`);
        assert.deepEqual(cards.problems, []);
        const dot = await overdueDot(page);
        assert.ok(dot.count === 1 && dot.inside, `overdue dot: ${JSON.stringify(dot)}`);
      }
      await page.context().close();
    });
  }

  // At 1000px the board has 728px; one 400px column and four at 136px need 976.
  it('the check can fail: a column forced to 400px is reported', async () => {
    const page = await openBoard('1', 1000, 700);
    await page.evaluate(() => {
      const column = document.querySelector<HTMLElement>('[data-testid="tracker-column-applied"]');
      if (column === null) throw new Error('no Applied column');
      column.style.minWidth = '400px';
    });
    const fit = await boardFit(page);
    assert.ok(
      fit.problems.some((line) => line.startsWith('board:')) &&
        fit.problems.some((line) => line.startsWith('tracker-column-')),
      `the widened column was not flagged: ${JSON.stringify(fit.problems)}`,
    );
    await page.context().close();
  });
});

/**
 * The detail pane floats over the board on a desktop (L-401).
 *
 * Beside the board it took 380px from it, and the columns squeezed and the
 * board scrolled sideways while a card was open. Over it, the board keeps its
 * full width: every column is as wide with a card open as with none, the pane's
 * left edge lies over the board, and nothing above or beside the board (the
 * side menu, the page header, the funnel strip) is covered. It keeps focus
 * while it covers the board. Cards are opened with the keyboard: WebKit does
 * not focus a button on a mouse click, so a click would leave nothing for the
 * pane to hand focus back to. Column widths are compared, never pinned, so the
 * checks hold whatever the columns' minimum width is.
 */
const PANE_WINDOWS = [
  { width: 1000, height: 700 },
  { width: 1264, height: 800 },
  { width: 1440, height: 900 },
] as const;

interface PaneLayout {
  /** Each column's width, by status. */
  readonly columns: Record<string, number>;
  /** How far the board scrolls sideways. */
  readonly boardScroll: number;
  /** How far the page scrolls sideways. */
  readonly pageScroll: number;
  readonly board: Edges;
  readonly pane: Edges | null;
  readonly menu: Edges | null;
  readonly header: Edges | null;
  readonly strip: Edges | null;
  /** How many columns' width can be seen left of the pane, to one decimal. */
  readonly visibleColumns: number;
}

async function paneLayout(page: Page): Promise<PaneLayout> {
  return page.evaluate(() => {
    const edges = (element: Element | null | undefined) => {
      if (element === null || element === undefined) return null;
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return { left, right, top, bottom };
    };
    const board = document.querySelector('[data-testid="tracker-board"]');
    if (board === null) throw new Error('no board');
    const pane = edges(document.querySelector('[data-testid="detail-pane"]'));
    const shown = board.getBoundingClientRect();
    const cutAt = Math.min(shown.right, pane?.left ?? Infinity);
    const columns: Record<string, number> = {};
    let visibleColumns = 0;
    for (const column of board.querySelectorAll('[data-testid^="tracker-column-"]')) {
      const box = column.getBoundingClientRect();
      columns[(column.getAttribute('data-testid') ?? '').replace('tracker-column-', '')] =
        box.width;
      const seen = Math.min(box.right, cutAt) - Math.max(box.left, shown.left);
      visibleColumns += Math.max(0, seen) / box.width;
    }
    const root = document.documentElement;
    return {
      columns,
      boardScroll: board.scrollWidth - board.clientWidth,
      pageScroll: root.scrollWidth - root.clientWidth,
      board: { left: shown.left, right: shown.right, top: shown.top, bottom: shown.bottom },
      pane,
      menu: edges(document.querySelector('[data-testid="sidebar"]')),
      header: edges(document.querySelector('[data-testid="view-tracker"] > header')),
      strip: edges(document.querySelector('[data-testid="tracker-funnel"]')),
      visibleColumns: Math.round(visibleColumns * 10) / 10,
    };
  });
}

/** Columns whose width changed when the card opened. */
function columnChanges(closed: PaneLayout, opened: PaneLayout): string[] {
  return Object.entries(closed.columns).flatMap(([status, width]) => {
    const now = opened.columns[status];
    return now !== undefined && Math.abs(now - width) <= 0.5
      ? []
      : [`${status}: ${String(width)}px closed, ${String(now)}px open`];
  });
}

/** Whether the pane lies over the board, and adds no sideways scroll. */
function notOverBoard(closed: PaneLayout, opened: PaneLayout): string[] {
  const { pane, board } = opened;
  if (pane === null) return ['no pane'];
  const problems: string[] = [];
  if (pane.left <= board.left + 0.5 || pane.left >= board.right - 0.5) {
    problems.push(
      `pane's left edge at ${String(pane.left)}px, board from ${String(board.left)} to ${String(board.right)}px`,
    );
  }
  if (opened.boardScroll > closed.boardScroll + 0.5) {
    problems.push(
      `board scrolls ${String(opened.boardScroll)}px open, ${String(closed.boardScroll)}px closed`,
    );
  }
  if (opened.pageScroll > 0) problems.push(`page: ${String(opened.pageScroll)}px too wide`);
  return problems;
}

/** Anything the pane covers that it must not. */
function paneCovers(opened: PaneLayout): string[] {
  const { pane, menu, header, strip } = opened;
  if (pane === null || menu === null || header === null || strip === null) {
    return ['no pane, side menu, page header or funnel strip'];
  }
  const problems: string[] = [];
  if (pane.left < menu.right - 0.5) {
    problems.push(`covers the side menu by ${String(menu.right - pane.left)}px`);
  }
  if (pane.top < header.bottom - 0.5) {
    problems.push(`covers the page header by ${String(header.bottom - pane.top)}px`);
  }
  if (pane.top < strip.bottom - 0.5) {
    problems.push(`covers the funnel strip by ${String(strip.bottom - pane.top)}px`);
  }
  return problems;
}

async function trackerWithCards(viewport: { width: number; height: number }): Promise<Page> {
  const page = await open('?seen=1&entries=1', viewport);
  await goTo(page, 'tracker');
  await page.waitForSelector('[data-testid="tracker-card-c"]');
  return page;
}

/** Open card c the way a keyboard user does, and let focus settle. */
async function openCardByKeyboard(page: Page): Promise<void> {
  await page.focus('[data-testid="tracker-card-c"]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-testid="detail-pane"]');
  await page.evaluate(async () => {
    await new Promise((done) => requestAnimationFrame(done));
    await new Promise((done) => requestAnimationFrame(done));
  });
}

async function focusedTestId(page: Page): Promise<string> {
  return page.evaluate(() => {
    const focused = document.activeElement;
    return focused?.getAttribute('data-testid') ?? focused?.tagName ?? '?';
  });
}

describe('the detail pane floats over the Tracker board (L-401)', () => {
  for (const viewport of PANE_WINDOWS) {
    const size = `${String(viewport.width)}×${String(viewport.height)}`;

    it(`at ${size} every column is the same width with a card open as closed`, async () => {
      const page = await trackerWithCards(viewport);
      const closed = await paneLayout(page);
      await openCardByKeyboard(page);
      const opened = await paneLayout(page);
      console.log(
        `pane over the board at ${size}: columns closed ${JSON.stringify(closed.columns)}, ` +
          `open ${JSON.stringify(opened.columns)}; ${String(opened.visibleColumns)} columns ` +
          `visible beside the pane (${String(closed.visibleColumns)} with it shut)`,
      );
      assert.equal(Object.keys(closed.columns).length, 5, 'not five columns');
      assert.deepEqual(columnChanges(closed, opened), []);
      await page.context().close();
    });

    it(`at ${size} the pane's left edge lies over the board and the board does not scroll sideways because of it`, async () => {
      const page = await trackerWithCards(viewport);
      const closed = await paneLayout(page);
      await openCardByKeyboard(page);
      assert.deepEqual(notOverBoard(closed, await paneLayout(page)), []);
      await page.context().close();
    });

    it(`at ${size} the pane never covers the side menu, the page header or the funnel strip`, async () => {
      const page = await trackerWithCards(viewport);
      await openCardByKeyboard(page);
      assert.deepEqual(paneCovers(await paneLayout(page)), []);
      await page.context().close();
    });

    it(`at ${size} a real Tab from the pane's last control lands on its first (Close)`, async () => {
      const page = await trackerWithCards(viewport);
      await openCardByKeyboard(page);
      const last = await page.evaluate(() => {
        const pane = document.querySelector('[data-testid="detail-pane"]');
        const controls = [
          ...(pane?.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ) ?? []),
        ];
        const control = controls.at(-1);
        control?.focus();
        return control === undefined
          ? null
          : (control.getAttribute('data-testid') ?? control.tagName);
      });
      assert.ok(last !== null, 'the pane has no controls');
      assert.equal(await focusedTestId(page), last, `could not focus the last control, ${last}`);
      await page.keyboard.press('Tab');
      assert.equal(await focusedTestId(page), 'detail-pane-close');
      await page.context().close();
    });

    it(`at ${size} Escape closes it and focus is back on the card`, async () => {
      const page = await trackerWithCards(viewport);
      await openCardByKeyboard(page);
      assert.equal(await focusedTestId(page), 'detail-pane-close', 'focus did not move in');
      await page.keyboard.press('Escape');
      await page.waitForSelector('[data-testid="detail-pane"]', { state: 'detached' });
      assert.equal(await focusedTestId(page), 'tracker-card-c');
      await page.context().close();
    });
  }

  it('at 375×812 the pane covers the screen, as before', async () => {
    const page = await trackerWithCards(PHONE);
    await page.click('[data-testid="tracker-card-c"]');
    await page.waitForSelector('[data-testid="detail-pane"]');
    const problems = await page.evaluate(() => {
      const pane = document.querySelector('[data-testid="detail-pane"]');
      if (pane === null) return ['no pane'];
      const box = pane.getBoundingClientRect();
      const { innerWidth: width, innerHeight: height } = window;
      const edges = [box.left, box.top, width - box.right, height - box.bottom];
      const found = edges.some((edge) => Math.abs(edge) > 0.5)
        ? [`pane is ${JSON.stringify(edges)} short of the window's edges`]
        : [];
      for (const [x, y] of [
        [2, 2],
        [width - 2, height / 2],
        [2, height - 2],
      ] as const) {
        const top = document.elementFromPoint(x, y);
        if (top === null || !pane.contains(top)) {
          found.push(`(${String(x)}, ${String(y)}) is not the pane`);
        }
      }
      return found;
    });
    assert.deepEqual(problems, []);
    await page.context().close();
  });

  it('with cards on the board, "Bring it in" still puts the cursor in the link box, over the board and on a phone', async () => {
    for (const [viewport, covers] of [
      [SMALLEST_WINDOW, false],
      [PHONE, true],
    ] as const) {
      const page = await open('?seen=1&entries=1', viewport);
      await goTo(page, 'search');
      await page.click('[data-testid="search-bring-in"]');
      await page.locator('[data-testid="nav-tracker"][aria-current="page"]:visible').waitFor();
      await page.waitForSelector('[data-testid="paste-job-form"]');
      await page.waitForSelector('[data-testid="tracker-board"]');
      const at = `${String(viewport.width)}px`;
      assert.deepEqual(await arrivalProblems(page, covers), [], at);
      if (!covers) {
        assert.deepEqual(paneCovers(await paneLayout(page)), [], at);
        const position = await page.evaluate(() => {
          const pane = document.querySelector('[data-testid="detail-pane"]');
          return pane === null ? 'no pane' : getComputedStyle(pane).position;
        });
        assert.equal(position, 'absolute', `${at}: the paste pane is not over the board`);
      }
      await page.context().close();
    }
  });

  it('a delete confirm opened in the pane, and a hint, both paint above it', async () => {
    const page = await trackerWithCards({ width: 1264, height: 800 });
    await openCardByKeyboard(page);
    // Nothing in the pane has an "i" today. A hint is drawn into the body, so
    // open the strip's "i", move its tip over the pane, and ask what is on top.
    await page.focus('[data-testid="tracker-funnel"] [data-testid="hint-info"]');
    const hintOnTop = await page.evaluate(() => {
      const pane = document.querySelector('[data-testid="detail-pane"]')?.getBoundingClientRect();
      const trigger = document.querySelector(
        '[data-testid="tracker-funnel"] [data-testid="hint-info"]',
      );
      const tip = document.getElementById(trigger?.getAttribute('aria-describedby') ?? '');
      if (pane === undefined || tip === null || tip.hidden) return 'no pane or no open hint';
      tip.style.left = `${String(pane.left + 40)}px`;
      tip.style.top = `${String(pane.top + 120)}px`;
      tip.style.pointerEvents = 'auto';
      const box = tip.getBoundingClientRect();
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return top !== null && tip.contains(top) ? '' : `the pane's ${top?.tagName ?? '?'} is on top`;
    });
    assert.equal(hintOnTop, '');
    await page.focus('[data-testid="detail-delete"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-testid="confirm-delete-confirm"]');
    const dialogOnTop = await page.evaluate(() => {
      const problems: string[] = [];
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const backdrop = dialog?.parentElement;
      if (dialog === null || backdrop === null || backdrop === undefined) return ['no dialog'];
      const box = dialog.getBoundingClientRect();
      const centre = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (centre === null || !dialog.contains(centre)) problems.push('the dialog is covered');
      for (const [name, selector] of [
        ['side menu', '[data-testid="sidebar"]'],
        ['page header', '[data-testid="view-tracker"] > header'],
        ['pane', '[data-testid="detail-pane"] > header'],
      ] as const) {
        const under = document.querySelector(selector)?.getBoundingClientRect();
        if (under === undefined) {
          problems.push(`no ${name}`);
          continue;
        }
        const top = document.elementFromPoint(under.left + 4, under.top + 4);
        if (top !== backdrop) problems.push(`the ${name} is not behind the dialog's backdrop`);
      }
      return problems;
    });
    assert.deepEqual(dialogOnTop, []);
    await page.context().close();
  });

  it('colour contrast with the pane open over the board', async () => {
    const page = await trackerWithCards({ width: 1264, height: 800 });
    await openCardByKeyboard(page);
    judge('pane over the board', await contrast(page));
    await page.context().close();
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a pane forced back beside the board changes the columns, and is reported', async () => {
    const page = await trackerWithCards({ width: 1264, height: 800 });
    const closed = await paneLayout(page);
    await openCardByKeyboard(page);
    await page.evaluate(async () => {
      const pane = document.querySelector<HTMLElement>('[data-testid="detail-pane"]');
      if (pane !== null) pane.style.position = 'static';
      await new Promise((done) => requestAnimationFrame(done));
    });
    const opened = await paneLayout(page);
    const changes = columnChanges(closed, opened);
    console.log(`pane forced beside at 1264×800: ${JSON.stringify(changes)}`);
    assert.ok(changes.length > 0, 'the squeezed columns were not reported');
    assert.ok(
      notOverBoard(closed, opened).some((line) => line.startsWith("pane's left edge")),
      'a pane beside the board was not reported as off the board',
    );
    await page.context().close();
  });
});

/**
 * A dated next action keeps its words (L-409).
 *
 * The words and the due shared one row, and the due never shrank, so in a
 * 139px column the words were all that went: "Chase … · 2 days overdue", or
 * nothing but "· 2 days overdue". Now the words have a line of their own, as
 * wide as the card's content, and the due sits on the line below. The overdue
 * dot left the title's row for the card's corner, so the overdue card's title
 * is as wide as any other and its text never runs under the dot.
 */
interface ActionLayout {
  /** 'Reply by Friday' cut short on the `soon` card. */
  readonly clipped: string[];
  /** Words narrower than the card's content, or a due that starts beside them. */
  readonly lines: string[];
  /** The overdue card's title narrower than the other's, or running under the dot. */
  readonly title: string[];
  readonly cards: {
    id: string;
    height: number;
    content: number;
    shown: number;
    full: number;
    title: number;
  }[];
}

async function actionLayout(page: Page): Promise<ActionLayout> {
  return page.evaluate(() => {
    const clipped: string[] = [];
    const lines: string[] = [];
    const title: string[] = [];
    const cards: ActionLayout['cards'] = [];
    const titles = new Map<string, DOMRect>();
    // The title's content box: where its text may go.
    const contentBox = (element: HTMLElement): DOMRect => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const left = box.left + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth);
      const right = box.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
      return new DOMRect(left, box.top, right - left, box.height);
    };
    for (const id of ['late', 'soon']) {
      const card = document.querySelector<HTMLElement>(`[data-testid="tracker-card-${id}"]`);
      const words = document.querySelector<HTMLElement>(
        `[data-testid="tracker-card-due-action-${id}"]`,
      );
      const when = document.querySelector<HTMLElement>(
        `[data-testid="tracker-card-due-when-${id}"]`,
      );
      const heading = card?.querySelector<HTMLElement>('.line-clamp-3');
      if (card === null || words === null || when === null || heading == null) {
        lines.push(`${id}: card, words, due or title not drawn`);
        continue;
      }
      const style = getComputedStyle(card);
      const content =
        card.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const wordsBox = words.getBoundingClientRect();
      const dueBox = when.getBoundingClientRect();
      const titleBox = contentBox(heading);
      titles.set(id, titleBox);
      cards.push({
        id,
        height: Math.round(card.getBoundingClientRect().height),
        content: Math.round(content * 10) / 10,
        shown: words.clientWidth,
        full: words.scrollWidth,
        title: Math.round(titleBox.width * 10) / 10,
      });
      if (Math.abs(wordsBox.width - content) > 0.5) {
        lines.push(
          `${id}: the words are ${String(wordsBox.width)}px of the card's ${String(content)}px`,
        );
      }
      if (dueBox.top < wordsBox.bottom - 0.5) {
        lines.push(
          `${id}: the due starts at ${String(dueBox.top)}px, above the words' bottom ${String(wordsBox.bottom)}px`,
        );
      }
      if (id === 'soon' && words.scrollWidth > words.clientWidth) {
        clipped.push(
          `soon: "${words.textContent ?? ''}" is clipped (${String(words.clientWidth)} of ${String(words.scrollWidth)}px)`,
        );
      }
      const dot = card.querySelector('[data-testid^="tracker-card-overdue-"]');
      if (dot !== null && dot.getBoundingClientRect().left < titleBox.right - 0.5) {
        title.push(
          `${id}: the dot's left edge ${String(dot.getBoundingClientRect().left)}px is left of the title's right edge ${String(titleBox.right)}px`,
        );
      }
    }
    const late = titles.get('late');
    const soon = titles.get('soon');
    if (late !== undefined && soon !== undefined && Math.abs(late.width - soon.width) > 0.5) {
      title.push(
        `late: the title is ${String(late.width)}px, the other card's ${String(soon.width)}px`,
      );
    }
    return { clipped, lines, title, cards };
  });
}

describe('a dated next action keeps its words (L-409)', () => {
  for (const [width, height] of [
    [1000, 700],
    [1264, 720],
    [1440, 900],
    [375, 812],
  ] as const) {
    it(`at ${String(width)}px the short action 'Reply by Friday' is not clipped at all`, async () => {
      const page = await openLongBoard(width, height);
      const layout = await actionLayout(page);
      console.log(`action lines at ${String(width)}px: ${JSON.stringify(layout.cards)}`);
      assert.equal(layout.cards.length, 2, 'the late and soon cards were not both measured');
      assert.deepEqual(layout.clipped, []);
      await page.context().close();
    });

    it(`at ${String(width)}px on both cards the words are as wide as the card's content and the due starts at or below the bottom of the words`, async () => {
      const page = await openLongBoard(width, height);
      const layout = await actionLayout(page);
      assert.equal(layout.cards.length, 2, 'the late and soon cards were not both measured');
      assert.deepEqual(layout.lines, []);
      await page.context().close();
    });

    it(`at ${String(width)}px the overdue card's title is as wide as the other card's, and the dot is at or right of the title's right edge`, async () => {
      const page = await openLongBoard(width, height);
      const layout = await actionLayout(page);
      assert.equal(layout.cards.length, 2, 'the late and soon cards were not both measured');
      assert.deepEqual(layout.title, []);
      await page.context().close();
    });

    it(`at ${String(width)}px the overdue dot is still at least 8×8 and inside the card`, async () => {
      const page = await openLongBoard(width, height);
      const dot = await overdueDot(page);
      assert.equal(dot.count, 1, `${String(dot.count)} overdue dots on the card, not 1`);
      assert.ok(dot.width >= 8 && dot.height >= 8, `the dot is ${JSON.stringify(dot)}`);
      assert.ok(dot.inside, 'the dot is not wholly inside the card');
      await page.context().close();
    });
  }

  it("at 1000px a due forced to '123 days overdue' stays wholly inside the card", async () => {
    const page = await openLongBoard(1000, 700);
    await page.evaluate(() => {
      const when = document.querySelector('[data-testid="tracker-card-due-when-late"]');
      if (when === null) throw new Error('no due on the late card');
      when.textContent = '123 days overdue';
    });
    const fit = await cardFit(page);
    console.log(`'123 days overdue' at 1000px: ${JSON.stringify(fit.cards)}`);
    assert.deepEqual(fit.problems, []);
    await page.context().close();
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: words squeezed to nothing and a title kept off the right edge are both reported', async () => {
    const page = await openLongBoard(1264, 720);
    await page.evaluate(() => {
      const words = document.querySelector<HTMLElement>(
        '[data-testid="tracker-card-due-action-late"]',
      );
      const title = document.querySelector<HTMLElement>(
        '[data-testid="tracker-card-late"] .line-clamp-3',
      );
      if (words === null || title === null) throw new Error('no words or title on the late card');
      words.style.maxWidth = '0';
      title.style.paddingRight = '16px';
    });
    const layout = await actionLayout(page);
    console.log(`squeezed at 1264px: ${JSON.stringify(layout)}`);
    assert.ok(
      layout.lines.some((line) => line.startsWith('late: the words are')),
      'the squeezed words were not reported',
    );
    assert.ok(
      layout.title.some((line) => line.startsWith('late: the title is')),
      'the narrowed title was not reported',
    );
    await page.context().close();
  });
});

/**
 * A job's status is five choices side by side, in the detail pane (L-412).
 *
 * jsdom proves the group, the names and that a choice is saved
 * (`tracker.statusChoice.test.tsx`). It does no layout and has no real keyboard,
 * so here the engine measures what the owner asked for: all five inside the
 * pane with nothing cut off, at the smallest window, a usual one and a phone;
 * a thumb-sized target on the phone; one Tab stop; arrow keys that choose.
 */
const STATUS_WINDOWS = [
  { width: 1000, height: 700 },
  { width: 1280, height: 800 },
] as const;

const STATUS_PHONE = { width: 375, height: 812 };

const STATUSES = ['saved', 'applied', 'interviewing', 'offer', 'rejected'] as const;

interface StatusLayout {
  /** How many lines the five sit on. */
  readonly rows: number;
  /** Each choice's width and height, in board order. */
  readonly sizes: readonly { readonly status: string; readonly w: number; readonly h: number }[];
  /** The room the pane gives its contents, and what the row takes of it. */
  readonly room: number;
  readonly track: number;
  readonly chosen: readonly string[];
  readonly problems: readonly string[];
}

async function statusLayout(page: Page): Promise<StatusLayout> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const pane = document.querySelector('[data-testid="detail-pane"]');
    const group = document.querySelector('[data-testid="detail-status"]');
    const radios = [...(group?.querySelectorAll<HTMLInputElement>('input[type="radio"]') ?? [])];
    const track = radios[0]?.closest('label')?.parentElement ?? null;
    if (pane === null || group === null || track === null) {
      return { rows: 0, sizes: [], room: 0, track: 0, chosen: [], problems: ['no status choices'] };
    }
    if (radios.length !== 5) problems.push(`${String(radios.length)} choices, not five`);

    // The box that scrolls the pane's contents: nothing may make it scroll sideways.
    let area: Element = group;
    while (area !== pane && getComputedStyle(area).overflowY === 'visible') {
      area = area.parentElement ?? pane;
    }
    if (area.scrollWidth > area.clientWidth) {
      problems.push(
        `the pane scrolls sideways by ${String(area.scrollWidth - area.clientWidth)}px`,
      );
    }
    const style = getComputedStyle(area);
    const outer = area.getBoundingClientRect();
    const left = outer.left + parseFloat(style.paddingLeft);
    const right = outer.left + area.clientWidth - parseFloat(style.paddingRight);

    const trackBox = track.getBoundingClientRect();
    if (trackBox.left < left - 0.5 || trackBox.right > right + 0.5) {
      problems.push(
        `the row runs ${String(Math.round(trackBox.left))}–${String(Math.round(trackBox.right))}, ` +
          `outside the pane's ${String(Math.round(left))}–${String(Math.round(right))}`,
      );
    }

    const boxes = radios.map((radio) => radio.getBoundingClientRect());
    radios.forEach((radio, index) => {
      const box = boxes[index];
      const word = radio.nextElementSibling?.getBoundingClientRect();
      if (box === undefined || word === undefined) return;
      if (box.left < left - 0.5 || box.right > right + 0.5) {
        problems.push(`${radio.value} sticks out of the pane`);
      }
      if (word.left < box.left - 0.5 || word.right > box.right + 0.5) {
        problems.push(`the word in ${radio.value} is wider than its segment`);
      }
      // What a click in the middle of the segment lands on.
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (top !== radio) problems.push(`${radio.value} is covered by ${top?.tagName ?? 'nothing'}`);
      const next = boxes[index + 1];
      if (next !== undefined && Math.abs(next.top - box.top) < 1 && next.left < box.right - 0.5) {
        problems.push(`${radio.value} overlaps the next choice`);
      }
    });

    return {
      rows: new Set(boxes.map((box) => Math.round(box.top))).size,
      sizes: radios.map((radio, index) => ({
        status: radio.value,
        w: Math.round((boxes[index]?.width ?? 0) * 10) / 10,
        h: Math.round((boxes[index]?.height ?? 0) * 10) / 10,
      })),
      room: Math.round((right - left) * 10) / 10,
      track: Math.round(trackBox.width * 10) / 10,
      chosen: radios.filter((radio) => radio.checked).map((radio) => radio.value),
      problems,
    };
  });
}

/** WCAG contrast of each word, and of the chosen segment's edge, as painted. */
async function statusContrast(
  page: Page,
): Promise<{ readonly words: Record<string, number>; readonly edge: number }> {
  return page.evaluate(() => {
    const channel = (value: number) => {
      const c = value / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (colour: string) => {
      const [r = 0, g = 0, b = 0] = (colour.match(/[\d.]+/g) ?? []).map(Number);
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const ratio = (one: string, other: string) => {
      const [dark = 0, light = 0] = [luminance(one), luminance(other)].sort((a, b) => a - b);
      return Math.round(((light + 0.05) / (dark + 0.05)) * 100) / 100;
    };
    const radios = [
      ...document.querySelectorAll<HTMLInputElement>(
        '[data-testid="detail-status"] input[type="radio"]',
      ),
    ];
    const track = radios[0]?.closest('label')?.parentElement;
    if (track === null || track === undefined) throw new Error('no status choices');
    const trackFill = getComputedStyle(track).backgroundColor;
    const words: Record<string, number> = {};
    let edge = 0;
    for (const radio of radios) {
      const word = radio.nextElementSibling;
      if (word === null) continue;
      const own = getComputedStyle(radio);
      // A chosen segment paints its own fill; the others show the track.
      words[radio.value] = ratio(
        getComputedStyle(word).color,
        radio.checked ? own.backgroundColor : trackFill,
      );
      if (radio.checked) edge = ratio(own.borderTopColor, trackFill);
    }
    return { words, edge };
  });
}

async function openCardC(page: Page): Promise<void> {
  await page.click('[data-testid="tracker-card-c"]');
  await page.waitForSelector('[data-testid="detail-status"]');
}

describe('a job’s status is five choices side by side (L-412)', () => {
  for (const viewport of [...STATUS_WINDOWS, STATUS_PHONE]) {
    const size = `${String(viewport.width)}×${String(viewport.height)}`;
    const phone = viewport.width < 768;

    it(`at ${size} all five are inside the pane, none cut off, and the pane does not scroll sideways`, async () => {
      const page = await trackerWithCards(viewport);
      await openCardC(page);
      const layout = await statusLayout(page);
      console.log(
        `status choices at ${size}: ${String(layout.rows)} row(s), row ${String(layout.track)}px ` +
          `of ${String(layout.room)}px, ${JSON.stringify(layout.sizes)}`,
      );
      assert.deepEqual(layout.problems, []);
      assert.deepEqual(
        layout.sizes.map((each) => each.status),
        [...STATUSES],
      );
      assert.deepEqual(layout.chosen, ['interviewing'], 'the stored status is not the one marked');
      // One row where they fit; two at the very most, never a third.
      assert.ok(layout.rows >= 1 && layout.rows <= 2, `${String(layout.rows)} rows`);
      if (!phone) assert.equal(layout.rows, 1, 'five choices do not fit one row in the pane');
      // A thumb target on a phone, like every button (L-81); never a sliver.
      const shortest = Math.min(...layout.sizes.map((each) => each.h));
      assert.ok(shortest >= (phone ? 44 : 28), `a choice is only ${String(shortest)}px tall`);
      await page.context().close();
    });

    it(`at ${size} a real click on Offer marks it and moves the card to that column`, async () => {
      const page = await trackerWithCards(viewport);
      await openCardC(page);
      await page.click('[data-testid="detail-status-offer"]');
      await page.waitForSelector(
        '[data-testid="tracker-column-offer"] [data-testid="tracker-card-c"]',
        { state: 'attached' },
      );
      const layout = await statusLayout(page);
      assert.deepEqual(layout.chosen, ['offer']);
      // Leaving Interviewing takes the interview-stage box away: nothing may be left cut off.
      assert.deepEqual(layout.problems, []);
      await page.context().close();
    });
  }

  it('real keys: arrows move and choose, the ends are safe, and the group is one Tab stop', async () => {
    const page = await trackerWithCards({ width: 1000, height: 700 });
    await openCardByKeyboard(page);
    await page.focus('[data-testid="detail-status-interviewing"]');

    for (const [key, expected] of [
      ['ArrowRight', 'offer'],
      ['ArrowRight', 'rejected'],
      ['ArrowLeft', 'offer'],
      ['ArrowLeft', 'interviewing'],
      ['ArrowLeft', 'applied'],
      ['ArrowLeft', 'saved'],
    ] as const) {
      await page.keyboard.press(key);
      assert.equal(await focusedTestId(page), `detail-status-${expected}`, key);
      assert.deepEqual((await statusLayout(page)).chosen, [expected]);
    }
    await page.waitForSelector(
      '[data-testid="tracker-column-saved"] [data-testid="tracker-card-c"]',
      { state: 'attached' },
    );

    // Past the end is the engine's own rule: Edge, which the Windows app runs
    // on, goes round to the other end; WebKit stays put. Either way focus
    // stays in the group, on the one choice that is chosen.
    await page.keyboard.press('ArrowLeft');
    const atEnd = await focusedTestId(page);
    console.log(`Left arrow on the first status choice lands on ${atEnd}`);
    assert.ok(['detail-status-saved', 'detail-status-rejected'].includes(atEnd), atEnd);
    assert.deepEqual(
      (await statusLayout(page)).chosen.map((status) => `detail-status-${status}`),
      [atEnd],
    );

    // One stop: Tab leaves the group, and Shift+Tab comes back to the chosen one.
    await page.keyboard.press('Tab');
    const after = await focusedTestId(page);
    assert.ok(!after.startsWith('detail-status-'), `Tab stayed in the group, on ${after}`);
    await page.keyboard.press('Shift+Tab');
    assert.equal(await focusedTestId(page), atEnd);
    await page.context().close();
  });

  it('the focus ring is drawn round the choice Tab lands on, above its neighbours; after an arrow key the focused choice is still the marked one', async () => {
    const page = await trackerWithCards({ width: 1000, height: 700 });
    await openCardByKeyboard(page);
    // Out and back in with real keys: only a keyboard arrival draws the ring.
    await page.focus('[data-testid="detail-status-interviewing"]');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    const look = () =>
      page.evaluate(() => {
        const focused = document.activeElement;
        if (!(focused instanceof HTMLInputElement)) return null;
        const own = getComputedStyle(focused);
        return {
          on: focused.getAttribute('data-testid'),
          chosen: focused.checked,
          byKeyboard: focused.matches(':focus-visible'),
          shadow: own.boxShadow,
          fill: own.backgroundColor,
          edge: own.borderTopWidth,
          lifted: getComputedStyle(focused.closest('label') ?? focused).zIndex,
          neighbour: getComputedStyle(
            document.querySelector('[data-testid="detail-status-rejected"]')?.closest('label') ??
              focused,
          ).zIndex,
        };
      });
    const arrived = await look();
    assert.ok(arrived !== null, 'focus is not on a choice');
    assert.equal(arrived.on, 'detail-status-interviewing');
    assert.equal(arrived.byKeyboard, true);
    assert.match(arrived.shadow, /rgb\(26, 86, 219\)/, `no blue ring: ${arrived.shadow}`);
    assert.equal(arrived.lifted, '10');
    assert.equal(arrived.neighbour, 'auto');

    // WebKit drops `:focus-visible` when an arrow key moves between radio
    // buttons (Edge keeps it). The arrow also CHOOSES, so where focus is can
    // still be seen: it is the one white, edged segment.
    await page.keyboard.press('ArrowLeft');
    const moved = await look();
    assert.ok(moved !== null, 'focus left the choices');
    console.log(`after an arrow key the ring is ${moved.byKeyboard ? 'kept' : 'dropped'} here`);
    assert.equal(moved.on, 'detail-status-applied');
    assert.equal(moved.chosen, true);
    assert.equal(moved.fill, 'rgb(255, 255, 255)');
    assert.equal(moved.edge, '1px');
    await page.context().close();
  });

  it('colour contrast: the chosen word, the four others, and the chosen segment’s edge', async () => {
    for (const viewport of [{ width: 1000, height: 700 }, STATUS_PHONE]) {
      const page = await trackerWithCards(viewport);
      await openCardC(page);
      const { words, edge } = await statusContrast(page);
      console.log(
        `status choices at ${String(viewport.width)}px: text ${JSON.stringify(words)}, edge ${String(edge)}`,
      );
      assert.deepEqual(Object.keys(words), [...STATUSES]);
      for (const [status, ratio] of Object.entries(words)) {
        assert.ok(ratio >= 4.5, `${status} is ${String(ratio)}:1, under 4.5:1`);
      }
      // The edge is the mark that is not a colour alone, so it must be seen (WCAG 1.4.11).
      assert.ok(edge >= 3, `the chosen segment's edge is ${String(edge)}:1, under 3:1`);
      judge(`status choices at ${String(viewport.width)}px`, await contrast(page));
      await page.context().close();
    }
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a row forced onto one line wider than the pane is reported', async () => {
    const page = await trackerWithCards(STATUS_PHONE);
    await openCardC(page);
    await page.evaluate(async () => {
      const track = document
        .querySelector('[data-testid="detail-status-saved"]')
        ?.closest('label')?.parentElement;
      if (track instanceof HTMLElement) {
        track.style.flexWrap = 'nowrap';
        track.style.width = '600px';
      }
      await new Promise((done) => requestAnimationFrame(done));
    });
    const { problems } = await statusLayout(page);
    console.log(`status row forced to 600px on a phone: ${JSON.stringify(problems)}`);
    assert.ok(
      problems.some((line) => line.startsWith('the row runs')),
      'a row wider than the pane was not reported',
    );
    assert.ok(
      problems.some((line) => line.includes('sticks out')),
      'a choice outside the pane was not reported',
    );
    await page.context().close();
  });
});

/**
 * A tracker card's Continue and its dots (L-319).
 *
 * The button keeps its short word, "Continue", so in the sheet's 176px card it
 * sits on the dots' line, as it always has. A card in a column at its minimum
 * (`md:min-w-44`, 176px, less the list's `px-2`) is 160px, and there the dots
 * (55px), the gap and "Continue" (80px) are about 9px too wide for one line:
 * the button wraps under the dots instead of squashing them onto two lines, as
 * it used to, or poking out of the card.
 */
async function continueProblems(
  page: Page,
  cardWidth: string | null,
  oneLine: boolean,
): Promise<string[]> {
  return page.evaluate(
    ([width, sameLine]) => {
      const row = document.querySelector('[data-testid="tracker-card-progress-marks"]');
      const button = row?.querySelector('button');
      if (!(row instanceof HTMLElement) || !button || !row.parentElement) return ['no card'];
      if (width !== null) row.parentElement.style.width = width;
      const problems: string[] = [];
      const room = row.getBoundingClientRect();
      const box = button.getBoundingClientRect();
      if (box.left < room.left - 0.5 || box.right > room.right + 0.5) {
        problems.push(`Continue: ${String(box.width)}px wide in a ${String(room.width)}px row`);
      }
      if (button.scrollWidth > button.clientWidth) problems.push('Continue: its words overflow it');
      const marks = [...row.querySelectorAll('[data-mark]')].map((mark) =>
        mark.getBoundingClientRect(),
      );
      const dotTops = new Set(marks.map((mark) => Math.round(mark.top)));
      if (dotTops.size !== 1) problems.push(`dots: squashed onto ${String(dotTops.size)} lines`);
      // One line: the dots' middle falls within the button's height.
      const dots = marks[0];
      if (sameLine && dots !== undefined) {
        const middle = dots.top + dots.height / 2;
        if (middle < box.top || middle > box.bottom) {
          problems.push(
            `Continue: not beside the dots (top ${String(box.top)}, dots ${String(middle)})`,
          );
        }
      }
      return problems;
    },
    [cardWidth, oneLine] as const,
  );
}

describe('a tracker card’s Continue fits its card (L-319)', () => {
  for (const [name, markWindow] of Object.entries(MARK_WINDOWS)) {
    it(`sits beside the dots on one line in a 176px card, ${name}`, async () => {
      const page = await openMarks(markWindow);
      assert.equal(
        await page.textContent('[data-testid="tracker-card-continue-marks"]'),
        'Continue',
      );
      assert.deepEqual(await continueProblems(page, null, true), []);
      await page.context().close();
    });

    it(`stays inside the narrowest desktop card, 160px, and the dots stay one line, ${name}`, async () => {
      const page = await openMarks(markWindow);
      assert.deepEqual(await continueProblems(page, '160px', false), []);
      await page.context().close();
    });
  }

  // NEGATIVE — the long "Continue: ATS Score" does not fit beside the dots in
  // a 176px card, and is caught.
  it('the check can fail: a Continue too long for the dots’ line is reported', async () => {
    const page = await openMarks(MARK_WINDOWS.desktop);
    await page.evaluate(() => {
      const button = document.querySelector('[data-testid="tracker-card-continue-marks"]');
      if (button === null) throw new Error('no Continue on the sheet');
      button.textContent = 'Continue: ATS Score';
    });
    const report = await continueProblems(page, null, true);
    assert.ok(
      report.some((line) => line.startsWith('Continue:')),
      `the long button was not flagged: ${JSON.stringify(report)}`,
    );
    await page.context().close();
  });
});

/**
 * The step row joins its card (L-438).
 *
 * A started job's "Step 3 of 5 · Tailor ●●○○○ Continue" used to hang under its
 * card, outside the card's border. The border, edge and shadow now belong to the
 * list item (the frame); the card button is its top part and the step row its
 * bottom part, under a hairline. Continue stays a sibling of the card button,
 * never inside it. Four things only a real engine can say: the row is wholly
 * inside the frame, Continue still wraps under the dots in a narrow card
 * (L-319), the card's focus ring is not cut off by the list it scrolls in, and
 * a selected card's whole frame turns blue (`has-[…]`, which jsdom does not
 * paint).
 */
const STARTED_WINDOWS = [
  { width: 1000, height: 700 },
  { width: 1264, height: 800 },
  PHONE,
] as const;

/** `--color-blue`. */
const BLUE = 'rgb(26, 86, 219)';

async function startedBoard(viewport: { width: number; height: number }): Promise<Page> {
  const page = await open('?seen=1&entries=1&started=1', viewport);
  await goTo(page, 'tracker');
  await page.waitForSelector('[data-testid="tracker-card-progress-a"]');
  return page;
}

/**
 * Anything of started card a that is not inside its frame. With `width`, the
 * frame is first set to that width, as a column at its minimum would make it.
 */
async function startedCardProblems(page: Page, width: string | null): Promise<string[]> {
  return page.evaluate((frameWidth) => {
    const card = document.querySelector<HTMLElement>('[data-testid="tracker-card-a"]');
    const row = document.querySelector<HTMLElement>('[data-testid="tracker-card-progress-a"]');
    const go = document.querySelector<HTMLElement>('[data-testid="tracker-card-continue-a"]');
    const frame = card?.parentElement;
    if (!card || !row || !go || !frame) return ['no started card a'];
    if (frameWidth !== null) frame.style.width = frameWidth;
    const problems: string[] = [];
    if (row.parentElement !== frame) problems.push('the step row is not in the card’s frame');
    if (card.contains(row)) problems.push('the step row is inside the card button');
    const own = getComputedStyle(frame);
    const box = frame.getBoundingClientRect();
    const inner = {
      left: box.left + parseFloat(own.borderLeftWidth),
      right: box.right - parseFloat(own.borderRightWidth),
      top: box.top + parseFloat(own.borderTopWidth),
      bottom: box.bottom - parseFloat(own.borderBottomWidth),
    };
    const inside = (name: string, element: Element) => {
      const part = element.getBoundingClientRect();
      if (
        part.left < inner.left - 0.5 ||
        part.right > inner.right + 0.5 ||
        part.top < inner.top - 0.5 ||
        part.bottom > inner.bottom + 0.5
      ) {
        problems.push(`${name}: outside the frame (${JSON.stringify(part)})`);
      }
    };
    inside('the card', card);
    inside('the step row', row);
    inside('Continue', go);
    if (parseFloat(own.borderTopWidth) < 1) problems.push('the frame draws no border');
    if (parseFloat(getComputedStyle(row).borderTopWidth) !== 1) {
      problems.push('no hairline between the card and its step row');
    }
    if (go.scrollWidth > go.clientWidth) problems.push('Continue: its words overflow it');
    const marks = [...row.querySelectorAll('[data-mark]')].map((mark) =>
      mark.getBoundingClientRect(),
    );
    if (marks.length !== 5) problems.push(`${String(marks.length)} dots, not 5`);
    if (new Set(marks.map((mark) => Math.round(mark.top))).size !== 1) {
      problems.push('the dots are squashed onto more than one line');
    }
    return problems;
  }, width);
}

/** Whether Continue sits on a line of its own under the dots. */
async function continueWraps(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const row = document.querySelector('[data-testid="tracker-card-progress-a"]');
    const go = document.querySelector('[data-testid="tracker-card-continue-a"]');
    const dots = row?.querySelector('[data-mark]');
    if (!go || !dots) throw new Error('no Continue or dots on card a');
    return go.getBoundingClientRect().top >= dots.getBoundingClientRect().bottom - 0.5;
  });
}

/**
 * Card a's focus ring, reached by keyboard, and every way something that clips
 * cuts it off. The ring is the global `:focus-visible` box shadow: 4px round
 * the button.
 */
async function cardRing(page: Page): Promise<{ readonly ring: string; readonly cut: string[] }> {
  await page.focus('[data-testid="tracker-card-a"]');
  // Out and back in with real keys: only a keyboard arrival draws the ring.
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  return page.evaluate(() => {
    const card = document.querySelector<HTMLElement>('[data-testid="tracker-card-a"]');
    if (card === null || document.activeElement !== card) return { ring: '', cut: ['not focused'] };
    const box = card.getBoundingClientRect();
    const ring = {
      left: box.left - 4,
      right: box.right + 4,
      top: box.top - 4,
      bottom: box.bottom + 4,
    };
    const cut: string[] = [];
    for (let node = card.parentElement; node !== null; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      const outer = node.getBoundingClientRect();
      const left = outer.left + node.clientLeft;
      const top = outer.top + node.clientTop;
      const room = {
        left: ring.left - left,
        right: left + node.clientWidth - ring.right,
        top: ring.top - top,
        bottom: top + node.clientHeight - ring.bottom,
      };
      for (const [side, space] of Object.entries(room)) {
        // Only the sides the box can actually cut: it scrolls the other way.
        const clips = side === 'left' || side === 'right' ? style.overflowX : style.overflowY;
        if (clips !== 'visible' && space < -0.5) {
          cut.push(`${node.tagName.toLowerCase()} cuts ${String(-space)}px off its ${side}`);
        }
      }
    }
    return {
      ring: card.matches(':focus-visible') ? getComputedStyle(card).boxShadow : '',
      cut,
    };
  });
}

/** The colour of each side of card `id`'s frame. */
async function frameEdges(page: Page, id: string): Promise<Record<string, string>> {
  return page.evaluate((card) => {
    const frame = document.querySelector(`[data-testid="tracker-card-${card}"]`)?.parentElement;
    if (!frame) throw new Error(`no frame for card ${card}`);
    const own = getComputedStyle(frame);
    return {
      top: own.borderTopColor,
      right: own.borderRightColor,
      bottom: own.borderBottomColor,
      left: own.borderLeftColor,
    };
  }, id);
}

describe('the step row joins its card (L-438)', () => {
  for (const viewport of STARTED_WINDOWS) {
    const size = `${String(viewport.width)}×${String(viewport.height)}`;

    it(`at ${size} the card and its step row are wholly inside one frame`, async () => {
      const page = await startedBoard(viewport);
      assert.deepEqual(await startedCardProblems(page, null), []);
      await page.context().close();
    });

    it(`at ${size} the card's focus ring is drawn and nothing cuts it off`, async () => {
      const page = await startedBoard(viewport);
      const { ring, cut } = await cardRing(page);
      assert.match(ring, /rgb\(26, 86, 219\)/, `no blue ring: ${ring}`);
      assert.deepEqual(cut, []);
      await page.context().close();
    });

    it(`at ${size} a selected card's whole frame is blue, hovered or not; the others are not`, async () => {
      const page = await startedBoard(viewport);
      await page.click('[data-testid="tracker-card-a"]');
      await page.waitForSelector('[data-testid="tracker-card-a"][aria-pressed="true"]');
      const edges = await frameEdges(page, 'a');
      console.log(`selected frame at ${size}: ${JSON.stringify(edges)}`);
      assert.deepEqual(edges, { top: BLUE, right: BLUE, bottom: BLUE, left: BLUE });
      assert.notEqual((await frameEdges(page, 'b')).top, BLUE, 'an unselected card is blue');
      // The hover grey must not win over selected. On a phone the open pane covers the board.
      if (viewport.width !== PHONE.width) {
        await page.hover('[data-testid="tracker-card-a"]');
        assert.equal((await frameEdges(page, 'a')).top, BLUE, 'hover took the blue away');
      }
      await page.context().close();
    });
  }

  it('Continue still wraps under the dots in the narrowest desktop card, 160px (L-319)', async () => {
    const page = await startedBoard({ width: 1000, height: 700 });
    assert.deepEqual(await startedCardProblems(page, '160px'), []);
    assert.equal(await continueWraps(page), true, 'Continue did not wrap under the dots');
    await page.context().close();
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a step row outside the frame is reported', async () => {
    const page = await startedBoard({ width: 1000, height: 700 });
    await page.evaluate(() => {
      const row = document.querySelector('[data-testid="tracker-card-progress-a"]');
      row?.parentElement?.after(row);
    });
    const report = await startedCardProblems(page, null);
    assert.ok(
      report.some((line) => line.startsWith('the step row')),
      `the row outside its frame was not flagged: ${JSON.stringify(report)}`,
    );
    await page.context().close();
  });

  it('the check can fail: a list with no room above its first card cuts the ring', async () => {
    const page = await startedBoard({ width: 1000, height: 700 });
    await page.evaluate(() => {
      const list = document.querySelector('[data-testid="tracker-card-a"]')?.closest('ul');
      if (list) list.style.paddingTop = '0px';
    });
    const { cut } = await cardRing(page);
    assert.ok(
      cut.some((line) => line.startsWith('ul cuts')),
      `the cut ring went unreported: ${JSON.stringify(cut)}`,
    );
    await page.context().close();
  });

  it('the check can fail: a frame without the selected rule stays grey', async () => {
    const page = await startedBoard({ width: 1000, height: 700 });
    await page.evaluate(() => {
      const frame = document.querySelector('[data-testid="tracker-card-a"]')?.parentElement;
      frame?.classList.remove('has-[[aria-pressed=true]]:border-blue');
    });
    await page.click('[data-testid="tracker-card-a"]');
    await page.waitForSelector('[data-testid="tracker-card-a"][aria-pressed="true"]');
    assert.notEqual((await frameEdges(page, 'a')).top, BLUE, 'grey frame read as blue');
    await page.context().close();
  });
});

/**
 * An empty column's hint, and an age line that wraps (L-441).
 *
 * The board's own ages all read "Changed today", which fits any card, so each
 * card's age is given a long one in the real format, the kind a job left alone
 * for years would show. At 1000×700 a column is at its 136px floor and a card
 * has about 94px for text: the words must wrap inside the card, the number on
 * one line. `?entries=1` leaves Offer and Rejected empty, so their hints show.
 */
const LONG_AGE = '1000 days since last change';

async function ageProblems(page: Page, age: string): Promise<string[]> {
  return page.evaluate((words) => {
    const problems: string[] = [];
    const lines = document.querySelectorAll<HTMLElement>('[data-testid^="tracker-card-age-"]');
    if (lines.length === 0) problems.push('no age lines drawn');
    for (const line of lines) {
      line.textContent = words;
      const card = line.closest('li');
      const id = line.dataset.testid ?? '';
      if (card === null) {
        problems.push(`${id}: not in a card`);
        continue;
      }
      const box = line.getBoundingClientRect();
      const frame = card.getBoundingClientRect();
      if (
        box.width === 0 ||
        box.left < frame.left ||
        box.right > frame.right ||
        box.top < frame.top ||
        box.bottom > frame.bottom
      ) {
        problems.push(`${id}: the age is not wholly inside the card`);
      }
      if (line.scrollWidth > line.clientWidth) {
        problems.push(`${id}: ${String(line.scrollWidth - line.clientWidth)}px of the age is cut`);
      }
      // The number is the first word: one line of glyphs, never split.
      const text = line.firstChild;
      if (text !== null) {
        const range = document.createRange();
        range.setStart(text, 0);
        range.setEnd(text, words.indexOf(' '));
        const rows = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
        if (rows.size !== 1)
          problems.push(`${id}: the number is split over ${String(rows.size)} lines`);
      }
    }
    return problems;
  }, age);
}

async function hintContrast(page: Page): Promise<ContrastReport> {
  await page.addScriptTag({ path: AXE_SOURCE });
  return page.evaluate(async () => {
    const axe = (window as unknown as { axe: typeof axeCore }).axe;
    const result = await axe.run(
      { include: [['[data-testid^="tracker-hint-"]']] },
      {
        runOnly: { type: 'rule', values: ['color-contrast'] },
        resultTypes: ['violations', 'incomplete', 'passes'],
      },
    );
    const failures = result.violations.flatMap((v) =>
      v.nodes.map((n) => `${n.target.join(' ')} — ${n.failureSummary ?? v.help}`),
    );
    const checked = result.passes.reduce((sum, p) => sum + p.nodes.length, 0);
    const incomplete = result.incomplete.reduce((sum, p) => sum + p.nodes.length, 0);
    return { checked, failures, incomplete };
  });
}

describe('an empty column says what goes there, and the age wraps (L-441)', () => {
  it('at 1000×700 the full age words are on screen inside the card, the number whole', async () => {
    const page = await openBoard('1', 1000, 700);
    const problems = await ageProblems(page, LONG_AGE);
    const rows = await page.evaluate(() => {
      const line = document.querySelector<HTMLElement>('[data-testid^="tracker-card-age-"]');
      if (line === null) return 0;
      const height = parseFloat(getComputedStyle(line).lineHeight);
      return Math.round(line.getBoundingClientRect().height / height);
    });
    console.log(`age line at 1000px: ${String(rows)} lines, problems ${JSON.stringify(problems)}`);
    assert.deepEqual(problems, []);
    await page.context().close();
  });

  it('the check can fail: the age cut short with `truncate`, put back, is reported', async () => {
    const page = await openBoard('1', 1000, 700);
    await page.evaluate(() => {
      for (const line of document.querySelectorAll('[data-testid^="tracker-card-age-"]')) {
        line.classList.remove('break-words');
        line.classList.add('truncate');
      }
    });
    const problems = await ageProblems(page, LONG_AGE);
    assert.ok(
      problems.some((line) => line.includes('of the age is cut')),
      `the cut age was not reported: ${JSON.stringify(problems)}`,
    );
    await page.context().close();
  });

  it('the empty columns’ hints are measured by the colour-contrast pass', async () => {
    const page = await openBoard('1', 1000, 700);
    const shown = await page.locator('[data-testid^="tracker-hint-"]:visible').count();
    assert.equal(shown, 2, `${String(shown)} hints on screen, not 2 (Offer and Rejected)`);
    const report = await hintContrast(page);
    console.log(`column hints: ${JSON.stringify(report)}`);
    assert.ok(report.checked >= 2, `only ${String(report.checked)} hints measured`);
    assert.deepEqual(report.failures, [], 'a column hint is below WCAG AA contrast');
    await page.context().close();
  });

  it('the check can fail: a hint painted too pale is reported', async () => {
    const page = await openBoard('1', 1000, 700);
    await page.evaluate(() => {
      const hint = document.querySelector<HTMLElement>('[data-testid="tracker-hint-rejected"]');
      if (hint === null) throw new Error('no Rejected hint');
      hint.style.color = '#c0c0c0';
    });
    const report = await hintContrast(page);
    assert.ok(
      report.failures.length > 0,
      `the pale hint was not flagged: ${JSON.stringify(report.failures)}`,
    );
    await page.context().close();
  });
});

/**
 * The Tracker's drop-downs draw the same arrow as Search (L-467). Only a real
 * engine can say whether `appearance: none` took, whether the drawn arrow is
 * the only one, whether a press on it still lands on the `<select>`, and
 * whether each drop-down is as tall as the text box on its screen, in whole
 * pixels. `?ollama=ready&results=1` gives the AI pickers more than one option,
 * so they are drawn at all.
 */
const TRACKER_AI = '?seen=1&entries=1&ollama=ready&results=1';

/** Tracker with the interviewing card open: its stage and both AI pickers. */
async function openInterviewingCard(viewport: { width: number; height: number }): Promise<Page> {
  const page = await open(TRACKER_AI, viewport);
  await goTo(page, 'tracker');
  await page.click('[data-testid="tracker-card-c"]');
  for (const id of ['detail-substage', 'detail-followup-provider', 'detail-interview-provider']) {
    await page.waitForSelector(`[data-testid="${id}"]`);
  }
  return page;
}

const DETAIL_SELECTS: readonly SelectPair[] = [
  ['detail-substage', 'detail-next-action'],
  ['detail-followup-provider', 'detail-next-action'],
  ['detail-interview-provider', 'detail-next-action'],
];

/** Search's "Bring it in": the paste form, with its "Read it with" picker. */
async function openPasteWithPicker(viewport: { width: number; height: number }): Promise<Page> {
  const page = await open(TRACKER_AI, viewport);
  await goTo(page, 'search');
  await page.click('[data-testid="search-bring-in"]');
  await page.waitForSelector('[data-testid="paste-job-provider"]');
  return page;
}

const NEW_FORM_SELECTS: readonly SelectPair[] = [
  ['new-status', 'new-location'],
  ['new-salary-period', 'new-salary-currency'],
];

describe('Tracker drop-downs draw the same arrow as Search (L-467)', () => {
  for (const viewport of [PHONE, { width: 768, height: 1024 }, { width: 1280, height: 800 }]) {
    const label = `${String(viewport.width)}×${String(viewport.height)}`;
    it(`at ${label} the card's, the paste form's and the new form's drop-downs draw one arrow, as tall as a text box`, async () => {
      const card = await openInterviewingCard(viewport);
      const detail = await trackerSelects(card, DETAIL_SELECTS);
      console.log(`Tracker card drop-downs at ${label}: ${JSON.stringify(detail)}`);
      assert.deepEqual(trackerSelectProblems(detail), []);
      await card.context().close();

      const paste = await openPasteWithPicker(viewport);
      const reader = await trackerSelects(paste, [['paste-job-provider', 'paste-job-url']]);
      console.log(`Paste form drop-down at ${label}: ${JSON.stringify(reader)}`);
      assert.deepEqual(trackerSelectProblems(reader), []);

      await paste.click('[data-testid="paste-job-manual"]');
      await paste.waitForSelector('[data-testid="new-application-form"]');
      const form = await trackerSelects(paste, NEW_FORM_SELECTS);
      console.log(`New application drop-downs at ${label}: ${JSON.stringify(form)}`);
      assert.deepEqual(trackerSelectProblems(form), []);
      await paste.context().close();
    });
  }

  it('"Pay period" that will not save draws the red edge, arrow and all', async () => {
    const page = await openPasteWithPicker({ width: 1280, height: 800 });
    await page.click('[data-testid="paste-job-manual"]');
    await page.waitForSelector('[data-testid="new-application-form"]');
    await page.fill('#new-title', 'Credit Risk Analyst');
    await page.fill('#new-company', 'Lloyds Banking Group');
    await page.fill('#new-salary-min', '45000');
    await page.selectOption('#new-salary-period', '');
    const edge = (id: string): Promise<string> =>
      page.evaluate((each) => getComputedStyle(document.getElementById(each)!).borderTopColor, id);
    const quiet = await edge('new-salary-period');
    assert.equal(quiet, await edge('new-status'));
    await page.click('[data-testid="new-application-form"] button[type="submit"]');
    await page.waitForSelector('#new-salary-period-error');
    const red = await edge('new-salary-period');
    console.log(`Pay period edge: ${quiet}, then ${red} once it will not save`);
    assert.notEqual(red, quiet);
    assert.deepEqual(trackerSelectProblems(await trackerSelects(page, NEW_FORM_SELECTS)), []);
    await page.context().close();
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: the browser look, a second arrow, an arrow that eats the press and a half-pixel box are reported', async () => {
    const page = await openInterviewingCard({ width: 1280, height: 800 });
    await page.evaluate(() => {
      const stage = document.getElementById('detail-substage');
      if (stage === null) throw new Error('no stage');
      stage.style.appearance = 'auto';
      const followUp = document.getElementById('detail-followup-provider');
      const mark = followUp?.parentElement?.querySelector<HTMLElement>('span[aria-hidden="true"]');
      if (mark === null || mark === undefined) throw new Error('no follow-up arrow');
      mark.style.pointerEvents = 'auto';
      mark.id = 'eats-the-press';
      followUp!.parentElement!.append(mark.cloneNode(true));
      document.getElementById('detail-interview-provider')!.style.height = '30.5px';
    });
    const problems = trackerSelectProblems(await trackerSelects(page, DETAIL_SELECTS));
    for (const expected of [
      "detail-substage draws the browser's own look",
      'detail-followup-provider draws 2 arrows',
      "a press on detail-followup-provider's arrow reaches eats-the-press",
      'detail-interview-provider is 30.5px tall, not a whole pixel',
      'detail-interview-provider is 30.5px tall, its text box',
    ]) {
      assert.ok(
        problems.some((line) => line.startsWith(expected)),
        `"${expected}" was not reported: ${JSON.stringify(problems)}`,
      );
    }
    await page.context().close();
  });
});
