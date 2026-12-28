/**
 * Rendered WebKit checks for Search.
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
  arrivalProblems,
  layoutSettled,
  openResults,
  openTypedSearch,
  openTypedSearchFolded,
  openWhereToLook,
  PHONE,
  sidewaysOverflow,
  SMALLEST_WINDOW,
  WHERE_FOLD,
} from './shared.ts';

useHarness();

/**
 * The Search button stays on screen on short windows (L-342).
 *
 * The form runs fields, then a tall "Where to look" box, then the submit row,
 * and the app's smallest window is 1000×700: the row used to fall below the
 * bottom edge, so a person saw neither the button nor why it was grey. It is
 * now sticky to the bottom of the scroll area from `md:` up, and in the form's
 * flow, so it sits in its natural place when there is room and scrolls away
 * with the form when the user scrolls on to the results.
 *
 * jsdom does no layout, so whether any of that is true is only knowable here.
 */
const SEARCH_AREA = '[data-testid="view-search"] .overflow-y-auto';

const SUBMIT_ROW = '[data-testid="search-submit-row"]';

const NARROWEST_STICKY = { width: 768, height: 700 };

/** What is wrong with what the user can see of the row. Empty means all is well. */
async function submitRowProblems(
  page: Page,
  parts: readonly string[] = ['search-submit', 'search-reason', 'search-get-reed-key'],
): Promise<string[]> {
  return page.evaluate(
    ({ areaSelector, ids }) => {
      const area = document.querySelector(areaSelector);
      if (area === null) return ['no scroll area'];
      const seen = area.getBoundingClientRect();
      return ids.flatMap((id) => {
        const part = document.querySelector(`[data-testid="${id}"]`);
        if (part === null) return [`${id}: not drawn`];
        const box = part.getBoundingClientRect();
        if (box.top < seen.top || box.bottom > seen.bottom) {
          return [
            `${id}: ${String(box.top)}–${String(box.bottom)} is outside the scroll area's ` +
              `${String(seen.top)}–${String(seen.bottom)}`,
          ];
        }
        const onTop = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return onTop !== null && part.contains(onTop) ? [] : [`${id}: something is on top of it`];
      });
    },
    { areaSelector: SEARCH_AREA, ids: parts },
  );
}

/** Open "More boards", then back to the top: pressing it scrolls it clear of the row. */
async function pressMoreBoards(page: Page): Promise<void> {
  await page.click('[data-testid="keyless-more"]');
  await page.waitForSelector('[data-testid="keyless-more"][aria-expanded="true"]');
  await scrollAreaTo(page, 0);
}

/**
 * The tallest form a real user reaches at the smallest window: a job-board key
 * saved, so the keyed boards show, and "More boards" open. The Search button
 * itself runs past the bottom of the window here if nothing holds it up.
 */
async function openTallestSearch(viewport: { width: number; height: number }): Promise<Page> {
  const page = await openTypedSearch(viewport, '?seen=1&results=1');
  await pressMoreBoards(page);
  return page;
}

/**
 * The same form with nothing ticked, so the reason shows too. At the narrowest
 * sticky width the ticks wrap, and the row really does cover the last of them.
 */
async function openTicksUnderTheRow(): Promise<Page> {
  const page = await openTallestSearch(NARROWEST_STICKY);
  const ticked = page.locator('[data-testid="search-where"] input:checked');
  while ((await ticked.count()) > 0) await ticked.first().uncheck();
  await page.waitForSelector('[data-testid="search-reason"]');
  await scrollAreaTo(page, 0);
  return page;
}

/** The row's top where it is, and where it would be if it were not sticky. */
async function rowAgainstFlow(page: Page): Promise<{ top: number; inFlow: number }> {
  return page.evaluate((selector) => {
    const row = document.querySelector<HTMLElement>(selector);
    if (row === null) throw new Error('no submit row');
    const top = row.getBoundingClientRect().top;
    row.style.position = 'static';
    const inFlow = row.getBoundingClientRect().top;
    row.style.position = '';
    return { top, inFlow };
  }, SUBMIT_ROW);
}

async function scrollAreaTo(page: Page, top: number): Promise<void> {
  await page.evaluate(
    ({ selector, to }) => {
      const area = document.querySelector(selector);
      if (area === null) throw new Error('no scroll area');
      area.scrollTop = to;
    },
    { selector: SEARCH_AREA, to: top },
  );
}

/** Focus each control in "Where to look" in turn; report any the row then hides. */
async function focusedControlsUnderTheRow(page: Page): Promise<string[]> {
  return page.evaluate(
    async ({ areaSelector, rowSelector }) => {
      const area = document.querySelector(areaSelector);
      const row = document.querySelector(rowSelector);
      const controls = [
        ...document.querySelectorAll<HTMLElement>(
          '[data-testid="search-where"] :is(input, button, [tabindex="0"])',
        ),
      ];
      if (area === null || row === null || controls.length === 0) return ['nothing to measure'];
      const problems: string[] = [];
      for (const control of controls) {
        // From the top each time: the hardest start, and what a click on the field does.
        (document.activeElement as HTMLElement | null)?.blur();
        area.scrollTop = 0;
        control.focus();
        // WebKit brings a focused box into view in a later frame, not during `focus()`.
        await new Promise((done) => requestAnimationFrame(done));
        await new Promise((done) => requestAnimationFrame(done));
        const name = control.dataset.testid ?? '?';
        const over = control.getBoundingClientRect().bottom - row.getBoundingClientRect().top;
        if (document.activeElement !== control) problems.push(`${name}: did not take focus`);
        else if (over > 0) problems.push(`${name}: ${String(over)}px under the row`);
      }
      return problems;
    },
    { areaSelector: SEARCH_AREA, rowSelector: SUBMIT_ROW },
  );
}

/** Focus the last tick in "Where to look", from wherever the area is now. */
async function lastTickFocused(page: Page): Promise<{
  tick: string | undefined;
  focused: boolean;
  overBeforeFocus: number;
  tickBottom: number;
  rowTop: number;
}> {
  return page.evaluate(async (selector) => {
    const ticks = document.querySelectorAll<HTMLElement>('[data-testid="search-where"] input');
    const tick = ticks[ticks.length - 1];
    const row = document.querySelector(selector);
    if (tick === undefined || row === null) throw new Error('no tick or row');
    const overBeforeFocus = tick.getBoundingClientRect().bottom - row.getBoundingClientRect().top;
    tick.focus();
    // WebKit brings a focused box into view in a later frame, not during `focus()`.
    await new Promise((done) => requestAnimationFrame(done));
    await new Promise((done) => requestAnimationFrame(done));
    return {
      tick: tick.dataset.testid,
      focused: document.activeElement === tick,
      overBeforeFocus,
      tickBottom: tick.getBoundingClientRect().bottom,
      rowTop: row.getBoundingClientRect().top,
    };
  }, SUBMIT_ROW);
}

describe('the Search button stays on screen on short windows (L-342)', () => {
  // HAPPY — the owner's report, at the smallest window and the default one.
  for (const viewport of [SMALLEST_WINDOW, { width: 1280, height: 800 }]) {
    const size = `${String(viewport.width)}×${String(viewport.height)}`;

    it(`the button, its reason and the fix are on screen at ${size}, unscrolled`, async () => {
      const page = await openTypedSearch(viewport);
      const scrollTop = await page.evaluate(
        (selector) => document.querySelector(selector)?.scrollTop ?? -1,
        SEARCH_AREA,
      );
      assert.equal(scrollTop, 0, 'the area was scrolled before measuring');
      assert.deepEqual(await submitRowProblems(page), []);
      await page.context().close();
    });
  }

  // The typed form above fits 1000×700 by 2px with nothing holding the row up. So
  // the two forms that do NOT fit, both a click away at the smallest window.
  it('with "More boards" open the reason and the fix are on screen at 1000×700', async () => {
    const page = await openTypedSearch(SMALLEST_WINDOW);
    await pressMoreBoards(page);
    assert.deepEqual(await submitRowProblems(page), []);
    await page.context().close();
  });

  it('with a key saved and "More boards" open the button is on screen at 1000×700', async () => {
    const page = await openTallestSearch(SMALLEST_WINDOW);
    assert.deepEqual(await submitRowProblems(page, ['search-submit']), []);
    await page.context().close();
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: without the sticky position the row is reported', async () => {
    const page = await openTallestSearch(SMALLEST_WINDOW);
    await page.evaluate((selector) => {
      const row = document.querySelector<HTMLElement>(selector);
      if (row !== null) row.style.position = 'static';
    }, SUBMIT_ROW);
    const report = await submitRowProblems(page, ['search-submit']);
    assert.ok(
      report.some((line) => line.startsWith('search-submit')),
      `the button below the window was not flagged: ${JSON.stringify(report)}`,
    );
    await page.context().close();
  });

  // TRAP — a sticky `bottom-0` stops at the scroll area's PADDING edge, which
  // would leave a 20px strip of the form showing below the row.
  it('nothing shows through below the row, and its background is the page behind it', async () => {
    const page = await openTallestSearch(SMALLEST_WINDOW);
    const seen = await page.evaluate(
      ({ areaSelector, rowSelector }) => {
        const area = document.querySelector(areaSelector);
        const row = document.querySelector(rowSelector);
        if (area === null || row === null) throw new Error('no area or row');
        const areaBox = area.getBoundingClientRect();
        const rowBox = row.getBoundingClientRect();
        const atBottomEdge = document.elementFromPoint(rowBox.left + 4, areaBox.bottom - 1);
        let behind: Element | null = area;
        let painted = 'none';
        while (behind !== null && painted === 'none') {
          const colour = getComputedStyle(behind).backgroundColor;
          if (colour !== 'rgba(0, 0, 0, 0)' && colour !== 'transparent') painted = colour;
          behind = behind.parentElement;
        }
        return {
          gap: areaBox.bottom - rowBox.bottom,
          rowHeight: rowBox.height,
          edgeIsRow: atBottomEdge !== null && row.contains(atBottomEdge),
          rowColour: getComputedStyle(row).backgroundColor,
          painted,
        };
      },
      { areaSelector: SEARCH_AREA, rowSelector: SUBMIT_ROW },
    );
    console.log(`stuck row at 1000×700: ${JSON.stringify(seen)}`);
    assert.ok(Math.abs(seen.gap) < 0.5, `${String(seen.gap)}px between the row and the edge`);
    assert.ok(seen.edgeIsRow, 'the last pixel of the scroll area is not the row');
    assert.equal(seen.rowColour, seen.painted);
    await page.context().close();
  });

  // TRAP — the row's background spans the column, and adds no sideways scroll.
  it('the row is as wide as the column and adds no sideways scroll at 1000×700', async () => {
    const page = await openTypedSearch(SMALLEST_WINDOW);
    const edges = await page.evaluate((selector) => {
      const row = document.querySelector(selector)?.getBoundingClientRect();
      const column = document.querySelector('[data-content-column]')?.getBoundingClientRect();
      return { row: [row?.left, row?.right], column: [column?.left, column?.right] };
    }, SUBMIT_ROW);
    assert.deepEqual(edges.row, edges.column);
    assert.deepEqual(await sidewaysOverflow(page), []);
    await page.context().close();
  });

  // BOUNDARY — a tall window: its natural place, with the spacing it always had.
  it('on a tall window the row sits in its natural place, with the same gaps', async () => {
    const page = await openTypedSearch({ width: 1280, height: 1400 });
    const { top, inFlow } = await rowAgainstFlow(page);
    console.log(`row on a tall window: at ${String(top)}, in flow ${String(inFlow)}`);
    assert.equal(top, inFlow);
    const gaps = await page.evaluate(() => {
      const box = (id: string): DOMRect => {
        const part = document.querySelector(`[data-testid="${id}"]`);
        if (part === null) throw new Error(`no ${id}`);
        return part.getBoundingClientRect();
      };
      // The line of buttons: since L-433 one row holds them all, reasons under it.
      const buttons = document.querySelector('[data-testid="search-submit-row"] > div');
      if (buttons === null) throw new Error('no line of buttons');
      const line = buttons.getBoundingClientRect();
      return {
        above: line.top - box('search-where').bottom,
        reasons: box('search-reason-area').top - line.bottom,
      };
    });
    // `mt-4`, as it was before the row had a background to paint; `mt-2` to the reasons.
    assert.deepEqual(gaps, { above: 16, reasons: 8 });
    await page.context().close();
  });

  // BOUNDARY — no jump: scrolled to the end, the row is exactly where it belongs.
  it('scrolled on at 1000×700, the row is back in its natural place', async () => {
    const page = await openTypedSearch(SMALLEST_WINDOW);
    await scrollAreaTo(page, 100_000);
    const { top, inFlow } = await rowAgainstFlow(page);
    assert.equal(top, inFlow);
    await page.context().close();
  });

  // BOUNDARY — phones: an on-screen keyboard plus a tall wrapped row would cover
  // the fields, so below `md:` nothing changes at all.
  for (const width of [375, 767]) {
    it(`at ${String(width)}px the row is not sticky and its spacing is unchanged`, async () => {
      const page = await openTypedSearch({ width, height: 700 });
      const seen = await page.evaluate((selector) => {
        const row = document.querySelector(selector);
        if (row === null) throw new Error('no submit row');
        const style = getComputedStyle(row);
        return {
          position: style.position,
          marginTop: style.marginTop,
          marginBottom: style.marginBottom,
          paddingTop: style.paddingTop,
          paddingBottom: style.paddingBottom,
          background: style.backgroundColor,
        };
      }, SUBMIT_ROW);
      assert.deepEqual(seen, {
        position: 'static',
        marginTop: '16px',
        marginBottom: '0px',
        paddingTop: '0px',
        paddingBottom: '0px',
        background: 'rgba(0, 0, 0, 0)',
      });
      await page.context().close();
    });
  }

  it('from exactly the md: width up, the row is sticky', async () => {
    const page = await openTypedSearch(NARROWEST_STICKY);
    const position = await page.evaluate((selector) => {
      const row = document.querySelector(selector);
      return row === null ? 'no row' : getComputedStyle(row).position;
    }, SUBMIT_ROW);
    assert.equal(position, 'sticky');
    await page.context().close();
  });

  // TRAP — WCAG 2.4.11, Focus Not Obscured. Every control in "Where to look" is
  // above the pinned row when it has focus. The row is at its tallest with the
  // grey reason and the fix button, and tallest of all where it wraps the most.
  for (const viewport of [SMALLEST_WINDOW, NARROWEST_STICKY]) {
    const size = `${String(viewport.width)}×${String(viewport.height)}`;

    it(`a focused control in "Where to look" is clear of the tallest row at ${size}`, async () => {
      const page = await openTypedSearch(viewport);
      await pressMoreBoards(page);
      assert.deepEqual(await focusedControlsUnderTheRow(page), []);
      await page.context().close();
    });
  }

  it('the last tick, focused at 1000×700, is clear of the row', async () => {
    const page = await openTypedSearch(SMALLEST_WINDOW);
    await pressMoreBoards(page);
    const seen = await lastTickFocused(page);
    console.log(`last tick focused at 1000×700: ${JSON.stringify(seen)}`);
    assert.ok(seen.focused, 'the last tick did not take focus');
    assert.ok(seen.tickBottom <= seen.rowTop, JSON.stringify(seen));
    await page.context().close();
  });

  // At 1000×700 the last tick happens to clear the row by itself. Here it does
  // not, so this is the case that shows the scroll padding doing the work.
  it('a tick really under the row is moved clear of it when focused', async () => {
    const page = await openTicksUnderTheRow();
    const seen = await lastTickFocused(page);
    console.log(`last tick focused under the row: ${JSON.stringify(seen)}`);
    assert.ok(seen.focused, 'the last tick did not take focus');
    assert.ok(seen.overBeforeFocus > 0, `it was not under the row: ${JSON.stringify(seen)}`);
    assert.ok(seen.tickBottom <= seen.rowTop, JSON.stringify(seen));
    await page.context().close();
  });

  it('the check can fail: with no scroll padding a focused tick is reported', async () => {
    const page = await openTicksUnderTheRow();
    await page.evaluate((selector) => {
      const area = document.querySelector<HTMLElement>(selector);
      if (area !== null) area.style.scrollPaddingBottom = '0px';
    }, SEARCH_AREA);
    const report = await focusedControlsUnderTheRow(page);
    assert.ok(
      report.some((line) => line.includes('under the row')),
      `a tick under the row was not flagged: ${JSON.stringify(report)}`,
    );
    await page.context().close();
  });

  // The scroll padding puts the pinned row inside the zone the browser scrolls
  // things out of, so moving focus to Search from code threw the form 300px up.
  it('pressing the fix in the pinned row does not scroll the form', async () => {
    const page = await openTypedSearch(SMALLEST_WINDOW);
    // A German search: a UK search that names a place has no feed to tick (L-419).
    await page.selectOption('[data-testid="search-country"]', 'de');
    await page.fill('[data-testid="search-location"]', 'Berlin');
    await page.uncheck('[data-testid="keyless-source-arbeitnow"]');
    const fix = page.locator('[data-testid="search-tick-feeds"]');
    await fix.waitFor();
    await scrollAreaTo(page, 0);
    const box = await fix.boundingBox();
    assert.ok(box !== null, 'no fix button');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.locator('[data-testid="search-submit"]:focus').waitFor();
    const scrollTop = await page.evaluate(async (selector) => {
      await new Promise((done) => requestAnimationFrame(done));
      await new Promise((done) => requestAnimationFrame(done));
      return document.querySelector(selector)?.scrollTop ?? -1;
    }, SEARCH_AREA);
    assert.equal(scrollTop, 0);
    assert.deepEqual(await submitRowProblems(page, ['search-submit']), []);
    await page.context().close();
  });

  // TRAP — z-order, both ways: above the ticks, below the hints.
  it('the row paints above the ticks it covers', async () => {
    const page = await openTicksUnderTheRow();
    const report = await page.evaluate(
      ({ areaSelector, rowSelector }) => {
        const area = document.querySelector(areaSelector);
        const row = document.querySelector(rowSelector);
        const ticks = document.querySelectorAll('[data-testid="search-where"] input');
        const tick = ticks[ticks.length - 1];
        if (area === null || row === null || tick === undefined)
          throw new Error('nothing to measure');
        // Scroll the last tick into the middle of the row, which stays pinned.
        const middleOf = (box: DOMRect): number => box.top + box.height / 2;
        area.scrollTop +=
          middleOf(tick.getBoundingClientRect()) - middleOf(row.getBoundingClientRect());
        const tickBox = tick.getBoundingClientRect();
        const rowBox = row.getBoundingClientRect();
        const hit = document.elementFromPoint(tickBox.left + tickBox.width / 2, middleOf(tickBox));
        return {
          tickInsideRow: middleOf(tickBox) > rowBox.top && middleOf(tickBox) < rowBox.bottom,
          topmostIsRow: hit !== null && row.contains(hit),
        };
      },
      { areaSelector: SEARCH_AREA, rowSelector: SUBMIT_ROW },
    );
    console.log(`a tick under the row: ${JSON.stringify(report)}`);
    assert.deepEqual(report, { tickInsideRow: true, topmostIsRow: true });
    await page.context().close();
  });

  it('a hint paints above the row', async () => {
    const page = await openTypedSearch(SMALLEST_WINDOW);
    await page.locator('[data-testid="search-where"] input').last().focus();
    await page.waitForSelector('[data-testid="hint"]:visible');
    const onTop = await page.evaluate((selector) => {
      const row = document.querySelector(selector);
      const tip = document.querySelector<HTMLElement>('[data-testid="hint"]:not([hidden])');
      if (row === null || tip === null) throw new Error('no row or hint');
      // A tip takes no pointer events, so `elementFromPoint` would look through
      // it. Give it some, and put it over the row, to ask the stacking order.
      const box = row.getBoundingClientRect();
      tip.style.pointerEvents = 'auto';
      tip.style.top = `${String(box.top)}px`;
      tip.style.left = `${String(box.left)}px`;
      const tipBox = tip.getBoundingClientRect();
      return document.elementFromPoint(tipBox.left + 2, tipBox.top + 2) === tip;
    }, SUBMIT_ROW);
    assert.ok(onTop, 'the hint paints below the row');
    await page.context().close();
  });

  // TRAP — results: the row must never float over them.
  it('after a search, the row never covers a result and scrolls away with the form', async () => {
    const page = await openTypedSearch(SMALLEST_WINDOW, '?seen=1&results=1');
    await page.locator('[data-testid="search-submit"]:not([disabled])').click();
    await page.getByText('Project Coordinator 11').first().waitFor();
    const report = await page.evaluate(
      async ({ areaSelector, rowSelector }) => {
        const area = document.querySelector(areaSelector);
        const row = document.querySelector(rowSelector);
        if (area === null || row === null) throw new Error('no area or row');
        const first = document.querySelector('[data-testid="search-results"]');
        if (first === null) throw new Error('no results drawn');
        const overlaps: number[] = [];
        const range = area.scrollHeight - area.clientHeight;
        for (let top = 0; top <= range; top += 40) {
          area.scrollTop = top;
          await new Promise((done) => requestAnimationFrame(done));
          const rowBox = row.getBoundingClientRect();
          const resultsBox = first.getBoundingClientRect();
          if (resultsBox.top < rowBox.bottom && resultsBox.bottom > rowBox.top) overlaps.push(top);
        }
        area.scrollTop = range;
        await new Promise((done) => requestAnimationFrame(done));
        return {
          overlaps,
          range,
          rowBottom: row.getBoundingClientRect().bottom,
          areaTop: area.getBoundingClientRect().top,
        };
      },
      { areaSelector: SEARCH_AREA, rowSelector: SUBMIT_ROW },
    );
    console.log(`results: ${JSON.stringify(report)}`);
    assert.ok(report.range > 0, 'the results did not make the area scroll');
    assert.deepEqual(report.overlaps, [], 'the row covered a result at these scroll positions');
    assert.ok(report.rowBottom < report.areaTop, 'the row did not scroll away');
    await page.context().close();
  });
});

/**
 * Search has ONE action row (L-433): Search, "Also open", a divider, "Save this
 * search" and "Found one? Bring it in", with any reason on a line under the
 * buttons inside the same sticky box. jsdom draws no layout, so whether that
 * line is really on screen, and whether the row wraps on a phone, is only
 * knowable here.
 */
const ROW_BUTTONS = ['search-submit', 'search-open-boards', 'saved-search-open', 'search-bring-in'];

const ROW_REASONS = ['search-reason', 'search-open-boards-reason'];

/** The tallest form at 1000×700 with every tick off, so both buttons are grey. */
async function openTallestBothGrey(): Promise<Page> {
  const page = await openTallestSearch(SMALLEST_WINDOW);
  const ticked = page.locator('[data-testid="search-where"] input:checked');
  while ((await ticked.count()) > 0) await ticked.first().uncheck();
  await page.waitForSelector('[data-testid="search-reason"]');
  await page.waitForSelector('[data-testid="search-open-boards-reason"]');
  await scrollAreaTo(page, 0);
  return page;
}

/**
 * How many lines the buttons take. By centre line, not top: the secondary
 * button has a border, so it is 2px taller and starts 1px higher on the same line.
 */
function lineCountScript(ids: readonly string[]): number {
  const centres = ids
    .map((id) => document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect())
    .map((box) => (box === undefined ? -1 : box.top + box.height / 2))
    .sort((a, b) => a - b);
  return centres.filter((centre, i) => i === 0 || centre - (centres[i - 1] ?? 0) > 4).length;
}

/** What is wrong with the row on a phone. Empty means all is well. */
async function phoneRowProblems(page: Page, mustWrap: boolean): Promise<string[]> {
  const lines = await page.evaluate(lineCountScript, ROW_BUTTONS);
  const problems = await page.evaluate((ids) => {
    const row = document.querySelector('[data-testid="search-submit-row"]');
    const column = document.querySelector('[data-content-column]')?.getBoundingClientRect();
    if (row === null || column === undefined) return ['no row or column'];
    const found: string[] = [];
    for (const id of ids) {
      const box = document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect();
      if (box === undefined) {
        found.push(`${id}: not drawn`);
        continue;
      }
      if (box.height < 44) found.push(`${id}: ${String(box.height)}px tall`);
      if (box.left < column.left || box.right > column.right) {
        found.push(`${id}: ${String(box.left)}–${String(box.right)} is outside the column`);
      }
    }
    const divider = document.querySelector('[data-testid="search-row-divider"]');
    if (divider !== null && getComputedStyle(divider).display !== 'none') {
      found.push('the divider is drawn');
    }
    return found;
  }, ROW_BUTTONS);
  const unwrapped = mustWrap && lines < 2 ? ['the row did not wrap'] : [];
  return [...problems, ...unwrapped, ...(await sidewaysOverflow(page))];
}

describe('Search has one action row (L-433)', () => {
  // HAPPY — the tallest form at the smallest window, both buttons grey.
  it('at 1000×700, tallest form, every button and both reasons are wholly on screen, nothing on top', async () => {
    const page = await openTallestBothGrey();
    assert.deepEqual(await submitRowProblems(page, [...ROW_BUTTONS, ...ROW_REASONS]), []);
    await page.context().close();
  });

  // TRAP — the row is taller since L-433 (both reasons are in it), so the scroll
  // padding that keeps a focused tick clear of it (L-342) must still cover it.
  // At 768px the buttons and the reasons wrap, so the row is tallest there.
  for (const viewport of [SMALLEST_WINDOW, NARROWEST_STICKY]) {
    const size = `${String(viewport.width)}×${String(viewport.height)}`;

    it(`at ${size} the tallest row, Reed fix and both reasons showing, fits in the 256px scroll padding`, async () => {
      const page = await openTypedSearch(viewport);
      await pressMoreBoards(page);
      await page.waitForSelector('[data-testid="search-open-boards-reason"]');
      const seen = await page.evaluate(
        ({ areaSelector, rowSelector }) => {
          const area = document.querySelector(areaSelector);
          const row = document.querySelector(rowSelector);
          if (area === null || row === null) throw new Error('no area or row');
          return {
            row: row.getBoundingClientRect().height,
            padding: parseFloat(getComputedStyle(area).scrollPaddingBottom),
          };
        },
        { areaSelector: SEARCH_AREA, rowSelector: SUBMIT_ROW },
      );
      console.log(`tallest row at ${size}: ${JSON.stringify(seen)}`);
      assert.equal(seen.padding, 256);
      assert.ok(seen.row <= seen.padding, JSON.stringify(seen));
      await page.context().close();
    });
  }

  it('at 1000×700 the four buttons share one line, and the divider is drawn between them', async () => {
    const page = await openTypedSearch(SMALLEST_WINDOW);
    const lines = await page.evaluate(lineCountScript, ROW_BUTTONS);
    const divider = await page.evaluate(() => {
      const box = document
        .querySelector('[data-testid="search-row-divider"]')
        ?.getBoundingClientRect();
      return [box?.width, box?.height];
    });
    assert.deepEqual({ lines, divider }, { lines: 1, divider: [1, 20] });
    await page.context().close();
  });

  // BOUNDARY — phones: every button is a thumb target inside the column, no divider.
  // At 375px the four cannot share a line, so the row wraps; at 767px they fit.
  for (const [width, mustWrap] of [
    [375, true],
    [767, false],
  ] as const) {
    it(`at ${String(width)}px nothing spills over or scrolls sideways, every button is 44px+, no divider${mustWrap ? ', and the row wraps' : ''}`, async () => {
      const page = await openTypedSearch({ width, height: 700 });
      assert.deepEqual(await phoneRowProblems(page, mustWrap), []);
      await page.context().close();
    });
  }

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a reason pushed out of the sticky box is reported', async () => {
    const page = await openTallestBothGrey();
    await page.evaluate(() => {
      // The L-335 bug: the reason drawn below the row, past the bottom of the window.
      const line = document.querySelector('[data-testid="search-reason-area"]');
      document.querySelector('[data-testid="search-saved"]')?.after(line ?? '');
    });
    const report = await submitRowProblems(page, ROW_REASONS);
    assert.ok(
      report.some((line) => line.startsWith('search-open-boards-reason')),
      `a reason below the window was not flagged: ${JSON.stringify(report)}`,
    );
    await page.context().close();
  });

  it('the check can fail: a short button, a dangling divider and an unwrapped row are reported', async () => {
    const page = await openTypedSearch({ width: 375, height: 700 });
    await page.evaluate(() => {
      const bring = document.querySelector<HTMLElement>('[data-testid="search-bring-in"]');
      if (bring !== null) bring.style.minHeight = '0';
      const divider = document.querySelector<HTMLElement>('[data-testid="search-row-divider"]');
      if (divider !== null) divider.style.display = 'block';
      const buttons = document.querySelector<HTMLElement>(
        '[data-testid="search-submit-row"] > div',
      );
      if (buttons !== null) buttons.style.flexWrap = 'nowrap';
    });
    const report = await phoneRowProblems(page, true);
    for (const expected of ['search-bring-in: ', 'the divider is drawn', 'the row did not wrap']) {
      assert.ok(
        report.some((line) => line.startsWith(expected)),
        `"${expected}" was not flagged: ${JSON.stringify(report)}`,
      );
    }
    await page.context().close();
  });
});

/** Search, then the new button, then wait for Tracker's paste pane. */
async function bringJobIn(viewport: { width: number; height: number }): Promise<Page> {
  const page = await open('?seen=1', viewport);
  await goTo(page, 'search');
  await page.click('[data-testid="search-bring-in"]');
  await page.locator('[data-testid="nav-tracker"][aria-current="page"]:visible').waitFor();
  await page.waitForSelector('[data-testid="paste-job-form"]');
  return page;
}

/** The new button's height, and anything that scrolls sideways. */
async function bringInProblems(page: Page, minHeight: number): Promise<string[]> {
  const height = await page.evaluate(
    () =>
      document.querySelector('[data-testid="search-bring-in"]')?.getBoundingClientRect().height ??
      0,
  );
  const short = height < minHeight ? [`the button is ${String(height)}px tall`] : [];
  return [...short, ...(await sidewaysOverflow(page))];
}

describe('"Found one? Bring it in" opens the paste pane, cursor in the link box (L-324)', () => {
  it("at 375px, after 'Found one? Bring it in', the paste pane covers the window and the link box has focus", async () => {
    const page = await bringJobIn(PHONE);
    assert.deepEqual(await arrivalProblems(page, true), []);
    await page.context().close();
  });

  it('at 1000×700 the pane opens beside the board and the link box has focus', async () => {
    const page = await bringJobIn(SMALLEST_WINDOW);
    assert.deepEqual(await arrivalProblems(page, false), []);
    await page.context().close();
  });

  it('the new line adds no sideways scroll at 1000×700, and the button is at least 44px tall at 375px', async () => {
    for (const [viewport, minHeight] of [
      [SMALLEST_WINDOW, 0],
      [PHONE, 44],
    ] as const) {
      const page = await open('?seen=1', viewport);
      await goTo(page, 'search');
      await page.waitForSelector('[data-testid="search-bring-in"]');
      assert.deepEqual(await bringInProblems(page, minHeight), [], `${String(viewport.width)}px`);
      await page.context().close();
    }
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a pane short of the window, focus elsewhere and a short button are reported', async () => {
    const page = await bringJobIn(PHONE);
    await page.evaluate(() => {
      const pane = document.querySelector<HTMLElement>('[data-testid="detail-pane"]');
      if (pane !== null) pane.style.width = '200px';
      document.querySelector<HTMLElement>('[data-testid="detail-pane-close"]')?.focus();
    });
    const report = await arrivalProblems(page, true);
    assert.ok(
      report.some((line) => line.startsWith('focus is on detail-pane-close')),
      `focus away from the link box was not flagged: ${JSON.stringify(report)}`,
    );
    assert.ok(
      report.some((line) => line.startsWith('pane is')),
      `a pane short of the window was not flagged: ${JSON.stringify(report)}`,
    );
    await page.context().close();

    const search = await open('?seen=1', PHONE);
    await goTo(search, 'search');
    await search.evaluate(() => {
      const button = document.querySelector<HTMLElement>('[data-testid="search-bring-in"]');
      if (button !== null) button.style.minHeight = '0';
    });
    const short = await bringInProblems(search, 44);
    assert.ok(
      short.some((line) => line.startsWith('the button is')),
      `a short button was not flagged: ${JSON.stringify(short)}`,
    );
    await search.context().close();
  });
});

/**
 * "Where to look" folds (L-398).
 *
 * Closed, the box is one summary line, so at the smallest window the fields,
 * Search with its reason and fix, and the top of the results area fit without
 * a scroll, and the pinned row (L-342) has nothing to do. jsdom draws a closed
 * fold's content and lets it be focused, clicked and tabbed into, so whether
 * the fold really keeps its content out of reach is only knowable here.
 */

/** What of the results area's top is not on screen. Empty means all is well. */
async function resultsTopProblems(page: Page): Promise<string[]> {
  return page.evaluate((areaSelector) => {
    const area = document.querySelector(areaSelector);
    const header = document.querySelector('[data-testid="search-results-header"]');
    const empty = document.querySelector('[data-testid="search-empty"]');
    if (area === null || header === null || empty === null) return ['nothing to measure'];
    const seen = area.getBoundingClientRect();
    const top = header.getBoundingClientRect();
    const box = empty.getBoundingClientRect();
    // The results header whole, and the top edge of the box the results go in.
    return top.top >= seen.top && top.bottom <= seen.bottom && box.top + 8 <= seen.bottom
      ? []
      : [
          `the results area starts at ${String(top.top)}, its box at ${String(box.top)}, ` +
            `the scroll area ends at ${String(seen.bottom)}`,
        ];
  }, SEARCH_AREA);
}

/** The summary line's height. */
async function summaryHeight(page: Page): Promise<number> {
  return page.evaluate(
    (fold) => document.querySelector(`${fold} > summary`)?.getBoundingClientRect().height ?? 0,
    WHERE_FOLD,
  );
}

/** Every element Tab lands on, from the first field until focus leaves the form. */
async function tabStops(page: Page): Promise<{ inside: string[]; summary: boolean }> {
  await page.focus('[data-testid="search-keywords"]');
  const inside: string[] = [];
  let summary = false;
  for (let presses = 0; presses < 60; presses += 1) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate((fold) => {
      const active = document.activeElement;
      const where = document.querySelector(fold);
      return {
        inForm: active?.closest('[data-testid="search-form"]') !== null,
        isSummary: active === where?.querySelector(':scope > summary'),
        insideFold: where !== null && active !== null && where.contains(active),
        name: active?.getAttribute('data-testid') ?? active?.tagName ?? '?',
      };
    }, WHERE_FOLD);
    if (!stop.inForm) break;
    if (stop.isSummary) summary = true;
    else if (stop.insideFold) inside.push(stop.name);
  }
  return { inside, summary };
}

describe('"Where to look" folds, and the form fits the smallest window (L-398)', () => {
  it('at 1000×700, folded: Search, its reason and the fix, and the top of the results area are on screen unscrolled', async () => {
    const page = await openTypedSearchFolded(SMALLEST_WINDOW);
    const seen = await page.evaluate(
      ({ areaSelector, fold }) => ({
        scrollTop: document.querySelector(areaSelector)?.scrollTop ?? -1,
        open: (document.querySelector(fold) as HTMLDetailsElement | null)?.open ?? null,
        resultsTop: document.querySelector('[data-testid="search-empty"]')?.getBoundingClientRect()
          .top,
      }),
      { areaSelector: SEARCH_AREA, fold: WHERE_FOLD },
    );
    console.log(`folded at 1000×700: ${JSON.stringify(seen)}`);
    assert.equal(seen.scrollTop, 0, 'the area was scrolled before measuring');
    assert.equal(seen.open, false, 'the fold was not closed on arrival');
    assert.deepEqual(await submitRowProblems(page), []);
    assert.deepEqual(await resultsTopProblems(page), []);
    await page.context().close();
  });

  it('folded at 1000×700, the button sits in its natural place (the pin is not needed)', async () => {
    const page = await openTypedSearchFolded(SMALLEST_WINDOW);
    const { top, inFlow } = await rowAgainstFlow(page);
    console.log(`row, folded at 1000×700: at ${String(top)}, in flow ${String(inFlow)}`);
    assert.equal(top, inFlow);
    await page.context().close();
  });

  it('the summary line is at least 44px tall, in whole pixels, at 375px and at 1000×700', async () => {
    for (const viewport of [PHONE, SMALLEST_WINDOW]) {
      const page = await openTypedSearchFolded(viewport);
      const height = await summaryHeight(page);
      console.log(`summary line at ${String(viewport.width)}px: ${String(height)}px`);
      assert.ok(height >= 44, `${String(viewport.width)}px: ${String(height)}px tall`);
      assert.ok(Number.isInteger(height), `${String(viewport.width)}px: ${String(height)}px`);
      await page.context().close();
    }
  });

  it('at 375px, with everything ticked, the summary wraps and adds no sideways scroll', async () => {
    const page = await openTypedSearchFolded(PHONE, '?seen=1&results=1');
    await openWhereToLook(page);
    await page.click('[data-testid="keyless-more"]');
    const unticked = page.locator(`${WHERE_FOLD} input:not(:checked)`);
    while ((await unticked.count()) > 0) await unticked.first().check();
    await page.click(`${WHERE_FOLD} > summary`);
    await page.waitForSelector(`${WHERE_FOLD}:not([open])`);
    const text = await page.locator('[data-testid="search-where-summary"]').textContent();
    const height = await summaryHeight(page);
    console.log(`summary line, all ticked at 375px: ${String(height)}px — ${String(text)}`);
    assert.match(text ?? '', /^Adzuna · Reed · Arbeitnow · \d+ job boards ticked$/);
    assert.ok(height >= 44, `${String(height)}px tall`);
    assert.ok(height <= 68, `${String(height)}px tall: more than two lines`);
    assert.deepEqual(await sidewaysOverflow(page), []);
    await page.context().close();
  });

  it('a click on the summary opens it, and Space and Enter work; the first tick inside is then visible', async () => {
    const page = await openTypedSearchFolded(SMALLEST_WINDOW);
    const firstTick = page.locator(`${WHERE_FOLD} input`).first();
    const isOpen = (): Promise<boolean> =>
      page.evaluate(
        (fold) => (document.querySelector(fold) as HTMLDetailsElement | null)?.open ?? false,
        WHERE_FOLD,
      );
    assert.equal(await firstTick.isVisible(), false, 'a tick shows while the fold is closed');

    await page.click(`${WHERE_FOLD} > summary`);
    await page.locator(`${WHERE_FOLD} input:visible`).first().waitFor();
    assert.equal(await isOpen(), true);
    await page.click(`${WHERE_FOLD} > summary`);
    await firstTick.waitFor({ state: 'hidden' });

    await page.focus(`${WHERE_FOLD} > summary`);
    await page.keyboard.press(' ');
    await page.locator(`${WHERE_FOLD} input:visible`).first().waitFor();
    assert.equal(await isOpen(), true, 'Space did not open it');
    await page.keyboard.press(' ');
    await firstTick.waitFor({ state: 'hidden' });

    await page.keyboard.press('Enter');
    await page.locator(`${WHERE_FOLD} input:visible`).first().waitFor();
    assert.equal(await isOpen(), true, 'Enter did not open it');
    await page.context().close();
  });

  it('closed, nothing inside the fold can be reached by Tab; open, its ticks can', async () => {
    const page = await openTypedSearchFolded(SMALLEST_WINDOW);
    const closed = await tabStops(page);
    console.log(`Tab stops, closed: ${JSON.stringify(closed)}`);
    assert.deepEqual(closed, { inside: [], summary: true });

    // The same walk with the fold open does land inside: the walk can see ticks.
    await openWhereToLook(page);
    const opened = await tabStops(page);
    assert.ok(opened.inside.includes('keyless-source-arbeitnow'), JSON.stringify(opened));
    await page.context().close();
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a tall block pushed into the form is flagged', async () => {
    const page = await openTypedSearchFolded(SMALLEST_WINDOW);
    await page.evaluate((row) => {
      const block = document.createElement('div');
      block.style.height = '400px';
      document.querySelector(row)?.before(block);
    }, SUBMIT_ROW);
    const report = await resultsTopProblems(page);
    assert.ok(
      report.some((line) => line.startsWith('the results area starts at')),
      `the pushed-down results area was not flagged: ${JSON.stringify(report)}`,
    );
    const { top, inFlow } = await rowAgainstFlow(page);
    assert.notEqual(top, inFlow, 'the pin was not needed even with a tall block in the form');
    await page.context().close();
  });
});

/**
 * L-417: Search asks which country to search before anything else works.
 *
 * jsdom proves what is disabled and what is sent. Only a real browser can say
 * where the picker sits, whether its reason wraps inside the page, whether a
 * greyed form still passes contrast, and whether choosing a country moves the
 * boxes the person is about to type in.
 */
const COUNTRY_PICKER = '[data-testid="search-country"]';

const COUNTRY_REASON = '[data-testid="search-country-reason"]';

const COUNTRY_WINDOWS = [PHONE, SMALLEST_WINDOW, { width: 1280, height: 800 }] as const;

/** A new install's Search: the welcome's own "Find jobs", nothing seeded. */
async function openSearchUnasked(
  viewport: { width: number; height: number },
  query = '',
): Promise<Page> {
  const page = await open(query, viewport);
  await page.locator('[data-testid="welcome-action-search"]:visible').click();
  await page.waitForSelector(COUNTRY_PICKER);
  return page;
}

interface CountryLayout {
  /** The picker, its label and (while unasked) its reason, as boxes in the page. */
  readonly picker: { left: number; right: number; top: number; bottom: number; height: number };
  readonly reason: { left: number; right: number; bottom: number; lines: number } | null;
  readonly keywords: { left: number; top: number; height: number };
  /** The form's other drop-down: the picker is the same kind of control. */
  readonly contractHeight: number;
  readonly location: { left: number; right: number; top: number };
  readonly column: { left: number; right: number };
  readonly windowWidth: number;
  readonly value: string;
  readonly disabled: readonly string[];
  readonly enabled: readonly string[];
}

async function countryLayout(page: Page): Promise<CountryLayout> {
  return page.evaluate(
    ({ pickerSelector, reasonSelector }) => {
      const box = (selector: string): DOMRect => {
        const node = document.querySelector(selector);
        if (node === null) throw new Error(`${selector} is not in the page`);
        return node.getBoundingClientRect();
      };
      const picker = box(pickerSelector);
      const reasonNode = document.querySelector(reasonSelector);
      const reasonBox = reasonNode?.getBoundingClientRect() ?? null;
      const lineHeight =
        reasonNode === null ? 1 : parseFloat(getComputedStyle(reasonNode).lineHeight) || 1;
      const keywords = box('[data-testid="search-keywords"]');
      const location = box('[data-testid="search-location"]');
      const column = box('[data-content-column]');

      const controls = [
        'search-keywords',
        'search-location',
        'search-distance',
        'search-salary',
        'search-contract',
        'search-submit',
        'search-open-boards',
        'saved-search-open',
      ];
      const isDisabled = (id: string): boolean =>
        document.querySelector(`[data-testid="${id}"]`)?.matches(':disabled') ?? false;

      return {
        picker: {
          left: picker.left,
          right: picker.right,
          top: picker.top,
          bottom: picker.bottom,
          height: picker.height,
        },
        reason:
          reasonBox === null
            ? null
            : {
                left: reasonBox.left,
                right: reasonBox.right,
                bottom: reasonBox.bottom,
                lines: Math.round(reasonBox.height / lineHeight),
              },
        keywords: { left: keywords.left, top: keywords.top, height: keywords.height },
        contractHeight: box('[data-testid="search-contract"]').height,
        location: { left: location.left, right: location.right, top: location.top },
        column: { left: column.left, right: column.right },
        windowWidth: document.documentElement.clientWidth,
        value: (document.querySelector(pickerSelector) as HTMLSelectElement).value,
        disabled: controls.filter(isDisabled),
        enabled: controls.filter((id) => !isDisabled(id)),
      };
    },
    { pickerSelector: COUNTRY_PICKER, reasonSelector: COUNTRY_REASON },
  );
}

/** What is wrong with where the picker and its reason sit. Empty means all is well. */
function countryProblems(seen: CountryLayout): string[] {
  const problems: string[] = [];
  const { picker, reason, column, windowWidth } = seen;
  if (picker.left < column.left - 0.5 || picker.right > column.right + 0.5) {
    problems.push(
      `the picker runs ${String(picker.left)}–${String(picker.right)}, outside the column`,
    );
  }
  if (picker.right > windowWidth + 0.5) problems.push('the picker sticks out of the window');
  if (picker.top >= seen.location.top && picker.left >= seen.location.left) {
    problems.push('the picker comes after Location');
  }
  if (reason !== null) {
    if (reason.left < column.left - 0.5 || reason.right > column.right + 0.5) {
      problems.push(
        `the reason runs ${String(reason.left)}–${String(reason.right)}, outside the column`,
      );
    }
    if (reason.right > windowWidth + 0.5) problems.push('the reason sticks out of the window');
  }
  return problems;
}

describe('Search asks for a country before anything else works (L-417)', () => {
  for (const viewport of COUNTRY_WINDOWS) {
    const size = `${String(viewport.width)}×${String(viewport.height)}`;

    it(`${size}, not chosen: the picker and its reason are inside the page, and every other control waits`, async () => {
      const page = await openSearchUnasked(viewport);
      const seen = await countryLayout(page);
      console.log(`country, not chosen at ${size}: ${JSON.stringify(seen)}`);

      assert.equal(seen.value, '');
      assert.deepEqual(countryProblems(seen), []);
      assert.ok(seen.reason !== null, 'no reason line');
      assert.deepEqual(seen.enabled, [], 'a control was live before a country was chosen');
      assert.equal(seen.disabled.length, 8);
      // The same height as the form's other drop-down: one control, not a special one.
      assert.equal(seen.picker.height, seen.contractHeight);
      assert.deepEqual(await sidewaysOverflow(page), []);
      judge(`search, no country chosen, ${size}`, await contrast(page));
      await page.context().close();
    });

    it(`${size}, Germany chosen: the controls are live, nothing is outside the page, contrast holds`, async () => {
      const page = await openSearchUnasked(viewport);
      await page.selectOption(COUNTRY_PICKER, 'de');
      await page.waitForSelector(COUNTRY_REASON, { state: 'detached' });
      const seen = await countryLayout(page);
      console.log(`country, Germany at ${size}: ${JSON.stringify(seen)}`);

      assert.equal(seen.value, 'de');
      assert.deepEqual(countryProblems(seen), []);
      assert.deepEqual(
        seen.disabled,
        ['search-open-boards'],
        'only the boards button waits, for a board to be ticked',
      );
      assert.equal(
        await page.locator('label[for="search-salary"]').textContent(),
        'Minimum salary (EUR)',
      );
      assert.deepEqual(await sidewaysOverflow(page), []);
      judge(`search, Germany, ${size}`, await contrast(page));
      await page.context().close();
    });
  }

  it('at 375px the picker is full width, above Location, at least 44px tall, and its reason is one or two lines', async () => {
    const page = await openSearchUnasked(PHONE);
    const seen = await countryLayout(page);

    assert.ok(seen.picker.height >= 44, `${String(seen.picker.height)}px tall`);
    assert.ok(
      seen.picker.right - seen.picker.left >= seen.column.right - seen.column.left - 1,
      `the picker is ${String(seen.picker.right - seen.picker.left)}px of a ${String(seen.column.right - seen.column.left)}px column`,
    );
    assert.ok(seen.picker.bottom <= seen.location.top, 'the picker is not above Location');
    assert.ok(seen.reason !== null && seen.reason.lines >= 1 && seen.reason.lines <= 2);
    await page.context().close();
  });

  it('from 768px up the picker shares the first row with the two boxes after it', async () => {
    for (const viewport of [SMALLEST_WINDOW, { width: 1280, height: 800 }]) {
      const page = await openSearchUnasked(viewport);
      const seen = await countryLayout(page);
      assert.ok(
        Math.abs(seen.picker.top - seen.keywords.top) < 1,
        `${String(viewport.width)}px: the picker is at ${String(seen.picker.top)}, the keywords box at ${String(seen.keywords.top)}`,
      );
      assert.ok(seen.picker.left < seen.keywords.left, 'the picker is not first in its row');
      await page.context().close();
    }
  });

  it('opening Search does not move the form afterwards: the picker is where it was drawn', async () => {
    for (const viewport of COUNTRY_WINDOWS) {
      const page = await openSearchUnasked(viewport);
      const first = await countryLayout(page);
      await layoutSettled(page, { fonts: true });
      const later = await countryLayout(page);
      assert.deepEqual(later.picker, first.picker, `${String(viewport.width)}px: the picker moved`);
      assert.deepEqual(
        later.keywords,
        first.keywords,
        `${String(viewport.width)}px: the boxes moved`,
      );
      await page.context().close();
    }
  });

  it('someone who used the app before is not asked: United Kingdom, nothing waits, no reason line', async () => {
    const page = await open('?seen=1', SMALLEST_WINDOW);
    await goTo(page, 'search');
    await page.waitForSelector(COUNTRY_PICKER);
    const seen = await countryLayout(page);

    assert.equal(seen.value, 'gb');
    assert.equal(seen.reason, null);
    assert.deepEqual(seen.disabled, ['search-open-boards']);
    assert.equal(await page.locator(`${COUNTRY_PICKER} option`).first().textContent(), 'Australia');
    await page.context().close();
  });

  it('"Another country", with a key saved: Adzuna and Reed each say why they wait, inside the box', async () => {
    for (const viewport of [PHONE, SMALLEST_WINDOW]) {
      const page = await openSearchUnasked(viewport, '?results=1');
      await page.selectOption(COUNTRY_PICKER, 'other');
      await openWhereToLook(page);
      const seen = await page.evaluate(() => {
        const where = document.querySelector('[data-testid="search-where"]');
        const box = where?.getBoundingClientRect();
        return ['adzuna', 'reed'].map((provider) => {
          const reason = document.querySelector(`[data-testid="provider-blocked-${provider}"]`);
          const tick = document.querySelector(`[data-testid="provider-${provider}"]`);
          const rect = reason?.getBoundingClientRect();
          return {
            provider,
            text: reason?.textContent ?? null,
            disabled: tick?.matches(':disabled') ?? false,
            inside:
              rect !== undefined &&
              box !== undefined &&
              rect.left >= box.left - 0.5 &&
              rect.right <= box.right + 0.5,
          };
        });
      });
      console.log(`another country at ${String(viewport.width)}px: ${JSON.stringify(seen)}`);

      assert.deepEqual(seen, [
        {
          provider: 'adzuna',
          text: 'Adzuna has no job list for this country.',
          disabled: true,
          inside: true,
        },
        { provider: 'reed', text: 'Reed lists UK jobs only.', disabled: true, inside: true },
      ]);
      assert.deepEqual(await sidewaysOverflow(page), []);
      judge(`search, another country, ${String(viewport.width)}px`, await contrast(page));
      await page.context().close();
    }
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a picker pushed out of its column, and a reason too wide for the page, are flagged', async () => {
    const page = await openSearchUnasked(PHONE);
    await page.evaluate(
      ({ pickerSelector, reasonSelector }) => {
        const picker = document.querySelector(pickerSelector) as HTMLElement;
        picker.style.width = '600px';
        picker.style.maxWidth = 'none';
        const reason = document.querySelector(reasonSelector) as HTMLElement;
        reason.style.whiteSpace = 'nowrap';
        reason.style.width = '900px';
      },
      { pickerSelector: COUNTRY_PICKER, reasonSelector: COUNTRY_REASON },
    );
    const report = countryProblems(await countryLayout(page));
    assert.ok(
      report.some((line) => line.startsWith('the picker runs')),
      `the wide picker was not flagged: ${JSON.stringify(report)}`,
    );
    assert.ok(
      report.some((line) => line.startsWith('the reason runs')),
      `the wide reason was not flagged: ${JSON.stringify(report)}`,
    );
    await page.context().close();
  });
});

/**
 * A result card's "…" menu stays on screen and on top (L-392).
 *
 * Each card has one bordered "Save to tracker" and a small "…" that opens a
 * short list below it, right-aligned. The list hangs out of its card into the
 * scrolling results, so three things only a real engine can show: it is wholly
 * inside the window and adds no sideways scroll, it paints above the next card,
 * and under the last card the area grows so it can be scrolled to, not cut off.
 * On a phone the "…" and each item keep the 44px thumb height.
 */
const MENU_WINDOWS = {
  smallest: { width: 1000, height: 700 },
  phone: { width: 375, height: 700 },
} as const;

const FIRST_CARD = 'job-0';

const LAST_CARD = 'job-11';

/**
 * Press a card's "…" and scroll the results until the whole list is in view:
 * axe measures only text that is on screen, and a user scrolls to read it too.
 */
async function openCardMenu(page: Page, id: string): Promise<void> {
  await page.click(`[data-testid="result-more-${id}"]`);
  await page.waitForSelector(`[data-testid="result-more-${id}"][aria-expanded="true"]`);
  await page.evaluate(
    ({ areaSelector, trigger }) => {
      const area = document.querySelector(areaSelector);
      const list = document.querySelector(trigger)?.nextElementSibling;
      if (area === null || list === null || list === undefined) throw new Error('no open list');
      const seen = area.getBoundingClientRect();
      const box = list.getBoundingClientRect();
      if (box.bottom > seen.bottom) area.scrollTop += box.bottom - seen.bottom + 8;
      else if (box.top < seen.top) area.scrollTop -= seen.top - box.top + 8;
    },
    { areaSelector: SEARCH_AREA, trigger: `[data-testid="result-more-${id}"]` },
  );
}

interface MenuReport {
  readonly problems: readonly string[];
  readonly width: number;
  readonly triggerHeight: number;
  readonly itemHeights: readonly number[];
  /** How far the list reaches over the next card, in px; 0 for the last card. */
  readonly overNext: number;
}

/** What is wrong with an open list as the user sees it. No problems means all is well. */
async function menuReport(page: Page, id: string): Promise<MenuReport> {
  const report = await page.evaluate(
    ({ areaSelector, id }) => {
      const problems: string[] = [];
      const area = document.querySelector(areaSelector);
      const trigger = document.querySelector(`[data-testid="result-more-${id}"]`);
      const list = trigger?.nextElementSibling;
      if (area === null || trigger === null || list === null || list === undefined) {
        return {
          problems: ['no open list'],
          width: 0,
          triggerHeight: 0,
          itemHeights: [],
          overNext: 0,
        };
      }
      const box = list.getBoundingClientRect();
      const seen = area.getBoundingClientRect();
      if (box.left < 0 || box.right > window.innerWidth) {
        problems.push(`list ${String(box.left)}–${String(box.right)} runs past the window`);
      }
      if (box.top < seen.top || box.bottom > seen.bottom) {
        problems.push(
          `list ${String(box.top)}–${String(box.bottom)} is outside the scroll area's ` +
            `${String(seen.top)}–${String(seen.bottom)}`,
        );
      }
      const items = [...list.querySelectorAll('button')];
      for (const item of items) {
        const part = item.getBoundingClientRect();
        // Near each corner of each item, inside its rounding: anything but the
        // list there means the item is covered, and nothing means it is cut off.
        const corners = [
          [part.left + 4, part.top + 4],
          [part.right - 4, part.top + 4],
          [part.left + 4, part.bottom - 4],
          [part.right - 4, part.bottom - 4],
        ] as const;
        for (const [x, y] of corners) {
          const onTop = document.elementFromPoint(x, y);
          if (onTop === null || !list.contains(onTop)) {
            problems.push(
              `"${item.textContent ?? ''}" is covered or cut off at ${String(x)},${String(y)}`,
            );
          }
        }
      }
      const next = trigger.closest('article')?.nextElementSibling?.getBoundingClientRect();
      return {
        problems,
        width: box.width,
        triggerHeight: trigger.getBoundingClientRect().height,
        itemHeights: items.map((item) => item.getBoundingClientRect().height),
        overNext: next === undefined ? 0 : Math.max(0, box.bottom - next.top),
      };
    },
    { areaSelector: SEARCH_AREA, id },
  );
  return { ...report, problems: [...report.problems, ...(await sidewaysOverflow(page))] };
}

describe('a result card has one clear action, and its "…" menu stays in view (L-392)', () => {
  for (const [name, viewport] of Object.entries(MENU_WINDOWS)) {
    it(`${name}: the first card's open menu is wholly inside the window and paints above the next card`, async () => {
      const page = await openResults(viewport);
      await openCardMenu(page, FIRST_CARD);
      const report = await menuReport(page, FIRST_CARD);
      console.log(`first card menu (${name}): ${JSON.stringify(report)}`);
      assert.deepEqual(report.problems, []);
      // Proof the paint check looked at an overlap at all.
      assert.ok(
        report.overNext > 0,
        `the list does not reach the next card: ${String(report.overNext)}`,
      );
      await page.context().close();
    });

    it(`${name}: the last card's menu can be scrolled to and is not cut off`, async () => {
      const page = await openResults(viewport);
      await openCardMenu(page, LAST_CARD);
      const report = await menuReport(page, LAST_CARD);
      console.log(`last card menu (${name}): ${JSON.stringify(report)}`);
      assert.deepEqual(report.problems, []);
      await page.context().close();
    });

    it(`${name}: colour contrast with a menu open`, async () => {
      const page = await openResults(viewport);
      await openCardMenu(page, FIRST_CARD);
      const listed = await page.evaluate(
        () =>
          document.querySelectorAll(
            '[data-testid^="result-analyse-"], [data-testid^="result-open-"]',
          ).length,
      );
      assert.equal(listed, 2, 'the list was not open when contrast was measured');
      judge(`search results, menu open (${name})`, await contrast(page));
      await page.context().close();
    });
  }

  it('at 375px "…" and each item are at least 44px tall', async () => {
    const page = await openResults(MENU_WINDOWS.phone);
    await openCardMenu(page, FIRST_CARD);
    const report = await menuReport(page, FIRST_CARD);
    assert.ok(report.triggerHeight >= 44, `"…" is ${String(report.triggerHeight)}px tall`);
    assert.equal(report.itemHeights.length, 2);
    for (const height of report.itemHeights) {
      assert.ok(height >= 44, `an item is ${String(height)}px tall`);
    }
    await page.context().close();
  });

  // NEGATIVE — a list sent under the next card, and one cut off by its own card, are caught.
  it('the check can fail: a list painted under the cards, and one cut off by its card, are reported', async () => {
    const page = await openResults(MENU_WINDOWS.smallest);
    await openCardMenu(page, FIRST_CARD);
    const trigger = `[data-testid="result-more-${FIRST_CARD}"]`;
    await page.evaluate((selector) => {
      const list = document.querySelector(selector)?.nextElementSibling;
      if (list instanceof HTMLElement) list.style.zIndex = '-1';
    }, trigger);
    const under = await menuReport(page, FIRST_CARD);
    assert.ok(
      under.problems.some((line) => line.includes('covered or cut off')),
      `the list under the cards was not flagged: ${JSON.stringify(under.problems)}`,
    );

    await page.evaluate((selector) => {
      const button = document.querySelector(selector);
      const list = button?.nextElementSibling;
      if (list instanceof HTMLElement) list.style.zIndex = '';
      const card = button?.closest('article');
      if (card instanceof HTMLElement) card.style.overflow = 'hidden';
    }, trigger);
    const clipped = await menuReport(page, FIRST_CARD);
    assert.ok(
      clipped.problems.some((line) => line.includes('covered or cut off')),
      `the list cut off by its card was not flagged: ${JSON.stringify(clipped.problems)}`,
    );
    await page.context().close();
  });
});

/**
 * Search's boxes are one height, row two shares its width, and "Where to look"
 * draws its own fold mark (L-437).
 *
 * A drop-down is drawn on the font's own line, not the page's, so with the
 * same classes as a text box it can come out shorter (seen in WebView2 on
 * Windows; WebKit may not show it, so Smoke picture 4 is the proof there).
 * Every box now carries its own height: 44px on a phone, 38px from `md` up.
 * Only a real engine can say whether the
 * six really come out the same, whether the browser's ▸ is gone (WebKit draws
 * it its own way, L-390), and whether ours turns.
 */
const SEARCH_FIELDS = [
  'search-country',
  'search-keywords',
  'search-location',
  'search-distance',
  'search-salary',
  'search-contract',
] as const;

const ROW_TWO = ['search-distance', 'search-salary', 'search-contract'] as const;

const BOX_WINDOWS = [SMALLEST_WINDOW, { width: 1280, height: 800 }, PHONE] as const;

interface SearchBoxes {
  readonly heights: Readonly<Record<string, number>>;
  readonly rowTwo: readonly { readonly id: string; readonly top: number; readonly width: number }[];
}

async function searchBoxes(page: Page): Promise<SearchBoxes> {
  return page.evaluate(
    ({ all, row }) => {
      const box = (id: string): DOMRect => {
        const node = document.querySelector(`[data-testid="${id}"]`);
        if (node === null) throw new Error(`${id} is not in the page`);
        return node.getBoundingClientRect();
      };
      return {
        heights: Object.fromEntries(all.map((id) => [id, box(id).height])),
        rowTwo: row.map((id) => ({ id, top: box(id).top, width: box(id).width })),
      };
    },
    { all: SEARCH_FIELDS, row: ROW_TWO },
  );
}

/**
 * What is wrong with the boxes. `height`: what each must measure (44 on a
 * phone, 38 from `md` up). `oneRow`: row two must share one line in equal widths.
 */
function searchBoxProblems(seen: SearchBoxes, oneRow: boolean, height: number): string[] {
  const problems: string[] = [];
  const heights = Object.values(seen.heights);
  if (Math.max(...heights) - Math.min(...heights) > 0.5) {
    problems.push(`the boxes are not one height: ${JSON.stringify(seen.heights)}`);
  }
  if (heights.some((each) => Math.abs(each - height) > 0.5)) {
    problems.push(`the boxes are not ${String(height)}px: ${JSON.stringify(seen.heights)}`);
  }
  if (oneRow) {
    const tops = seen.rowTwo.map((box) => box.top);
    const widths = seen.rowTwo.map((box) => box.width);
    if (Math.max(...tops) - Math.min(...tops) > 0.5) {
      problems.push(`row two is not one row: ${JSON.stringify(seen.rowTwo)}`);
    }
    if (Math.max(...widths) - Math.min(...widths) > 0.5) {
      problems.push(`row two's boxes are not one width: ${JSON.stringify(seen.rowTwo)}`);
    }
  }
  return problems;
}

interface FoldMark {
  readonly height: number;
  readonly svgs: number;
  /** How far our mark starts from the summary's own left edge, inside its padding. */
  readonly indent: number;
  readonly listStyle: string;
  readonly rotate: string;
  readonly transition: string;
}

async function foldMark(page: Page): Promise<FoldMark> {
  return page.evaluate((fold) => {
    const summary = document.querySelector<HTMLElement>(`${fold} > summary`);
    const mark = summary?.querySelector<HTMLElement>('[data-testid="search-where-mark"]');
    if (summary === null || summary === undefined) throw new Error('no summary line');
    if (mark === null || mark === undefined) throw new Error('no drawn mark in the summary');
    const style = getComputedStyle(summary);
    const markStyle = getComputedStyle(mark);
    return {
      height: summary.getBoundingClientRect().height,
      svgs: summary.querySelectorAll('svg').length,
      // Layout offsets, which a turn does not move (a turned box's outline does).
      indent:
        mark.offsetLeft -
        summary.offsetLeft -
        parseFloat(style.paddingLeft) -
        parseFloat(style.borderLeftWidth),
      listStyle: style.listStyleType,
      rotate: markStyle.rotate,
      transition: markStyle.transitionDuration,
    };
  }, WHERE_FOLD);
}

/** What is wrong with the fold's mark. Empty means one mark, ours, on a 44px line. */
function foldMarkProblems(seen: FoldMark): string[] {
  const problems: string[] = [];
  if (seen.height < 44) problems.push(`the fold line is ${String(seen.height)}px tall`);
  if (seen.svgs !== 1) problems.push(`the fold line draws ${String(seen.svgs)} drawings`);
  // A browser mark is drawn before the first thing in the line, so ours moves right.
  if (Math.abs(seen.indent) > 0.5) {
    problems.push(`something is drawn before our mark: it starts ${String(seen.indent)}px in`);
  }
  if (seen.listStyle !== 'none') problems.push(`the line asks for a "${seen.listStyle}" mark`);
  return problems;
}

describe('Search boxes are one height, and "Where to look" draws its own mark (L-437)', () => {
  for (const viewport of BOX_WINDOWS) {
    const label = `${String(viewport.width)}×${String(viewport.height)}`;
    const oneRow = viewport !== PHONE;
    // A phone's boxes are whole 44px touch targets, like its buttons.
    const height = oneRow ? 38 : 44;
    it(`at ${label} every box on Search is ${String(height)}px${oneRow ? ', and row two shares its width' : ''}`, async () => {
      const page = await openTypedSearchFolded(viewport);
      const seen = await searchBoxes(page);
      console.log(`Search boxes at ${label}: ${JSON.stringify(seen)}`);
      assert.deepEqual(searchBoxProblems(seen, oneRow, height), []);
      assert.deepEqual(await sidewaysOverflow(page), []);
      await page.context().close();
    });
  }

  for (const viewport of [SMALLEST_WINDOW, PHONE]) {
    it(`at ${String(viewport.width)}px the fold line is at least 44px tall and draws one mark, ours`, async () => {
      const page = await openTypedSearchFolded(viewport);
      const seen = await foldMark(page);
      console.log(`fold mark at ${String(viewport.width)}px: ${JSON.stringify(seen)}`);
      assert.deepEqual(foldMarkProblems(seen), []);
      await page.context().close();
    });
  }

  it('the mark turns when the fold opens, and back when it closes, with no animation', async () => {
    const page = await openTypedSearchFolded(SMALLEST_WINDOW);
    const closed = await foldMark(page);
    await openWhereToLook(page);
    const opened = await foldMark(page);
    await page.click(`${WHERE_FOLD} > summary`);
    await page.waitForSelector(`${WHERE_FOLD}:not([open])`);
    const closedAgain = await foldMark(page);
    console.log(`mark: ${closed.rotate} → ${opened.rotate} → ${closedAgain.rotate}`);
    assert.equal(closed.rotate, 'none');
    assert.equal(opened.rotate, '90deg');
    assert.equal(closedAgain.rotate, 'none');
    assert.equal(opened.transition, '0s');
    assert.deepEqual(foldMarkProblems(opened), []);
    await page.context().close();
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a drop-down forced to 30px, and a box squeezed narrow, are reported', async () => {
    const page = await openTypedSearchFolded(SMALLEST_WINDOW);
    await page.evaluate(() => {
      const contract = document.querySelector<HTMLElement>('[data-testid="search-contract"]');
      if (contract !== null) contract.style.height = '30px';
      const salary = document.querySelector<HTMLElement>('[data-testid="search-salary"]');
      if (salary?.parentElement) salary.parentElement.style.flex = '0 0 120px';
    });
    const report = searchBoxProblems(await searchBoxes(page), true, 38);
    assert.ok(
      report.some((line) => line.startsWith('the boxes are not one height')),
      `the 30px drop-down was not reported: ${JSON.stringify(report)}`,
    );
    assert.ok(
      report.some((line) => line.startsWith('the boxes are not 38px')),
      `the 30px drop-down was not reported as the wrong size: ${JSON.stringify(report)}`,
    );
    assert.ok(
      report.some((line) => line.startsWith("row two's boxes are not one width")),
      `the narrow box was not reported: ${JSON.stringify(report)}`,
    );
    await page.context().close();
  });

  it("the check can fail: the browser's own mark, put back, is reported", async () => {
    const page = await openTypedSearchFolded(SMALLEST_WINDOW);
    await page.evaluate((fold) => {
      const summary = document.querySelector<HTMLElement>(`${fold} > summary`);
      if (summary === null) return;
      summary.className = summary.className
        .split(' ')
        .filter((name) => name !== 'list-none' && !name.includes('details-marker'))
        .join(' ');
      summary.style.display = 'list-item';
    }, WHERE_FOLD);
    const report = foldMarkProblems(await foldMark(page));
    assert.ok(
      report.some((line) => line.startsWith('something is drawn before our mark')),
      `the browser's mark was not reported: ${JSON.stringify(report)}`,
    );
    await page.context().close();
  });
});

/**
 * Search's Country and Contract type draw the chips' arrow, not the browser's
 * (L-461). Only a real engine can say whether `appearance: none` took, whether
 * the drawn arrow is the only one, and whether a press on the arrow still lands
 * on the `<select>` under it (`pointer-events: none`).
 */
const SEARCH_SELECTS = ['search-country', 'search-contract'] as const;

interface SearchSelect {
  readonly id: string;
  readonly appearance: string;
  readonly svgs: number;
  /** The test id of what a press at the arrow's centre reaches. */
  readonly hit: string | null;
}

async function searchSelects(page: Page): Promise<SearchSelect[]> {
  return page.evaluate((ids) => {
    return ids.map((id) => {
      const select = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      if (select === null) throw new Error(`${id} is not in the page`);
      const wrapper = select.parentElement!;
      const svg = wrapper.querySelector('svg');
      const mark = svg?.getBoundingClientRect();
      const hit =
        mark === undefined
          ? null
          : document.elementFromPoint(mark.left + mark.width / 2, mark.top + mark.height / 2);
      return {
        id,
        appearance: getComputedStyle(select).appearance,
        svgs: wrapper.querySelectorAll('svg').length,
        hit: hit?.closest('[data-testid]')?.getAttribute('data-testid') ?? null,
      };
    });
  }, SEARCH_SELECTS);
}

/** What is wrong with the two drop-downs. Empty means one drawn arrow each, that a press passes. */
function searchSelectProblems(seen: readonly SearchSelect[]): string[] {
  const problems: string[] = [];
  for (const each of seen) {
    if (each.appearance !== 'none') {
      problems.push(`${each.id} draws the browser's own look (appearance ${each.appearance})`);
    }
    if (each.svgs !== 1) problems.push(`${each.id} draws ${String(each.svgs)} arrows`);
    if (each.hit !== each.id) {
      problems.push(`a press on ${each.id}'s arrow reaches ${String(each.hit)}`);
    }
  }
  return problems;
}

describe('Search drop-downs draw the chips’ arrow (L-461)', () => {
  for (const viewport of [PHONE, { width: 768, height: 1024 }, { width: 1280, height: 800 }]) {
    const label = `${String(viewport.width)}×${String(viewport.height)}`;
    it(`at ${label} Country and Contract type draw one arrow each, and a press on it reaches the drop-down`, async () => {
      const page = await openTypedSearchFolded(viewport);
      const seen = await searchSelects(page);
      console.log(`Search drop-downs at ${label}: ${JSON.stringify(seen)}`);
      assert.deepEqual(searchSelectProblems(seen), []);
      assert.deepEqual(await sidewaysOverflow(page), []);
      await page.context().close();
    });
  }

  it('Tab reaches both drop-downs', async () => {
    const page = await openTypedSearchFolded({ width: 1280, height: 800 });
    const focused = (): Promise<string | null> =>
      page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null);
    await page.focus('[data-testid="search-keywords"]');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await focused(), 'search-country');
    await page.focus('[data-testid="search-salary"]');
    await page.keyboard.press('Tab');
    assert.equal(await focused(), 'search-contract');
    await page.context().close();
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: the browser look, a second arrow and an arrow that eats the press are reported', async () => {
    const page = await openTypedSearchFolded({ width: 1280, height: 800 });
    await page.evaluate(() => {
      const country = document.querySelector<HTMLElement>('[data-testid="search-country"]');
      if (country === null) throw new Error('no country');
      country.style.appearance = 'auto';
      const contract = document.querySelector<HTMLElement>('[data-testid="search-contract"]');
      const mark = contract?.parentElement?.querySelector<HTMLElement>('span[aria-hidden="true"]');
      if (mark === null || mark === undefined) throw new Error('no contract arrow');
      mark.style.pointerEvents = 'auto';
      mark.dataset.testid = 'eats-the-press';
      contract!.parentElement!.append(mark.cloneNode(true));
    });
    const problems = searchSelectProblems(await searchSelects(page));
    for (const expected of [
      "search-country draws the browser's own look",
      'search-contract draws 2 arrows',
      "a press on search-contract's arrow reaches eats-the-press",
    ]) {
      assert.ok(
        problems.some((line) => line.startsWith(expected)),
        `"${expected}" was not reported: ${JSON.stringify(problems)}`,
      );
    }
    await page.context().close();
  });
});
