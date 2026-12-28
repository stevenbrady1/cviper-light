/**
 * Rendered WebKit checks for Settings.
 *
 * One of the files that used to be `contrast-webkit.spec.ts`, split by screen
 * so two changes rarely edit the same test file (L-474). The harness, the
 * honest limits and how this runs are in `session.ts`.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { type Page } from 'playwright-core';
import { browser, DIST, goTo, open, origin, useHarness, VIEWPORTS } from './session.ts';
import {
  KEY_ROWS,
  landing,
  layoutSettled,
  openTypedSearch,
  openWhereToLook,
  PHONE,
  recordScrollRequests,
  scrollingSettled,
  scrollRequests,
  type SelectPair,
  settingsFoldMarkProblems,
  settingsFoldMarks,
  settingsWithRows,
  sidewaysOverflow,
  toggleRow,
  trackerSelectProblems,
  trackerSelects,
} from './shared.ts';

useHarness();

/**
 * The mono font cannot move Settings after a jump (L-364).
 *
 * The fix for the "known, separate" late shift that the L-353 Settings check
 * above describes. Settings' backup section shows `.json` in IBM Plex Mono.
 * On the narrow layout nothing had drawn that face before Settings did, so it
 * was fetched only then, after Settings had worked out where to scroll. The
 * fallback face's line box is a different height (0.5px on Windows, about 2px
 * on CI's Linux), so the section moved once the real face landed, and the
 * first jump into Settings stopped that far off. The desktop layout was never
 * affected: the side menu's "Ctrl N" labels draw the same face at startup.
 *
 * The fix has two parts. The app loads both Plex Mono faces as it starts
 * (`app/startupFonts.ts`), so no screen lays out before them; and the `.json`
 * code carries `leading-none`, so that one line's height does not depend on
 * any font's metrics, however late the font arrives.
 *
 * Every check here serves a DIFFERENT font in place of Plex Mono, so the face
 * that lands late is never the one a platform happens to fall back to. It was
 * the serif until that font left the app (L-414); it is Inter now, the only
 * other family that ships. Inter moves the line less than the serif did: with
 * both halves of the fix taken out, the phone check fails by half a pixel
 * (2042 against 2042.5, measured on Windows). The checks compare exact
 * heights, so half a pixel is enough.
 *
 * "Late" is made exact rather than raced: once the app has started, any Plex
 * Mono face asked for is HELD until the screen has settled, measured, and then
 * let through. A screen whose height then changes would have moved under the
 * user. Holding also keeps slow, unrelated content (a store loading) out of the
 * comparison, because both measurements are taken after it has arrived.
 */
const MONO_FACES = /\/fonts\/ibm-plex-mono-(400|500)-latin\.woff2$/;

const STAND_IN = join(DIST, 'fonts', 'inter-latin.woff2');

interface StandInApp {
  readonly page: Page;
  /** Every Plex Mono face the page asked for, in order. */
  readonly served: readonly string[];
  /** From now on, hold every Plex Mono face asked for until `release`. */
  holdLateFonts(): void;
  /** Let held faces through; returns the ones that were held. */
  release(): string[];
}

/** The app, started with every Plex Mono face it asks for answered by the stand-in. */
async function openWithMonoStandIn(
  viewport: { width: number; height: number },
  query = '?seen=1',
): Promise<StandInApp> {
  const context = await browser.newContext({
    viewport,
    colorScheme: 'light',
    reducedMotion: 'reduce',
  });
  const served: string[] = [];
  let held: string[] = [];
  let gate: Promise<void> | null = null;
  let open = (): void => undefined;
  await context.route(MONO_FACES, async (route) => {
    const path = new URL(route.request().url()).pathname;
    served.push(path);
    if (gate !== null) {
      held.push(path);
      await gate;
    }
    await route.fulfill({ status: 200, contentType: 'font/woff2', body: readFileSync(STAND_IN) });
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/${query}`);
  await page.waitForSelector('[data-testid="shell"]');
  // Startup is over only once everything the app asks for while starting has
  // landed. `fonts.ready` alone can settle before the first frame has even
  // asked for a face (a face is requested when text first needs it, and the
  // app's own requests run in an effect after the first paint), and anything
  // asked for after this point counts as late.
  await layoutSettled(page, { fonts: true });
  await page.evaluate(() => document.fonts.ready);
  assert.deepEqual(errors, [], 'the app threw while drawing');
  return {
    page,
    served,
    holdLateFonts: () => {
      gate = new Promise((done) => {
        open = done;
      });
    },
    release: () => {
      const was = held;
      held = [];
      gate = null;
      open();
      return was;
    },
  };
}

/** How tall everything above Job boards is: where the section starts in its column. */
async function aboveBoards(page: Page): Promise<number> {
  return page.evaluate(() => {
    const section = document.querySelector('[data-testid="boards-settings"]');
    const column = section?.closest('[data-content-column]');
    if (section === null || column === null || column === undefined) {
      throw new Error('no Job boards section in a content column');
    }
    return section.getBoundingClientRect().top - column.getBoundingClientRect().top;
  });
}

/**
 * The open screen, and every scroll area in it (either direction: the Tracker
 * board scrolls sideways): its content height, child by child.
 */
async function screenHeights(page: Page, view: string): Promise<string[]> {
  return page.evaluate((selector) => {
    const screen = document.querySelector(selector);
    if (screen === null) throw new Error(`no ${selector}`);
    const scrolls = (element: Element): boolean => {
      const style = getComputedStyle(element);
      return [style.overflowY, style.overflowX].some((o) => ['auto', 'scroll'].includes(o));
    };
    return [screen, ...[...screen.querySelectorAll('*')].filter(scrolls)].map(
      (area) =>
        `${area.getAttribute('data-testid') ?? area.tagName.toLowerCase()}: ` +
        `${String(area.scrollHeight)} / ` +
        [...area.children].map((child) => String(child.getBoundingClientRect().height)).join(','),
    );
  }, `[data-testid="view-${view}"]`);
}

/** The other screens, each in a fresh app so its first look is the one measured. */
const OTHER_VIEWS = ['profile', 'search', 'tracker', 'analysis', 'tailor'] as const;

describe('the mono font cannot move Settings after a jump (L-364)', () => {
  for (const [width, viewport] of Object.entries(VIEWPORTS)) {
    const padding = width === 'phone' ? 16 : 20;

    it(`Settings above Job boards is as tall before a late mono font as after, ${width}`, async () => {
      const app = await openWithMonoStandIn(viewport);
      app.holdLateFonts();
      await goTo(app.page, 'settings');
      await layoutSettled(app.page, { fonts: false });
      const before = await aboveBoards(app.page);
      const late = app.release();
      await layoutSettled(app.page, { fonts: true });
      const after = await aboveBoards(app.page);
      console.log(
        `Settings above Job boards (${width}): ${JSON.stringify({ before, after, late })}`,
      );
      // The stand-in really was drawn, or nothing here was tested.
      assert.ok(
        app.served.some((path) => path.includes('plex-mono-400')),
        `Plex Mono 400 was never asked for: ${JSON.stringify(app.served)}`,
      );
      assert.ok(before > 0, 'Job boards is at the top: nothing above it to measure');
      assert.equal(after, before, 'Job boards moved when the mono font landed');
      await app.page.context().close();
    });

    // The assertion L-353 had to leave out: where the section really stops,
    // after every font has landed.
    it(`Settings opened at Job boards stops the padding below the top, ${width}`, async () => {
      const app = await openWithMonoStandIn(viewport);
      await goTo(app.page, 'search');
      await openWhereToLook(app.page);
      await app.page.click('[data-testid="keyless-manage"]');
      await app.page.locator('[data-testid="nav-settings"][aria-current="page"]:visible').waitFor();
      await app.page.locator('[data-testid="boards-settings"]:focus').waitFor();
      await layoutSettled(app.page, { fonts: true });
      const seen = await landing(app.page, '[data-testid="boards-settings"]');
      console.log(`Settings landed at Job boards (${width}): ${JSON.stringify(seen)}`);
      assert.ok(seen.scrollTop > 0, 'Settings did not scroll at all');
      assert.ok(!seen.atEnd, 'the area ran out of room, so where it stopped proves nothing');
      assert.equal(seen.padding, padding);
      assert.equal(seen.gap, padding, 'Job boards did not stop the padding below the top');
      await app.page.context().close();
    });

    // NEGATIVE — no other screen changes height when a mono font lands after
    // it has drawn.
    it(`no other screen changes height when a mono font lands late, ${width}`, async () => {
      const report: string[] = [];
      for (const view of OTHER_VIEWS) {
        // An empty board has nothing to scroll; three applications do.
        const app = await openWithMonoStandIn(
          viewport,
          view === 'tracker' ? '?seen=1&entries=1' : '?seen=1',
        );
        // Tracker is where the app opens. Step away so it is drawn again.
        if (view === 'tracker') await goTo(app.page, 'profile');
        app.holdLateFonts();
        await goTo(app.page, view);
        await layoutSettled(app.page, { fonts: false });
        const before = await screenHeights(app.page, view);
        const late = app.release();
        await layoutSettled(app.page, { fonts: true });
        const after = await screenHeights(app.page, view);
        console.log(`${view} (${width}): ${JSON.stringify({ heights: after, late })}`);
        assert.ok(before.length > 1, `${view}: no scroll area measured: ${JSON.stringify(before)}`);
        if (JSON.stringify(after) !== JSON.stringify(before)) {
          report.push(`${view}: ${JSON.stringify(before)} → ${JSON.stringify(after)}`);
        }
        await app.page.context().close();
      }
      assert.deepEqual(report, []);
    });
  }

  // NEGATIVE — a check that cannot fail is not a check. A line above Job boards
  // that grows between the two measurements moves the section, and is caught.
  it('the check can fail: a line above Job boards growing after it settled is reported', async () => {
    const app = await openWithMonoStandIn(VIEWPORTS.phone);
    await goTo(app.page, 'settings');
    await layoutSettled(app.page, { fonts: true });
    const before = await aboveBoards(app.page);
    await app.page.evaluate(() => {
      const code = document.querySelector<HTMLElement>('[data-content-column] code');
      if (code === null) throw new Error('no code above Job boards');
      code.style.lineHeight = '40px';
    });
    await layoutSettled(app.page, { fonts: true });
    const after = await aboveBoards(app.page);
    assert.notEqual(after, before, `a taller line went unnoticed: ${String(before)}`);
    await app.page.context().close();
  });
});

/**
 * "What I have agreed to" cannot move Settings after a jump (L-410).
 *
 * The section sits above Job boards and learns its rows from the consent file,
 * which answers a moment after the screen has drawn. Opened from Search's
 * "Manage job boards", Settings has already scrolled to Job boards by then, so
 * three rows arriving above it would push the section down the screen — the
 * same fault as the late mono font (L-364), from a different cause.
 *
 * Two things keep the section still. With nothing agreed — almost everyone —
 * the empty line holds its place, unseen, before the file answers, so nothing
 * moves and Settings still asks its scroll area to move exactly once (the
 * L-353 check above). With rows, which are taller than that one line, Settings
 * scrolls to the section once more when they have drawn.
 *
 * "Late" is made exact: `?consentLate=1` holds the file's answer back until
 * well after the jump, and each check waits for the answer before it measures.
 * Even "on time" the answer lands after the jump, which is made as the screen
 * is first drawn.
 */
describe('"What I have agreed to" cannot move Settings after a jump (L-410)', () => {
  for (const [width, viewport] of Object.entries(VIEWPORTS)) {
    const padding = width === 'phone' ? 16 : 20;

    it(`nothing agreed, answer late: the empty line's place is held, so Job boards stays put and one scroll is asked for, ${width}`, async () => {
      const page = await open('?seen=1&consentLate=1', viewport);
      await goTo(page, 'search');
      await recordScrollRequests(page, '[data-testid="boards-settings"]');
      await openWhereToLook(page);
      await page.click('[data-testid="keyless-manage"]');
      await page.locator('[data-testid="nav-settings"][aria-current="page"]:visible').waitFor();
      await page.locator('[data-testid="boards-settings"]:focus').waitFor();

      // The file has not answered yet: nothing is said, and the line is unseen.
      const waiting = await page.evaluate(() => {
        const section = document.querySelector('[data-testid="settings-agreed"]');
        const held = section?.querySelector('p[aria-hidden="true"]');
        return {
          said: section?.querySelector('[data-testid="settings-agreed-empty"]') !== null,
          held:
            held === null || held === undefined
              ? null
              : { visibility: getComputedStyle(held).visibility, height: held.clientHeight },
        };
      });
      assert.equal(waiting.said, false, 'the file answered before the check looked: not "late"');
      assert.equal(waiting.held?.visibility, 'hidden');
      assert.ok((waiting.held?.height ?? 0) > 0, 'the held line takes no room');
      const before = await aboveBoards(page);

      const empty = page.locator('[data-testid="settings-agreed-empty"]');
      await empty.waitFor();
      await layoutSettled(page, { fonts: true });
      assert.equal(await aboveBoards(page), before, 'Job boards moved when the answer landed');
      assert.equal(
        await empty.evaluate((line) => line.clientHeight),
        waiting.held?.height,
        'the line said is not the height that was held for it',
      );

      const requests = await scrollRequests(page);
      const seen = await landing(page, '[data-testid="boards-settings"]');
      console.log(
        `Settings at Job boards, nothing agreed, late (${width}): ${JSON.stringify({ requests, landed: seen })}`,
      );
      assert.equal(requests.length, 1, 'Settings did not ask its scroll area to move once');
      assert.ok(!seen.atEnd, 'the area ran out of room, so where it stopped proves nothing');
      assert.equal(seen.gap, padding, 'Job boards did not stop the padding below the top');
      await page.context().close();
    });

    for (const [when, late] of [
      ['on time', ''],
      ['late', '&consentLate=1'],
    ] as const) {
      it(`Settings opened at Job boards stops the padding below the top, three agreed, answer ${when}, ${width}`, async () => {
        const page = await open(`?seen=1&consent=openai,google,mistral${late}`, viewport);
        await goTo(page, 'search');
        await openWhereToLook(page);
        await page.click('[data-testid="keyless-manage"]');
        await page.locator('[data-testid="nav-settings"][aria-current="page"]:visible').waitFor();
        await page.locator('[data-testid="boards-settings"]:focus').waitFor();
        // The rows have arrived, above the section the screen jumped to.
        await page.locator('[data-testid="analysis-consent-status-mistral"]').waitFor({
          state: 'attached',
        });
        await layoutSettled(page, { fonts: true });
        const seen = await landing(page, '[data-testid="boards-settings"]');
        console.log(
          `Settings landed at Job boards, three agreed, ${when} (${width}): ${JSON.stringify(seen)}`,
        );
        assert.ok(seen.scrollTop > 0, 'Settings did not scroll at all');
        assert.ok(!seen.atEnd, 'the area ran out of room, so where it stopped proves nothing');
        assert.equal(seen.padding, padding);
        assert.equal(seen.gap, padding, 'Job boards did not stop the padding below the top');
        await page.context().close();
      });
    }
  }
});

/**
 * Settings key rows (L-390).
 *
 * Each AI provider, "Your own AI service" and the two job boards are short rows
 * on the browser's own fold (`<details>`). jsdom keeps a closed fold's content
 * drawn, focusable and clickable, and does not open one on Enter, so a row that
 * never opens passes every unit test. Only a real engine can say that the title
 * is one line, that Enter opens it, and that the Reed jump lands on a button a
 * person can see.
 */
const ROW_WINDOWS = {
  smallest: { width: 1000, height: 700 },
  desktop: { width: 1280, height: 800 },
  wide: { width: 1440, height: 900 },
  phone: { width: 375, height: 700 },
} as const;

/**
 * What is wrong with the closed rows. Empty means all is well: each title is
 * 44px to `tallest`px, and nothing reaches past the window or scrolls sideways.
 */
async function keyRowProblems(page: Page, tallest: number): Promise<string[]> {
  return page.evaluate(
    ({ selector, max }) => {
      const problems: string[] = [];
      const rows = [...document.querySelectorAll<HTMLDetailsElement>(selector)];
      if (rows.length !== 9) problems.push(`${String(rows.length)} rows drawn, not 9`);
      for (const row of rows) {
        const name = row.dataset.testid ?? '?';
        const title = row.querySelector('summary');
        if (title === null) {
          problems.push(`${name}: no title`);
          continue;
        }
        const box = title.getBoundingClientRect();
        if (row.open) problems.push(`${name}: open`);
        if (box.height < 44 || box.height > max) {
          problems.push(`${name}: title is ${String(box.height)}px tall`);
        }
        if (box.right > document.documentElement.clientWidth) {
          problems.push(`${name}: reaches ${String(box.right)}px, past the window`);
        }
      }
      const area = document.querySelector('[data-testid="view-settings"] .overflow-y-auto');
      for (const scroller of [document.documentElement, area]) {
        if (scroller !== null && scroller.scrollWidth > scroller.clientWidth) {
          problems.push(`${scroller.tagName.toLowerCase()} scrolls sideways`);
        }
      }
      return problems;
    },
    { selector: KEY_ROWS, max: tallest },
  );
}

/** Every closed title's height, for the log. */
async function keyRowHeights(page: Page): Promise<Record<string, number>> {
  return page.evaluate((selector) => {
    const out: Record<string, number> = {};
    for (const row of document.querySelectorAll<HTMLDetailsElement>(selector)) {
      out[row.dataset.testid ?? '?'] =
        row.querySelector('summary')?.getBoundingClientRect().height ?? 0;
    }
    return out;
  }, KEY_ROWS);
}

/** Whether the row with this test id is open. */
async function rowOpen(page: Page, testId: string): Promise<boolean> {
  return page
    .locator(`[data-testid="${testId}"]`)
    .evaluate((row) => (row as HTMLDetailsElement).open);
}

describe('Settings key rows (L-390)', () => {
  for (const [name, viewport] of Object.entries(ROW_WINDOWS)) {
    // Two lines are allowed on a phone: the model may wrap under the name.
    const tallest = name === 'phone' ? 76 : 56;
    const size = `${String(viewport.width)}×${String(viewport.height)}`;

    it(`every closed row is one title line, 44 to ${String(tallest)}px, nothing past the window, at ${size}`, async () => {
      const page = await settingsWithRows(viewport);
      console.log(`key rows (${size}): ${JSON.stringify(await keyRowHeights(page))}`);
      assert.deepEqual(await keyRowProblems(page, tallest), []);
      await page.context().close();
    });

    it(`with every key saved, the model shows in the title and the row still fits, at ${size}`, async () => {
      const page = await settingsWithRows(viewport, '?seen=1&results=1');
      await page.locator('[data-testid="ai-key-row-model-google"]').waitFor();
      const title = await page.locator('[data-testid="ai-key-row-google"] > summary').textContent();
      console.log(
        `key rows, all saved (${size}): ${JSON.stringify(await keyRowHeights(page))} — ${String(title)}`,
      );
      assert.match(title ?? '', /^Google Gemini\s*gemini\S*\s*Key saved$/);
      assert.deepEqual(await keyRowProblems(page, tallest), []);
      await page.context().close();
    });
  }

  it('a real Tab reaches the OpenAI row, Enter opens it and the key box is visible; Space closes it', async () => {
    const page = await open('?seen=1', ROW_WINDOWS.smallest);
    await goTo(page, 'settings');
    await page.waitForSelector('[data-testid="ai-key-row-openai"]');
    const box = page.locator('[data-testid="ai-key-input-openai"]');
    assert.equal(await box.isVisible(), false, 'the key box shows while the row is closed');

    let reached = false;
    for (let presses = 0; presses < 80 && !reached; presses += 1) {
      await page.keyboard.press('Tab');
      reached = await page.evaluate(
        () =>
          document.activeElement ===
          document.querySelector('[data-testid="ai-key-row-openai"] > summary'),
      );
    }
    assert.ok(reached, 'Tab never reached the OpenAI row');

    await page.keyboard.press('Enter');
    await page.locator('[data-testid="ai-key-input-openai"]:visible').waitFor();
    assert.equal(await rowOpen(page, 'ai-key-row-openai'), true);
    // Only that row: the next one is still closed.
    assert.equal(await page.locator('[data-testid="ai-key-input-anthropic"]').isVisible(), false);

    await page.keyboard.press(' ');
    await box.waitFor({ state: 'hidden' });
    assert.equal(await rowOpen(page, 'ai-key-row-openai'), false);
    await page.context().close();
  });

  for (const [name, viewport] of [
    ['1000×700', ROW_WINDOWS.smallest],
    ['375×700', ROW_WINDOWS.phone],
  ] as const) {
    it(`from Search, "Get a free Reed key" lands on a visible, focused Reed button inside an open row, ${name}`, async () => {
      const page = await openTypedSearch(viewport);
      await page.click('[data-testid="search-get-reed-key"]');
      await page.locator('[data-testid="nav-settings"][aria-current="page"]:visible').waitFor();
      await page.locator('[data-testid="key-signup-reed"]:visible:focus').waitFor();
      await scrollingSettled(page);
      const seen = await page.evaluate(() => {
        const button = document.querySelector('[data-testid="key-signup-reed"]');
        const area = document.querySelector('[data-testid="view-settings"] .overflow-y-auto');
        if (button === null || area === null) return null;
        const box = button.getBoundingClientRect();
        const room = area.getBoundingClientRect();
        const onTop = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        const open = (id: string): boolean =>
          (document.querySelector(`[data-testid="${id}"]`) as HTMLDetailsElement | null)?.open ??
          false;
        return {
          focused: document.activeElement === button,
          reedOpen: open('key-row-reed'),
          adzunaOpen: open('key-row-adzuna'),
          inArea: box.height > 0 && box.top >= room.top && box.bottom <= room.bottom,
          onTop: onTop !== null && button.contains(onTop),
        };
      });
      console.log(`Reed jump (${name}): ${JSON.stringify(seen)}`);
      assert.deepEqual(seen, {
        focused: true,
        reedOpen: true,
        adzunaOpen: false,
        inArea: true,
        onTop: true,
      });
      await page.context().close();
    });
  }

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a row forced to two lines at 1000px is reported', async () => {
    const page = await settingsWithRows(ROW_WINDOWS.smallest);
    await page.evaluate(() => {
      const heading = document.querySelector('[data-testid="ai-key-row-mistral"] h3');
      if (heading !== null) heading.textContent = 'Mistral '.repeat(30).trim();
    });
    const problems = await keyRowProblems(page, 56);
    assert.ok(
      problems.some((line) => line.startsWith('ai-key-row-mistral: title is')),
      `the two-line row was not flagged: ${JSON.stringify(problems)}`,
    );
    await page.context().close();
  });

  it('the check can fail: an open row is reported', async () => {
    const page = await settingsWithRows(ROW_WINDOWS.smallest);
    await page.click('[data-testid="ai-key-row-grok"] > summary');
    const problems = await keyRowProblems(page, 56);
    assert.ok(
      problems.includes('ai-key-row-grok: open'),
      `the open row was not flagged: ${JSON.stringify(problems)}`,
    );
    await page.context().close();
  });
});

describe('Settings folds draw the shared mark, and only an open fold turns it (L-462)', () => {
  for (const viewport of [PHONE, { width: 768, height: 1024 }, { width: 1280, height: 800 }]) {
    const label = `${String(viewport.width)}×${String(viewport.height)}`;
    it(`at ${label} "Job-board keys" open turns its mark only; Reed turns when it opens`, async () => {
      const page = await settingsWithRows(viewport);
      const keysOpen = await settingsFoldMarks(page);
      console.log(`Settings fold marks at ${label}: ${JSON.stringify(keysOpen)}`);
      assert.deepEqual(settingsFoldMarkProblems(keysOpen), []);
      assert.equal(keysOpen.find((each) => each.id === 'settings-advanced')?.rotate, '90deg');
      assert.equal(keysOpen.find((each) => each.id === 'key-row-reed')?.rotate, 'none');

      await toggleRow(page, 'key-row-reed', true);
      const reedOpen = await settingsFoldMarks(page);
      assert.equal(reedOpen.find((each) => each.id === 'key-row-reed')?.rotate, '90deg');
      assert.equal(reedOpen.find((each) => each.id === 'key-row-adzuna')?.rotate, 'none');
      assert.deepEqual(settingsFoldMarkProblems(reedOpen), []);
      assert.deepEqual(await sidewaysOverflow(page), []);
      await page.context().close();
    });
  }

  it("an AI row's mark turns when it opens, and back when it closes", async () => {
    const page = await settingsWithRows({ width: 1280, height: 800 });
    const openai = async (): Promise<string | undefined> =>
      (await settingsFoldMarks(page)).find((each) => each.id === 'ai-key-row-openai')?.rotate;
    assert.equal(await openai(), 'none');
    await toggleRow(page, 'ai-key-row-openai', true);
    assert.equal(await openai(), '90deg');
    await toggleRow(page, 'ai-key-row-openai', false);
    assert.equal(await openai(), 'none');
    assert.deepEqual(settingsFoldMarkProblems(await settingsFoldMarks(page)), []);
    await page.context().close();
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a closed row turned with the open fold, the browser mark and a half-pixel row are reported', async () => {
    const page = await settingsWithRows({ width: 1280, height: 800 });
    await page.evaluate(() => {
      const reed = document.querySelector<HTMLElement>('[data-testid="key-row-reed"] > summary');
      const adzuna = document.querySelector<HTMLElement>(
        '[data-testid="key-row-adzuna"] > summary',
      );
      if (reed === null || adzuna === null) throw new Error('no job-board rows');
      (reed.firstElementChild as HTMLElement).style.rotate = '90deg';
      adzuna.style.listStyleType = 'disclosure-closed';
      adzuna.style.minHeight = '44.5px';
    });
    const problems = settingsFoldMarkProblems(await settingsFoldMarks(page));
    for (const expected of [
      'key-row-reed is closed but its mark is turned 90deg',
      'key-row-adzuna asks for a "disclosure-closed" mark',
      'key-row-adzuna: title is 44.5px, not a whole pixel',
    ]) {
      assert.ok(
        problems.some((line) => line.startsWith(expected)),
        `"${expected}" was not reported: ${JSON.stringify(problems)}`,
      );
    }
    await page.context().close();
  });
});

/**
 * The Settings, job-board and Tailor drop-downs draw the same arrow as Search
 * (L-468). Measured as the Tracker's are (L-467): `appearance: none`, one arrow,
 * a press on the arrow reaches the select, and as tall as the text box above it
 * in whole pixels. "A space in the search becomes" keeps its natural width, and
 * Tailor's small picker stays inside its row. With an AI key row open, every
 * closed key row is still a whole 44px or more (L-364).
 */
async function settingsWithKeyOpen(viewport: { width: number; height: number }): Promise<Page> {
  const page = await settingsWithRows(viewport);
  await toggleRow(page, 'ai-key-row-openai', true);
  await page.waitForSelector('#ai-model-openai');
  await page.click('[data-testid="boards-add-open"]');
  await page.waitForSelector('#boards-new-encoding');
  return page;
}

const SETTINGS_SELECTS: readonly SelectPair[] = [
  ['ai-model-openai', 'ai-key-input-openai'],
  ['boards-new-encoding', 'boards-new-label'],
];

/**
 * "A space in the search becomes" keeps its natural width: never past the text
 * box above it, and on a wide window (`roomy`) narrower than it, not stretched.
 * On a phone its long option fills the column, and `max-w-full` stops it there.
 */
async function encodingWidthProblems(page: Page, roomy: boolean): Promise<string[]> {
  return page.evaluate((wide) => {
    const select = document.getElementById('boards-new-encoding')!.getBoundingClientRect();
    const box = document.getElementById('boards-new-label')!.getBoundingClientRect();
    const problems: string[] = [];
    if (select.right > box.right + 0.5) {
      problems.push(`boards-new-encoding reaches ${String(select.right)}px, past its text box`);
    }
    if (wide && select.width >= box.width) {
      problems.push(
        `boards-new-encoding is stretched: ${String(select.width)}px, its text box's width`,
      );
    }
    return problems;
  }, roomy);
}

/** Tailor on a finished draft whose job has an application, so its picker is drawn. */
async function tailorPicker(viewport: { width: number; height: number }): Promise<Page> {
  const page = await open('?seen=1&draft=applied', viewport);
  await goTo(page, 'tailor');
  await page.waitForSelector('[data-testid="tailor-application"]');
  // The picker has a test id but no id, and the measure reads ids.
  await page.evaluate(() => {
    document.querySelector('[data-testid="tailor-application"]')!.id = 'tailor-application';
  });
  return page;
}

/** The small picker against its row: nothing past the row's right edge. */
async function pickerRowProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const select = document.getElementById('tailor-application')!;
    const row = select.parentElement!.parentElement!.getBoundingClientRect();
    const box = select.getBoundingClientRect();
    return box.right <= row.right + 0.5
      ? []
      : [
          `tailor-application reaches ${String(box.right)}px, past its row at ${String(row.right)}px`,
        ];
  });
}

describe('Settings, job-board and Tailor drop-downs draw the same arrow as Search (L-468)', () => {
  for (const viewport of [PHONE, { width: 768, height: 1024 }, { width: 1280, height: 800 }]) {
    const label = `${String(viewport.width)}×${String(viewport.height)}`;

    it(`at ${label} "AI model" and "A space in the search becomes" draw one arrow, as tall as a text box, and the key rows stay whole`, async () => {
      const page = await settingsWithKeyOpen(viewport);
      const seen = await trackerSelects(page, SETTINGS_SELECTS);
      console.log(`Settings drop-downs at ${label}: ${JSON.stringify(seen)}`);
      assert.deepEqual(trackerSelectProblems(seen), []);
      assert.deepEqual(await encodingWidthProblems(page, viewport.width === 1280), []);
      assert.deepEqual(settingsFoldMarkProblems(await settingsFoldMarks(page)), []);
      await page.context().close();
    });

    it(`at ${label} Tailor's small picker draws one arrow, in whole pixels, inside its row`, async () => {
      const page = await tailorPicker(viewport);
      // Its own pair: it is smaller than a text box on purpose (FIELD_SELECT_COMPACT).
      const seen = await trackerSelects(page, [['tailor-application', 'tailor-application']]);
      console.log(`Tailor application picker at ${label}: ${JSON.stringify(seen)}`);
      assert.deepEqual(trackerSelectProblems(seen), []);
      assert.ok(seen[0]!.height < 38, `the small picker is ${String(seen[0]!.height)}px tall`);
      assert.deepEqual(await pickerRowProblems(page), []);
      assert.deepEqual(await sidewaysOverflow(page), []);
      await page.context().close();
    });
  }

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: the browser look, a full-width encoding picker, a half-pixel picker and one past its row are reported', async () => {
    const settings = await settingsWithKeyOpen({ width: 1280, height: 800 });
    await settings.evaluate(() => {
      document.getElementById('ai-model-openai')!.style.appearance = 'auto';
      document.getElementById('boards-new-encoding')!.style.width = '2000px';
    });
    const problems = [
      ...trackerSelectProblems(await trackerSelects(settings, SETTINGS_SELECTS)),
      ...(await encodingWidthProblems(settings, true)),
    ];
    await settings.context().close();

    const tailor = await tailorPicker({ width: 1280, height: 800 });
    await tailor.evaluate(() => {
      const picker = document.getElementById('tailor-application')!;
      picker.style.height = '30.5px';
      picker.style.minWidth = '2000px';
    });
    problems.push(
      ...trackerSelectProblems(
        await trackerSelects(tailor, [['tailor-application', 'tailor-application']]),
      ),
      ...(await pickerRowProblems(tailor)),
    );
    await tailor.context().close();

    for (const expected of [
      "ai-model-openai draws the browser's own look",
      'boards-new-encoding is stretched',
      'tailor-application is 30.5px tall, not a whole pixel',
      'tailor-application reaches',
    ]) {
      assert.ok(
        problems.some((line) => line.startsWith(expected)),
        `"${expected}" was not reported: ${JSON.stringify(problems)}`,
      );
    }
  });
});
