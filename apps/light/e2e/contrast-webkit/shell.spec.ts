/**
 * Rendered WebKit checks for the app frame: menu, titles, content column, scroll bars and fonts.
 *
 * One of the files that used to be `contrast-webkit.spec.ts`, split by screen
 * so two changes rarely edit the same test file (L-474). The harness, the
 * honest limits and how this runs are in `session.ts`.
 */
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { type Page } from 'playwright-core';
import { contrast, DIST, goTo, judge, open, useHarness, VIEWPORTS, VIEWS } from './session.ts';
import {
  boardFit,
  COLUMN_FLOOR,
  type Edges,
  HEADER_CAP_PX,
  landing,
  openBoard,
  openWhereToLook,
  recordScrollRequests,
  scrollingSettled,
  type ScrollRequest,
  scrollRequests,
  sidewaysOverflow,
  TITLE_WINDOWS,
} from './shared.ts';

useHarness();

/**
 * The shared content column (L-341) never makes a screen scroll sideways.
 *
 * jsdom does no layout, so `contentColumn.contract.test.tsx` can only read the
 * classes. Here the real engine measures, at 1000px — a narrow desktop window,
 * where the column's `max-w-5xl` (1024px) plus the rail is wider than the
 * window and the column must give way, not overflow — and at 768 and 375.
 *
 * L-326 centred the column. At 1440 and 1920 it is 1024px with equal gaps each
 * side, and the page title starts where the column starts. The Tracker board
 * is not in it, and is measured wider than 1024px.
 */
const COLUMN_VIEWS = ['profile', 'search', 'settings', 'analysis', 'tailor'] as const;

/** Where the column sits in its scroll area, and where the page title's row starts. */
async function columnBox(page: Page): Promise<{
  width: number;
  left: number;
  gapLeft: number;
  gapRight: number;
  areaInner: number;
  titleLeft: number;
}> {
  return page.evaluate(() => {
    const column = document.querySelector('[data-content-column]');
    const area = column?.parentElement?.closest('.overflow-y-auto');
    const title = column?.closest('section')?.querySelector('header h1');
    if (!column || !area || !title) throw new Error('no column, scroll area or page title');
    const box = column.getBoundingClientRect();
    const inner = area.getBoundingClientRect();
    const style = getComputedStyle(area);
    const padLeft = parseFloat(style.paddingLeft);
    const padRight = parseFloat(style.paddingRight);
    // The title's row: the header's first child, which carries the column's width.
    const row = title.closest('header')?.firstElementChild ?? title;
    return {
      width: box.width,
      left: box.left,
      gapLeft: box.left - (inner.left + padLeft),
      gapRight: inner.left + area.clientWidth - padRight - box.right,
      areaInner: area.clientWidth - padLeft - padRight,
      titleLeft: row.getBoundingClientRect().left,
    };
  });
}

describe('the shared content column fits the window (L-341, L-326)', () => {
  for (const viewport of [
    { width: 1000, height: 700 },
    { width: 768, height: 700 },
    { width: 375, height: 700 },
  ]) {
    for (const view of COLUMN_VIEWS) {
      it(`the ${view} screen has no sideways scroll at ${String(viewport.width)}px`, async () => {
        const page = await open('?seen=1', viewport);
        await goTo(page, view);
        await page.waitForSelector('[data-content-column]');
        const box = await columnBox(page);
        console.log(`${view} at ${String(viewport.width)}px: column ${String(box.width)}px wide`);
        assert.ok(box.width > 0 && box.width <= 1024, `${view}: column ${String(box.width)}px`);
        assert.ok(box.width <= box.areaInner + 0.5, `${view}: column wider than its area`);
        assert.deepEqual(await sidewaysOverflow(page), []);
        await page.context().close();
      });
    }
  }

  for (const width of [1440, 1920]) {
    for (const view of COLUMN_VIEWS) {
      it(`the ${view} screen at ${String(width)}px: a 1024px column with equal gaps`, async () => {
        const page = await open('?seen=1', { width, height: 900 });
        await goTo(page, view);
        await page.waitForSelector('[data-content-column]');
        const box = await columnBox(page);
        console.log(`${view} at ${String(width)}px: ${JSON.stringify(box)}`);
        assert.equal(Math.round(box.width), 1024, `${view}: column ${String(box.width)}px`);
        assert.ok(box.gapLeft > 0, `${view}: no gap left of the column`);
        assert.ok(Math.abs(box.gapLeft - box.gapRight) <= 1, `${view}: gaps are not equal`);
        // The page title lines up with the column, not the far left (owner decision 2).
        assert.ok(Math.abs(box.titleLeft - box.left) <= 1, `${view}: title not in line`);
        assert.deepEqual(await sidewaysOverflow(page), []);
        await page.context().close();
      });
    }
  }

  it('negative: the Tracker board is NOT held to 1024px — wider than that at 1920', async () => {
    const page = await open('?seen=1&entries=1', { width: 1920, height: 900 });
    await goTo(page, 'tracker');
    await page.waitForSelector('[data-testid="tracker-card-c"]');
    const board = await page.evaluate(() => {
      const view = document.querySelector('[data-testid="view-tracker"]');
      const boxes = [...(view?.querySelectorAll('[data-testid^="tracker-column-"]') ?? [])].map(
        (column) => column.getBoundingClientRect(),
      );
      return {
        columns: view?.querySelectorAll('[data-content-column]').length ?? -1,
        width:
          Math.max(...boxes.map((box) => box.right)) - Math.min(...boxes.map((box) => box.left)),
      };
    });
    console.log(`tracker at 1920px: board ${String(board.width)}px wide`);
    assert.equal(board.columns, 0);
    assert.ok(board.width > 1024, `board only ${String(board.width)}px wide`);
    await page.context().close();
  });

  it('the check can fail: content wider than the window is reported', async () => {
    const page = await open('?seen=1', { width: 1000, height: 800 });
    await goTo(page, 'search');
    await page.waitForSelector('[data-content-column]');
    await page.evaluate(() => {
      const wide = document.createElement('div');
      wide.style.width = '3000px';
      wide.style.height = '1px';
      document.querySelector('[data-content-column]')?.append(wide);
    });
    const report = await sidewaysOverflow(page);
    assert.ok(
      report.some((line) => line.startsWith('scroll area')),
      `the widened column was not flagged: ${JSON.stringify(report)}`,
    );
    await page.context().close();
  });
});

/** Every scroll area on the page that is not at its top. Empty means all are. */
async function scrolledAreas(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('*')]
      .filter((element) => ['auto', 'scroll'].includes(getComputedStyle(element).overflowY))
      .filter((area) => area.scrollTop !== 0)
      .map((area) => {
        const name =
          area.getAttribute('data-testid') ??
          area.closest('[data-testid^="view-"]')?.getAttribute('data-testid') ??
          area.tagName.toLowerCase();
        return `${name}: scrolled ${String(area.scrollTop)}px`;
      }),
  );
}

describe('every screen opens at the top of its scroll areas (L-353)', () => {
  for (const [width, viewport] of Object.entries(VIEWPORTS)) {
    const padding = width === 'phone' ? 16 : 20;

    it(`Tailor opens at the top of its own scroll area, ${width}`, async () => {
      const page = await open('?seen=1', viewport);
      await goTo(page, 'tailor');
      await page.waitForSelector('[data-testid="tailor-scroll"] [data-content-column]');
      await scrollingSettled(page);
      const seen = await landing(page, '[data-testid="tailor-scroll"] [data-content-column]');
      const room = await page.evaluate(() => {
        const area = document.querySelector('[data-testid="tailor-scroll"]');
        return area === null ? 0 : area.scrollHeight - area.clientHeight;
      });
      console.log(`Tailor opened (${width}): ${JSON.stringify({ ...seen, room })}`);
      // Room to scroll, or the bug could not show: an area that cannot move
      // stays at the top whatever it is asked.
      assert.ok(room > padding, `Tailor's area has only ${String(room)}px to scroll`);
      assert.equal(seen.scrollTop, 0, 'Tailor opened scrolled down');
      assert.equal(seen.padding, padding);
      assert.equal(seen.gap, padding, '"Your CV" is not the padding below the step bar');
      await page.context().close();
    });

    it(`no screen opens with a scroll area already scrolled, ${width}`, async () => {
      const page = await open('?seen=1', viewport);
      const report: string[] = [];
      for (const view of VIEWS) {
        await goTo(page, view);
        await scrollingSettled(page);
        report.push(...(await scrolledAreas(page)).map((line) => `${view} — ${line}`));
      }
      assert.deepEqual(report, []);
      await page.context().close();
    });

    /*
      Judged at the moment the scroll is asked for, not after it lands.

      A KNOWN, SEPARATE late shift: Settings' backup section, above Job boards,
      shows `.json` in IBM Plex Mono. The browser fetches that face only when
      Settings first draws it, which is after Settings has already worked out
      the scroll. Until it arrives the line uses a fallback mono font, whose
      line box is a different height: 0.5px taller on Windows, about 2px on
      CI's Linux. So once the font lands, Job boards sits that much higher
      than it was when the scroll was aimed, and the gap read after landing
      was 14px on CI, not 16. That is not `scrollWithin`'s arithmetic, so it
      is not measured here; it is reported as its own item.
    */
    it(`Settings opened at Job boards aims the section the padding below the top, ${width}`, async () => {
      const page = await open('?seen=1', viewport);
      await goTo(page, 'search');
      await recordScrollRequests(page, '[data-testid="boards-settings"]');
      await openWhereToLook(page);
      await page.click('[data-testid="keyless-manage"]');
      await page.locator('[data-testid="nav-settings"][aria-current="page"]:visible').waitFor();
      await page.locator('[data-testid="boards-settings"]:focus').waitFor();
      await scrollingSettled(page);
      const requests = await scrollRequests(page);
      const seen = await landing(page, '[data-testid="boards-settings"]');
      console.log(
        `Settings at Job boards (${width}): ${JSON.stringify({ requests, landed: seen })}`,
      );
      assert.equal(requests.length, 1, 'Settings did not ask its scroll area to move once');
      const [asked] = requests as [ScrollRequest];
      assert.equal(asked.padding, padding);
      // Before L-353 the area was asked for `sectionAt` itself: flush.
      assert.equal(
        asked.top,
        asked.sectionAt - asked.padding,
        'the scroll was not aimed the padding above the section',
      );
      assert.ok(!seen.atEnd, 'the area ran out of room, so the aim proves nothing');
      // It got there: an engine scrolls in whole pixels, and a section can sit
      // on a half pixel, so the area stops within the pixel it was asked for.
      assert.ok(
        Math.abs(seen.scrollTop - asked.top) < 1,
        `asked for ${String(asked.top)}, stopped at ${String(seen.scrollTop)}`,
      );
      await page.context().close();
    });
  }

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a scroll area moved by hand is reported', async () => {
    const page = await open('?seen=1', VIEWPORTS.desktop);
    await goTo(page, 'settings');
    await page.evaluate(() => {
      const area = document.querySelector('[data-testid="view-settings"] .overflow-y-auto');
      if (area !== null) area.scrollTop = 40;
    });
    const report = await scrolledAreas(page);
    assert.ok(
      report.some((line) => line.includes('scrolled 40px')),
      `the moved area was not flagged: ${JSON.stringify(report)}`,
    );
    await page.context().close();
  });
});

/**
 * The serif is not in the build (L-414).
 *
 * `src/styles/fonts.contract.test.ts` holds the source: no file, no
 * `@font-face`, no `--font-display` token. This is the same rule read off what
 * the build wrote, because a guard on source cannot see a face that a plugin,
 * a dependency or a stale `public/` copy put back (LESSON-034).
 */
/** What in a built folder still carries the serif: by file name, or inside its CSS. */
function serifInBuild(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .map((name) => name.replaceAll('\\', '/'))
    .filter(
      (name) =>
        /newsreader/i.test(name) ||
        (name.endsWith('.css') &&
          /newsreader|--font-display(?![\w-])/i.test(readFileSync(join(folder, name), 'utf8'))),
    );
}

describe('the serif font is not in the build (L-414)', () => {
  it('no built file is the serif, and no built stylesheet names it or its token', () => {
    const built = readdirSync(DIST, { recursive: true, encoding: 'utf8' });
    // Proof the build was read: its stylesheet, and the fonts that do ship.
    assert.ok(
      built.some((name) => name.endsWith('.css')),
      'no stylesheet in the build',
    );
    assert.ok(existsSync(join(DIST, 'fonts', 'inter-latin.woff2')), 'no fonts in the build');
    assert.deepEqual(serifInBuild(DIST), []);
  });

  it('the check can fail: a serif file and a stylesheet naming the token are both reported', () => {
    const folder = mkdtempSync(join(tmpdir(), 'cviper-serif-'));
    try {
      mkdirSync(join(folder, 'fonts'));
      writeFileSync(join(folder, 'fonts', 'newsreader-400-latin.woff2'), '');
      writeFileSync(join(folder, 'a.css'), ':root{--font-display:serif}');
      writeFileSync(join(folder, 'b.css'), '@font-face{font-display:block}');
      assert.deepEqual(serifInBuild(folder).sort(), ['a.css', 'fonts/newsreader-400-latin.woff2']);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

async function titleProblems(
  page: Page,
  view: string,
  headerCap: number | null,
): Promise<string[]> {
  return page.evaluate(
    ({ view, headerCap }) => {
      const title = document.querySelector<HTMLElement>(`[data-testid="view-${view}"] h1`);
      const header = title?.closest('header');
      if (title === null || title === undefined || header === null || header === undefined) {
        return [`${view}: no title in a header`];
      }
      const problems: string[] = [];
      const line = parseFloat(getComputedStyle(title).lineHeight);
      const height = title.getBoundingClientRect().height;
      if (height > line + 0.5) {
        problems.push(`${view}: title is ${String(height)}px tall, one line is ${String(line)}px`);
      }
      if (title.scrollWidth > title.clientWidth + 0.5) {
        problems.push(`${view}: title is clipped`);
      }
      const tall = header.getBoundingClientRect().height;
      if (headerCap !== null && tall > headerCap + 0.5) {
        problems.push(
          `${view}: header is ${String(tall)}px tall, the cap is ${String(headerCap)}px`,
        );
      }
      return problems;
    },
    { view, headerCap },
  );
}

async function everyTitle(
  viewport: { width: number; height: number },
  headerCap: number | null,
): Promise<string[]> {
  const page = await open('?seen=1', viewport);
  const problems: string[] = [];
  for (const view of VIEWS) {
    await goTo(page, view);
    problems.push(...(await titleProblems(page, view, headerCap)));
  }
  await page.context().close();
  return problems;
}

describe('page titles stay on one line in Inter, and the header does not grow (L-382, L-405)', () => {
  it(`every screen's title is one line and the header is no taller than ${String(HEADER_CAP_PX)}px at 1000×700`, async () => {
    assert.deepEqual(await everyTitle(TITLE_WINDOWS.smallest, HEADER_CAP_PX), []);
  });

  it("every screen's title is one line at 375×800", async () => {
    assert.deepEqual(await everyTitle(TITLE_WINDOWS.phone, null), []);
  });

  it("the title's computed font family is Inter at weight 600, and the face loaded", async () => {
    const page = await open('?seen=1', TITLE_WINDOWS.smallest);
    await goTo(page, 'settings');
    const seen = await page.evaluate(() => {
      const title = document.querySelector('[data-testid="view-settings"] h1');
      const style = title === null ? null : getComputedStyle(title);
      return {
        family: style?.fontFamily.split(',')[0]?.trim().replaceAll(/['"]/g, '') ?? '',
        weight: style?.fontWeight ?? '',
        size: style?.fontSize ?? '',
        // A family name in the computed style proves nothing if the file never
        // arrived: the browser would draw a system fallback under that name.
        loaded: document.fonts.check('600 30px Inter'),
      };
    });
    assert.deepEqual(seen, { family: 'Inter', weight: '600', size: '30px', loaded: true });
    await page.context().close();
  });

  // NEGATIVE — a title too long for its row wraps, and is caught.
  it('the check can fail: a long title is reported', async () => {
    const page = await open('?seen=1', TITLE_WINDOWS.smallest);
    await goTo(page, 'settings');
    await page.evaluate(() => {
      const title = document.querySelector('[data-testid="view-settings"] h1');
      if (title !== null) title.textContent = 'Settings '.repeat(20).trim();
    });
    const problems = await titleProblems(page, 'settings', HEADER_CAP_PX);
    assert.ok(
      problems.some((line) => line.startsWith('settings: title is')),
      `the wrapped title was not flagged: ${JSON.stringify(problems)}`,
    );
    assert.ok(
      problems.some((line) => line.startsWith('settings: header is')),
      `the taller header was not flagged: ${JSON.stringify(problems)}`,
    );
    await page.context().close();
  });

  // NEGATIVE — Tailwind's own line for 30px is 36px. Without `leading-8` the
  // header grows 4px past the cap, and that is caught (L-431).
  it('the check can fail: a title on a 36px line is reported as over the cap', async () => {
    const page = await open('?seen=1', TITLE_WINDOWS.smallest);
    await goTo(page, 'settings');
    await page.evaluate(() => {
      const title = document.querySelector<HTMLElement>('[data-testid="view-settings"] h1');
      if (title !== null) title.style.lineHeight = '36px';
    });
    const problems = await titleProblems(page, 'settings', HEADER_CAP_PX);
    assert.ok(
      problems.some((line) => line.startsWith('settings: header is')),
      `the 36px line was not flagged: ${JSON.stringify(problems)}`,
    );
    assert.ok(
      !problems.some((line) => line.startsWith('settings: title is')),
      `a one-line title was reported as wrapped: ${JSON.stringify(problems)}`,
    );
    await page.context().close();
  });
});

/**
 * The menu order and its "You" label (L-402). jsdom lays nothing out, so
 * `App.test.tsx` pins the order in the DOM and not where anything lands. This
 * measures the rail WebKit draws at the smallest window: the label sits
 * between Tailor and Profile, and the rail, one row taller than before, still
 * ends inside the window with every key saved (the tallest status strip the
 * harness draws). The colour of the label on navy is measured with it.
 */
const MENU_ORDER = [
  'nav-tracker',
  'nav-search',
  'nav-analysis',
  'nav-tailor',
  'nav-profile',
  'nav-settings',
];

async function railFit(page: Page): Promise<{ order: string[]; problems: string[] }> {
  return page.evaluate(() => {
    const rail = document.querySelector('[data-testid="sidebar"]');
    if (rail === null) return { order: [], problems: ['no rail'] };
    const problems: string[] = [];
    const order = [...rail.querySelectorAll('[data-testid^="nav-"]')].map(
      (item) => item.getAttribute('data-testid') ?? '',
    );
    const label = rail.querySelector('#nav-you-label');
    const tailor = rail.querySelector('[data-testid="nav-tailor"]');
    const profile = rail.querySelector('[data-testid="nav-profile"]');
    if (label === null || tailor === null || profile === null) {
      problems.push('label, Tailor or Profile is missing');
    } else {
      const box = label.getBoundingClientRect();
      if (label.textContent !== 'You') problems.push(`label reads "${label.textContent ?? ''}"`);
      if (box.height < 1 || box.width < 1) problems.push('label is not drawn');
      if (box.top < tailor.getBoundingClientRect().bottom) problems.push('label overlaps Tailor');
      if (box.bottom > profile.getBoundingClientRect().top) problems.push('label overlaps Profile');
    }
    // Nothing cut off: every part of the rail ends inside the rail and the window.
    const frame = rail.getBoundingClientRect();
    const floor = Math.min(frame.bottom, window.innerHeight) + 0.5;
    for (const part of rail.children) {
      const box = part.getBoundingClientRect();
      if (box.bottom > floor) {
        const name = part.getAttribute('data-testid') ?? part.tagName.toLowerCase();
        problems.push(`${name}: ends ${String(Math.round(box.bottom - floor))}px below the rail`);
      }
    }
    if (rail.scrollHeight > rail.clientHeight + 1) {
      problems.push(`rail holds ${String(rail.scrollHeight)}px in ${String(rail.clientHeight)}px`);
    }
    return { order, problems };
  });
}

describe('the menu order and its "You" label (L-402)', () => {
  for (const query of ['?seen=1', '?seen=1&results=1']) {
    it(`at 1000×700 (${query}) the rail reads Tracker, Search, Analysis, Tailor, You: Profile, Settings, and nothing is cut off`, async () => {
      const page = await open(query, { width: 1000, height: 700 });
      const fit = await railFit(page);
      console.log(`rail at 1000×700 (${query}): ${JSON.stringify(fit)}`);
      assert.deepEqual(fit.order, MENU_ORDER);
      assert.deepEqual(fit.problems, []);
      judge(`rail with "You" (1000×700, ${query})`, await contrast(page));
      await page.context().close();
    });
  }

  it('at 375px the bottom bar shows the six in the same order, each inside the window, and no label', async () => {
    const page = await open('?seen=1', { width: 375, height: 667 });
    const bar = await page.evaluate(() => {
      const items = [...document.querySelectorAll('[data-testid="bottom-nav"] > *')];
      return {
        order: items.map((item) => item.getAttribute('data-testid') ?? ''),
        outside: items
          .filter((item) => {
            const box = item.getBoundingClientRect();
            return box.left < 0 || box.right > window.innerWidth + 0.5 || box.width < 44;
          })
          .map((item) => item.getAttribute('data-testid') ?? ''),
        clipped: items
          .filter((item) => item.scrollWidth > item.clientWidth)
          .map((item) => item.getAttribute('data-testid') ?? ''),
        label: document.querySelector('#nav-you-label') !== null,
        rail: document.querySelector('[data-testid="sidebar"]') !== null,
      };
    });
    console.log(`bottom bar at 375px: ${JSON.stringify(bar)}`);
    assert.deepEqual(bar, {
      order: MENU_ORDER,
      outside: [],
      clipped: [],
      label: false,
      rail: false,
    });
    judge('bottom bar (375px)', await contrast(page));
    await page.context().close();
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a rail too tall for the window is reported', async () => {
    const page = await open('?seen=1', { width: 1000, height: 700 });
    await page.evaluate(() => {
      const spacer = document.createElement('li');
      spacer.style.cssText = 'display:block;height:600px;flex-shrink:0';
      document.querySelector('#nav-you-label + ul')?.append(spacer);
    });
    const fit = await railFit(page);
    assert.ok(
      fit.problems.some((line) => / below the rail$| in \d+px$/.test(line)),
      `the tall rail was not flagged: ${JSON.stringify(fit.problems)}`,
    );
    await page.context().close();
  });
});

/**
 * Slim scroll bars (L-435).
 *
 * `styles/theme.css` styles the scroll bar: a 10px strip, no arrow buttons.
 * `scrollbars.contract.test.ts` holds the rules; only a real engine can say
 * whether they draw, and how wide. The bar's width is the area's outer width
 * less its inner width less its side borders (`offsetWidth − clientWidth`).
 *
 * A styled bar is a real bar, never an overlay, so it takes 10px from every
 * scrolling area. So every screen is also checked for sideways scroll, on the
 * page and inside each vertical scroll area, at the smallest window (1000),
 * a common laptop (1280) and a phone (375).
 */
const SCROLLBAR_WINDOWS = [
  { width: 1000, height: 700 },
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
] as const;

/** The first vertical scroll area of a screen: its room to scroll and its bar's width. */
async function scrollBar(page: Page, view: string): Promise<{ room: number; bar: number }> {
  return page.evaluate((id) => {
    const area = document.querySelector<HTMLElement>(`[data-testid="view-${id}"] .overflow-y-auto`);
    if (area === null) throw new Error(`no scroll area on ${id}`);
    const style = getComputedStyle(area);
    const borders = parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
    return {
      room: area.scrollHeight - area.clientHeight,
      bar: area.offsetWidth - area.clientWidth - borders,
    };
  }, view);
}

/** Sideways scroll on the page, and inside every vertical scroll area on show. */
async function sidewaysScroll(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const over: string[] = [];
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) {
      over.push(`page: ${String(root.scrollWidth - root.clientWidth)}px too wide`);
    }
    for (const area of document.querySelectorAll<HTMLElement>('.overflow-y-auto')) {
      if (area.offsetParent === null) continue;
      if (area.scrollWidth > area.clientWidth) {
        const name = area.closest('[data-testid]')?.getAttribute('data-testid') ?? 'an area';
        over.push(`${name}: scrolls ${String(area.scrollWidth - area.clientWidth)}px sideways`);
      }
    }
    return over;
  });
}

describe('slim scroll bars (L-435)', () => {
  for (const viewport of SCROLLBAR_WINDOWS.slice(0, 2)) {
    it(`a scrolling area draws a 10px bar at ${String(viewport.width)}px`, async () => {
      const page = await open('?seen=1', { width: viewport.width, height: 500 });
      await goTo(page, 'settings');
      const seen = await scrollBar(page, 'settings');
      console.log(`Settings at ${String(viewport.width)}px: ${JSON.stringify(seen)}`);
      // No room to scroll, no bar to measure: the check would prove nothing.
      assert.ok(seen.room > 0, `Settings has only ${String(seen.room)}px to scroll`);
      assert.equal(seen.bar, 10, `the scroll bar is ${String(seen.bar)}px wide, not 10`);
      await page.context().close();
    });
  }

  for (const viewport of SCROLLBAR_WINDOWS) {
    it(`no screen scrolls sideways at ${String(viewport.width)}px`, async () => {
      const page = await open('?seen=1&entries=1', viewport);
      const report: string[] = [];
      for (const view of VIEWS) {
        await goTo(page, view);
        report.push(...(await sidewaysScroll(page)).map((line) => `${view} — ${line}`));
      }
      assert.deepEqual(report, []);
      await page.context().close();
    });
  }

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: an area with no scroll bar measures 0, not 10', async () => {
    const page = await open('?seen=1', { width: 1000, height: 500 });
    await goTo(page, 'settings');
    await page.evaluate(() => {
      const area = document.querySelector<HTMLElement>(
        '[data-testid="view-settings"] .overflow-y-auto',
      );
      if (area !== null) area.style.overflowY = 'hidden';
    });
    assert.equal((await scrollBar(page, 'settings')).bar, 0);
    await page.context().close();
  });

  it('the check can fail: content wider than a scroll area is reported', async () => {
    const page = await open('?seen=1', { width: 1000, height: 700 });
    await goTo(page, 'settings');
    await page.evaluate(() => {
      const wide = document.createElement('div');
      wide.style.cssText = 'width:3000px;height:1px';
      document.querySelector('[data-testid="view-settings"] .overflow-y-auto')?.append(wide);
    });
    const report = await sidewaysScroll(page);
    assert.ok(
      report.some((line) => line.includes('px sideways')),
      `the widened area was not flagged: ${JSON.stringify(report)}`,
    );
    await page.context().close();
  });
});

/**
 * The title and the column keep one edge whether a screen scrolls or not (L-435).
 *
 * A styled scroll bar is a real 10px bar, so a scroll area that starts to
 * scroll loses 10px, and a centred column would jump 5px sideways, away from
 * the page title (which sits outside the scroll area). So from `md:` up the
 * scroll area always keeps the bar's room (`scrollbar-gutter: stable`), and the
 * header strip keeps the same room on its right. Here the same screen is
 * measured scrolling, then with its content hidden so it cannot scroll: the
 * column's edges must not move, and the title row's must match them.
 */
interface TitleColumnEdges {
  readonly room: number;
  readonly column: { readonly left: number; readonly right: number };
  readonly title: { readonly left: number; readonly right: number };
}

async function titleAndColumnEdges(
  page: Page,
  view: string,
  scrolling: boolean,
): Promise<TitleColumnEdges> {
  return page.evaluate(
    ({ id, scrolls }) => {
      const section = document.querySelector(`[data-testid="view-${id}"]`);
      const column = section?.querySelector<HTMLElement>('[data-content-column]');
      const area = column?.parentElement?.closest<HTMLElement>('.overflow-y-auto');
      const row = section?.querySelector('header')?.firstElementChild;
      if (!column || !area || !row) throw new Error(`no column, scroll area or title row on ${id}`);
      for (const child of column.children) {
        (child as HTMLElement).style.display = scrolls ? '' : 'none';
      }
      const box = column.getBoundingClientRect();
      const title = row.getBoundingClientRect();
      return {
        room: area.scrollHeight - area.clientHeight,
        column: { left: box.left, right: box.right },
        title: { left: title.left, right: title.right },
      };
    },
    { id: view, scrolls: scrolling },
  );
}

/**
 * How many different colours the scroll area's bar strip (its right 10px)
 * paints, read from a real screenshot. One colour: an empty strip, no thumb and
 * no visible track. More: something is drawn there. The strip stops 12px short
 * of the bottom: there the panel's round corner shows the navy frame (L-454).
 */
async function stripColours(page: Page, view: string): Promise<number> {
  const strip = await page.evaluate((id) => {
    const column = document.querySelector(`[data-testid="view-${id}"] [data-content-column]`);
    const area = column?.parentElement?.closest('.overflow-y-auto');
    if (!area) throw new Error(`no scroll area on ${id}`);
    const box = area.getBoundingClientRect();
    return { x: box.right - 10, y: box.top, width: 10, height: box.height - 12 };
  }, view);
  const png = (await page.screenshot({ clip: strip })).toString('base64');
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('no 2D canvas');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    const seen = new Set<string>();
    for (let i = 0; i < pixels.length; i += 4) {
      seen.add(`${String(pixels[i])},${String(pixels[i + 1])},${String(pixels[i + 2])}`);
    }
    return seen.size;
  }, png);
}

describe('the title and the column keep one edge, scrolling or not (L-435)', () => {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1000, height: 700 },
  ]) {
    it(`Settings' column does not jump, and lines up with its title, at ${String(viewport.width)}px`, async () => {
      const page = await open('?seen=1', viewport);
      await goTo(page, 'settings');
      const scrolling = await titleAndColumnEdges(page, 'settings', true);
      const still = await titleAndColumnEdges(page, 'settings', false);
      console.log(
        `Settings at ${String(viewport.width)}px: ${JSON.stringify({ scrolling, still })}`,
      );
      assert.ok(scrolling.room > 0, 'Settings did not scroll, so nothing was compared');
      assert.ok(still.room <= 0, `Settings still scrolls by ${String(still.room)}px`);
      assert.deepEqual(still.column, scrolling.column, 'the column moved when the bar came');
      assert.deepEqual(scrolling.title, scrolling.column, 'title and column apart (scrolling)');
      assert.deepEqual(still.title, still.column, 'title and column apart (not scrolling)');
      await page.context().close();
    });
  }

  it('a short screen at 1440px keeps the strip, and shows no bar in it', async () => {
    const page = await open('?seen=1', { width: 1440, height: 900 });
    await goTo(page, 'settings');
    const still = await titleAndColumnEdges(page, 'settings', false);
    assert.ok(still.room <= 0, `Settings still scrolls by ${String(still.room)}px`);
    assert.equal((await scrollBar(page, 'settings')).bar, 10, 'the strip is not kept');
    const colours = await stripColours(page, 'settings');
    console.log(`Settings at 1440px, not scrolling: the strip paints ${String(colours)} colour(s)`);
    assert.equal(colours, 1, 'something is drawn in the empty strip');
    await page.context().close();
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a screen that scrolls shows its thumb in the strip', async () => {
    const page = await open('?seen=1', { width: 1440, height: 900 });
    await goTo(page, 'settings');
    assert.ok((await titleAndColumnEdges(page, 'settings', true)).room > 0);
    assert.ok((await stripColours(page, 'settings')) > 1, 'the thumb was not seen');
    await page.context().close();
  });

  it('the check can fail: without the header’s matching edge the title is reported apart', async () => {
    const page = await open('?seen=1', { width: 1000, height: 700 });
    await goTo(page, 'settings');
    await page.evaluate(() => {
      const header = document.querySelector<HTMLElement>('[data-testid="view-settings"] header');
      if (header !== null) header.style.paddingRight = '24px';
    });
    const seen = await titleAndColumnEdges(page, 'settings', true);
    assert.notDeepEqual(seen.title, seen.column, 'a header without the edge still lined up');
    assert.equal(seen.column.right - seen.title.right, -10);
    await page.context().close();
  });
});

/**
 * Menu hints open to the right (L-439). A side-menu item's hint used to open
 * below the item, over the next one. `Hint.test.tsx` fakes the sizes and pins
 * the arithmetic; this hovers each item of the real rail WebKit draws at the
 * smallest window and measures where the tip lands: it starts right of every
 * menu item, sits level with the one hovered, stays 8px inside the window's
 * top and bottom, and covers no other menu item.
 */
const HINTED_MENU_ITEMS = MENU_ORDER.filter((item) => item !== 'nav-settings');

/** Hover one rail item and measure its tip. `asBelow` moves the tip to where `side="below"` puts it. */
async function menuHintProblems(page: Page, item: string, asBelow = false): Promise<string[]> {
  const selector = `[data-testid="sidebar"] [data-testid="${item}"]`;
  await page.hover(selector);
  // This item's own tip, open; the one left behind closes on its own.
  await page.waitForFunction((at) => {
    const id = document.querySelector(at)?.getAttribute('aria-describedby');
    return id != null && document.getElementById(id)?.hidden === false;
  }, selector);
  return page.evaluate(
    ({ id, below }) => {
      const rail = document.querySelector('[data-testid="sidebar"]');
      const mark = rail?.querySelector(`[data-testid="${id}"]`);
      const tip = document.getElementById(mark?.getAttribute('aria-describedby') ?? '');
      if (rail === null || mark == null || tip === null) return [`${id}: no rail, item or tip`];
      const at = mark.getBoundingClientRect();
      if (below) {
        // Where `side="below"` puts it: 6px under the item, centred across it.
        const width = tip.getBoundingClientRect().width;
        tip.style.top = `${String(at.bottom + 6)}px`;
        tip.style.left = `${String(Math.max(8, at.left + at.width / 2 - width / 2))}px`;
      }
      const box = tip.getBoundingClientRect();
      const items = [...rail.querySelectorAll('[data-testid^="nav-"]')];
      const problems: string[] = [];
      const menuRight = Math.max(...items.map((other) => other.getBoundingClientRect().right));
      if (box.left < menuRight - 0.5) {
        problems.push(
          `${id}: tip starts at ${String(box.left)}, inside the menu (${String(menuRight)})`,
        );
      }
      if (box.top < 8 - 0.5 || box.bottom > window.innerHeight - 8 + 0.5) {
        problems.push(`${id}: tip is not 8px inside the window's top and bottom`);
      } else if (
        box.top > 8.5 &&
        box.bottom < window.innerHeight - 8.5 &&
        Math.abs(box.top + box.height / 2 - (at.top + at.height / 2)) > 1
      ) {
        problems.push(`${id}: tip is not level with the item`);
      }
      for (const other of items) {
        if (other === mark) continue;
        const o = other.getBoundingClientRect();
        const across = Math.min(box.right, o.right) - Math.max(box.left, o.left);
        const down = Math.min(box.bottom, o.bottom) - Math.max(box.top, o.top);
        if (across > 0.5 && down > 0.5) {
          problems.push(`${id}: tip covers ${other.getAttribute('data-testid') ?? 'an item'}`);
        }
      }
      return problems;
    },
    { id: item, below: asBelow },
  );
}

describe('menu hints open to the right (L-439)', () => {
  it('at 1000×700 each menu item’s tip starts right of the menu, level with it, and covers no other item', async () => {
    const page = await open('?seen=1', { width: 1000, height: 700 });
    const problems: string[] = [];
    for (const item of HINTED_MENU_ITEMS) problems.push(...(await menuHintProblems(page, item)));
    console.log(
      `menu hints at 1000×700: ${String(HINTED_MENU_ITEMS.length)} hovered, ${JSON.stringify(problems)}`,
    );
    assert.equal(HINTED_MENU_ITEMS.length, 5);
    assert.deepEqual(problems, []);
    await page.context().close();
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: tips placed as side="below" are reported over the next item', async () => {
    const page = await open('?seen=1', { width: 1000, height: 700 });
    const problems: string[] = [];
    for (const item of HINTED_MENU_ITEMS) {
      problems.push(...(await menuHintProblems(page, item, true)));
    }
    for (const item of HINTED_MENU_ITEMS) {
      assert.ok(
        problems.some((line) => line.startsWith(`${item}: tip covers `)),
        `${item}'s tip below it was not flagged: ${JSON.stringify(problems)}`,
      );
    }
    await page.context().close();
  });
});

/**
 * One white panel inside the navy frame (L-454).
 *
 * From 768px up the shell is navy and every screen sits in one white panel,
 * the shell's `<main>`: 12px corners, 8px of navy above, right and below, and
 * none on the rail's side (a left gap would leave the Tracker board 0px spare
 * at 1000px). The corners are read from a screenshot, not from the style: a
 * radius with nothing clipping the header's white would still draw a square
 * corner. On a phone there is no panel: the view is white, edge to edge, above
 * the bottom bar.
 */
const PANEL_WINDOWS = [
  { width: 1280, height: 800 },
  { width: 1000, height: 700 },
  { width: 768, height: 700 },
] as const;

const PANEL_GAP = 8;

const PANEL_WHITE = 'rgb(255, 255, 255)';

const FRAME_NAVY = 'rgb(15, 32, 68)';

interface PanelLayout {
  readonly panel: Edges;
  readonly frame: Edges;
  readonly rail: number | null;
  readonly bar: number | null;
  readonly radius: string;
  readonly fill: string;
  readonly frameFill: string;
}

async function panelLayout(page: Page): Promise<PanelLayout> {
  return page.evaluate(() => {
    const main = document.querySelector('[data-testid="shell"] > main');
    const shell = document.querySelector('[data-testid="shell"]');
    if (main === null || shell === null) throw new Error('no shell or no <main>');
    const box = (element: Element) => {
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return { left, top, right, bottom };
    };
    const style = getComputedStyle(main);
    return {
      panel: box(main),
      frame: box(shell),
      rail:
        document.querySelector('[data-testid="sidebar"]')?.getBoundingClientRect().right ?? null,
      bar:
        document.querySelector('[data-testid="bottom-nav"]')?.getBoundingClientRect().top ?? null,
      radius: [
        style.borderTopLeftRadius,
        style.borderTopRightRadius,
        style.borderBottomRightRadius,
        style.borderBottomLeftRadius,
      ].join(' '),
      fill: style.backgroundColor,
      frameFill: getComputedStyle(shell).backgroundColor,
    };
  });
}

/** The colour of one screen pixel, as `rgb(r, g, b)`, read from a real screenshot. */
async function pixelAt(page: Page, x: number, y: number): Promise<string> {
  const png = (await page.screenshot({ clip: { x, y, width: 1, height: 1 } })).toString('base64');
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('no 2D canvas');
    context.drawImage(image, 0, 0);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    return `rgb(${String(r)}, ${String(g)}, ${String(b)})`;
  }, png);
}

/** What is wrong with the desktop panel, one line per problem. */
async function desktopPanelProblems(page: Page): Promise<string[]> {
  const seen = await panelLayout(page);
  const { panel, frame } = seen;
  const problems: string[] = [];
  const gaps = {
    top: panel.top - frame.top,
    right: frame.right - panel.right,
    bottom: frame.bottom - panel.bottom,
  };
  for (const [side, gap] of Object.entries(gaps)) {
    if (gap < 0.5) problems.push(`panel touches the window edge (${side})`);
    else if (Math.abs(gap - PANEL_GAP) > 0.5) problems.push(`${side} gap ${String(gap)}px, not 8`);
  }
  if (seen.rail === null) problems.push('no rail');
  else if (Math.abs(panel.left - seen.rail) > 0.5) {
    problems.push(
      `panel starts at ${String(panel.left)}px, the rail ends at ${String(seen.rail)}px`,
    );
  }
  if (seen.radius !== '12px 12px 12px 12px') problems.push(`corner radius ${seen.radius}`);
  if (seen.fill !== PANEL_WHITE) problems.push(`panel fill ${seen.fill}`);
  if (seen.frameFill !== FRAME_NAVY) problems.push(`frame fill ${seen.frameFill}`);
  // Each corner's outermost pixel lies outside a 12px arc: navy if it is clipped.
  const corners: Record<string, readonly [number, number]> = {
    'top left': [panel.left, panel.top],
    'top right': [panel.right - 1, panel.top],
    'bottom right': [panel.right - 1, panel.bottom - 1],
    'bottom left': [panel.left, panel.bottom - 1],
  };
  for (const [corner, [x, y]] of Object.entries(corners)) {
    const colour = await pixelAt(page, Math.round(x), Math.round(y));
    if (colour !== FRAME_NAVY) problems.push(`no round corner (${corner}: ${colour})`);
  }
  return problems;
}

describe('one white panel inside the navy frame (L-454)', () => {
  for (const viewport of PANEL_WINDOWS) {
    it(`at ${String(viewport.width)}×${String(viewport.height)} every screen is one white panel: 12px corners, 8px of navy above, right and below, none beside the menu`, async () => {
      const page = await open('?seen=1&entries=1', viewport);
      const report: string[] = [];
      for (const view of VIEWS) {
        await goTo(page, view);
        report.push(...(await desktopPanelProblems(page)).map((line) => `${view} — ${line}`));
      }
      console.log(
        `panel at ${String(viewport.width)}x${String(viewport.height)}: ${JSON.stringify(await panelLayout(page))}`,
      );
      assert.deepEqual(report, []);
      await page.context().close();
    });
  }

  it('at 375×812 there is no panel: the view is white, edge to edge, above the bar, and nothing scrolls sideways', async () => {
    const page = await open('?seen=1&entries=1', { width: 375, height: 812 });
    const report: string[] = [];
    for (const view of VIEWS) {
      await goTo(page, view);
      const seen = await panelLayout(page);
      const problems: string[] = [];
      if (seen.panel.left !== seen.frame.left || seen.panel.right !== seen.frame.right) {
        problems.push(`panel ${String(seen.panel.left)}–${String(seen.panel.right)}px`);
      }
      if (seen.radius !== '0px 0px 0px 0px') problems.push(`corner radius ${seen.radius}`);
      if (seen.fill !== PANEL_WHITE) problems.push(`view fill ${seen.fill}`);
      if (seen.frameFill === FRAME_NAVY) problems.push('the frame is navy on a phone');
      if (seen.rail !== null) problems.push('a rail on a phone');
      if (seen.bar === null || seen.bar < seen.panel.bottom - 0.5) problems.push('no bar below');
      problems.push(...(await sidewaysScroll(page)));
      report.push(...problems.map((line) => `${view} — ${line}`));
    }
    assert.deepEqual(report, []);
    await page.context().close();
  });

  it('at 1000×700 all five Tracker columns still fit inside the panel', async () => {
    const page = await openBoard('1', 1000, 700);
    const fit = await boardFit(page);
    console.log(`board in the panel at 1000px: ${JSON.stringify(fit)}`);
    assert.deepEqual(fit.problems, []);
    for (const column of fit.columns)
      assert.ok(column >= COLUMN_FLOOR - 0.5, `${String(column)}px`);
    await page.context().close();
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a panel with no margin, or with no radius, is reported', async () => {
    const page = await open('?seen=1', { width: 1000, height: 700 });
    const main = page.locator('[data-testid="shell"] > main');
    await main.evaluate((element) => {
      (element as HTMLElement).style.margin = '0';
    });
    const flush = await desktopPanelProblems(page);
    assert.ok(
      flush.some((line) => line.startsWith('panel touches the window edge')),
      `a flush panel went unreported: ${JSON.stringify(flush)}`,
    );
    await main.evaluate((element) => {
      (element as HTMLElement).style.cssText = 'border-radius:0';
    });
    const square = await desktopPanelProblems(page);
    assert.ok(
      square.some((line) => line.startsWith('no round corner')),
      `a square panel went unreported: ${JSON.stringify(square)}`,
    );
    await page.context().close();
  });
});
