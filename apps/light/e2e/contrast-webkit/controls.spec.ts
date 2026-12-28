/**
 * Rendered WebKit checks for shared controls: marks, hints, error boxes, buttons, folds and tick boxes.
 *
 * One of the files that used to be `contrast-webkit.spec.ts`, split by screen
 * so two changes rarely edit the same test file (L-475). The harness, the
 * honest limits and how this runs are in `session.ts`.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type Page } from 'playwright-core';
import { goTo, open, useHarness } from './session.ts';
import {
  atsTableOverflow,
  MARK_WINDOWS,
  openHintSheet,
  openMarks,
  openSample,
  PHONE,
  settingsFoldMarkProblems,
  settingsFoldMarks,
  settingsWithRows,
  sidewaysOverflow,
  tailorWithDraft,
  toggleRow,
} from './shared.ts';

useHarness();

/**
 * A long unbroken word in an error message wraps (L-374).
 *
 * An error that carries a file path or a web address has a "word" with no
 * spaces in it. Nothing told the error strips (`ui/ErrorBox.tsx`, L-368) to
 * break such a word, so in a narrow window it ran on past the strip's edge.
 * Measured on `main` before the fix, with a 200-character Windows path:
 *   - the page itself never scrolled sideways: the shell clips (`overflow-x:
 *     clip`). The text was simply CUT OFF at the window's edge, unreadable.
 *   - Tracker's strip is a row with Retry at the end. The path would not let
 *     its span shrink (a flex item is never narrower than its longest word), so
 *     Retry was pushed out to x≈1680 at 375px: off screen, and not pressable.
 *   - the box inside a panel spilled out of the panel, and the Settings scroll
 *     area grew a sideways scroll.
 *
 * The fix is `break-words` on every shape (a word breaks only when it cannot
 * fit on a line of its own), and `min-w-0` on the span holding a row strip's
 * message, so it can be narrower than that word.
 *
 * jsdom does no layout, so only a real engine can see any of this. The checks
 * also draw a REFERENCE: a copy of the same strip with the fix's classes taken
 * off, next to it in the same place. That is what `main` drew, so "an ordinary
 * sentence wraps exactly as before" is a comparison on the same machine and
 * fonts, not a pixel count that would differ on CI's Linux.
 */
const LONG_PATH = ((): string => {
  let path = 'C:\\Users\\someone\\AppData\\Roaming\\com.cviper.light\\backups';
  while (path.length < 195) path += '\\NestedFolder';
  return `${path.slice(0, 195)}.json`;
})();

const ORDINARY =
  'The database is locked by another copy of CViper. Close the other copy, then open this ' +
  'one again so your board can be read.';

/** The classes the fix adds: on the strip itself, and on a row strip's message span. */
const WRAP_FIX = { strip: ['break-words'], span: ['min-w-0'] } as const;

const ERROR_WIDTHS = [375, 1000] as const;

interface ErrorLayout {
  readonly viewport: number;
  readonly strip: { readonly left: number; readonly right: number; readonly height: number };
  /** How far the page scrolls sideways. 0 is none. */
  readonly pageScroll: number;
  /** The element holding the words: the strip, or a row strip's span. */
  readonly message: {
    readonly scrollWidth: number;
    readonly clientWidth: number;
    readonly width: number;
    /**
     * How far the furthest word reaches past the right of the message's content
     * box. `scrollWidth` alone misses words running into the padding.
     */
    readonly overrun: number;
  };
  /** The message and everything around it, out to the page, whose content is wider than it. */
  readonly wider: readonly string[];
  readonly button: {
    readonly left: number;
    readonly right: number;
    readonly width: number;
    /** A click at the button's centre lands on the button. */
    readonly onTop: boolean;
  } | null;
}

async function errorLayout(page: Page, testId: string): Promise<ErrorLayout> {
  return page.evaluate((id) => {
    const strip = document.querySelector(`[data-testid="${id}"]`);
    if (strip === null) throw new Error(`no ${id}`);
    const message = strip.querySelector(':scope > span') ?? strip;
    const wider: string[] = [];
    for (let node: Element | null = message; node !== null; node = node.parentElement) {
      if (node.scrollWidth > node.clientWidth) {
        const name = node.getAttribute('data-testid') ?? node.tagName.toLowerCase();
        wider.push(`${name}: ${String(node.scrollWidth - node.clientWidth)}px wider than it is`);
      }
    }
    const style = getComputedStyle(message);
    const contentRight =
      message.getBoundingClientRect().right -
      parseFloat(style.paddingRight) -
      parseFloat(style.borderRightWidth);
    let furthest = -Infinity;
    const walker = document.createTreeWalker(message, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      for (const word of (node.textContent ?? '').matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        for (const rect of range.getClientRects()) furthest = Math.max(furthest, rect.right);
      }
    }
    const box = strip.getBoundingClientRect();
    const button = strip.querySelector('button');
    let pressable: ErrorLayout['button'] = null;
    if (button !== null) {
      const at = button.getBoundingClientRect();
      const hit = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
      pressable = {
        left: at.left,
        right: at.right,
        width: at.width,
        onTop: hit !== null && button.contains(hit),
      };
    }
    const root = document.documentElement;
    return {
      viewport: window.innerWidth,
      strip: { left: box.left, right: box.right, height: box.height },
      pageScroll: root.scrollWidth - root.clientWidth,
      message: {
        scrollWidth: message.scrollWidth,
        clientWidth: message.clientWidth,
        width: message.getBoundingClientRect().width,
        overrun: furthest === -Infinity ? 0 : Math.max(0, furthest - contentRight),
      },
      wider,
      button: pressable,
    };
  }, testId);
}

/**
 * Put a copy of the strip straight after it, with the fix's classes taken off:
 * what `main` drew, in the same place, with the same fonts. Not an alert, so a
 * screen reader is not told twice. Its test id is `<id>-reference`.
 */
async function drawReference(page: Page, testId: string): Promise<string> {
  await page.evaluate(
    ({ id, fix }) => {
      const strip = document.querySelector(`[data-testid="${id}"]`);
      if (strip === null) throw new Error(`no ${id}`);
      const copy = strip.cloneNode(true) as Element;
      copy.setAttribute('data-testid', `${id}-reference`);
      copy.removeAttribute('role');
      copy.classList.remove(...fix.strip);
      copy.querySelector(':scope > span')?.classList.remove(...fix.span);
      strip.after(copy);
    },
    { id: testId, fix: WRAP_FIX },
  );
  return `${testId}-reference`;
}

/** The word each line starts with: where a sentence wraps. */
async function lineStarts(page: Page, testId: string): Promise<string[]> {
  return page.evaluate((id) => {
    const strip = document.querySelector(`[data-testid="${id}"]`);
    if (strip === null) throw new Error(`no ${id}`);
    const message = strip.querySelector(':scope > span') ?? strip;
    const walker = document.createTreeWalker(message, NodeFilter.SHOW_TEXT);
    const starts: string[] = [];
    let lastTop: number | null = null;
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.textContent ?? '';
      for (const word of text.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + 1);
        const top = Math.round(range.getBoundingClientRect().top);
        if (top !== lastTop) starts.push(word[0]);
        lastTop = top;
      }
    }
    return starts;
  }, testId);
}

/** Everything in the strip, its words included, is inside the strip and the window. */
function assertFits(name: string, seen: ErrorLayout): void {
  console.log(`${name}: ${JSON.stringify(seen)}`);
  assert.ok(seen.strip.right <= seen.viewport, `${name}: the strip runs past the window's edge`);
  assert.equal(seen.pageScroll, 0, `${name}: the page scrolls sideways`);
  assert.ok(
    seen.message.scrollWidth <= seen.message.clientWidth,
    `${name}: the words run ${String(seen.message.scrollWidth - seen.message.clientWidth)}px past the strip`,
  );
  // Sub-pixel rounding only: a letter that runs over is several pixels.
  assert.ok(
    seen.message.overrun < 0.5,
    `${name}: the words run ${String(seen.message.overrun)}px into the padding or past it`,
  );
  assert.deepEqual(seen.wider, [], `${name}: something around the message got wider`);
}

/** Tracker, with the board failing to load: its row strip, with Retry. */
async function trackerFailing(width: number, message: string): Promise<Page> {
  const page = await open(`?seen=1&trackerLoadError=${encodeURIComponent(message)}`, {
    width,
    height: 800,
  });
  await page.waitForSelector('[data-testid="tracker-error"] button');
  return page;
}

/** Profile, with the profile failing to load: its plain strip. */
async function profileFailing(width: number, message: string): Promise<Page> {
  const page = await open(`?seen=1&profileLoadError=${encodeURIComponent(message)}`, {
    width,
    height: 800,
  });
  await goTo(page, 'profile');
  await page.waitForSelector('[data-testid="profile-error"]');
  return page;
}

interface Mount {
  readonly variant: 'strip' | 'box';
  readonly layout?: 'row';
  readonly testId: string;
  readonly message: string;
}

/**
 * The app's own `ErrorBox`, drawn where that shape lives: a strip straight
 * under Profile's header, a box at the end of the AI key panel in Settings
 * (where that panel's own hand-built error box sits).
 */
async function mountErrorBox(page: Page, box: Mount): Promise<void> {
  await page.evaluate((props) => {
    const into = document.createElement('div');
    if (props.variant === 'box') {
      document.querySelector('[data-testid="ai-key-setup"]')?.append(into);
    } else {
      const screen = document.querySelector('[data-testid="view-profile"]');
      screen?.insertBefore(into, screen.children[1] ?? null);
    }
    if (!into.isConnected) throw new Error(`nowhere to draw ${props.testId}`);
    (
      window as unknown as { __mountErrorBox: (into: Element, box: unknown) => void }
    ).__mountErrorBox(into, props.variant === 'box' ? { ...props, gapAbove: 'mt-3' } : props);
  }, box);
  await page.waitForSelector(`[data-testid="${box.testId}"]`, { state: 'attached' });
}

async function settingsPanel(width: number): Promise<Page> {
  const page = await open('?seen=1', { width, height: 800 });
  await goTo(page, 'settings');
  await page.waitForSelector('[data-testid="ai-key-setup"]');
  return page;
}

async function profileScreen(width: number): Promise<Page> {
  const page = await open('?seen=1', { width, height: 800 });
  await goTo(page, 'profile');
  return page;
}

describe('a long unbroken word in an error message wraps (L-374)', () => {
  it('the path is 200 characters with nowhere a browser may break it', () => {
    assert.equal(LONG_PATH.length, 200);
    // No space, hyphen or slash: letters, colons, dots and backslashes only.
    assert.match(LONG_PATH, /^[A-Za-z:.\\]+$/);
  });

  for (const width of ERROR_WIDTHS) {
    const px = `${String(width)}px`;

    it(`the strip under Profile's header keeps the path inside the window at ${px}`, async () => {
      const page = await profileFailing(width, LONG_PATH);
      assertFits(`profile strip, path (${px})`, await errorLayout(page, 'profile-error'));
      // The message is whole: the path, then the words after it.
      assert.equal(
        await page.locator('[data-testid="profile-error"]').textContent(),
        `${LONG_PATH} Your data is still on this machine.`,
      );
      await page.context().close();
    });

    it(`Tracker's strip keeps the path inside, with Retry on screen and pressable, at ${px}`, async () => {
      const page = await trackerFailing(width, LONG_PATH);
      const seen = await errorLayout(page, 'tracker-error');
      assertFits(`tracker strip, path (${px})`, seen);
      assert.ok(seen.button !== null, 'no Retry button');
      assert.ok(
        seen.button.left >= 0 && seen.button.right <= seen.viewport,
        `Retry is not inside the window: ${JSON.stringify(seen.button)}`,
      );
      assert.ok(seen.button.onTop, 'something else is over Retry');
      // As wide as with an ordinary message: the path did not squash it.
      const ordinary = await trackerFailing(width, ORDINARY);
      assert.equal(
        seen.button.width,
        (await errorLayout(ordinary, 'tracker-error')).button?.width,
        'Retry was squashed',
      );
      await ordinary.context().close();
      // And it can really be pressed. The board fails again, so the strip stays.
      await page.locator('[data-testid="tracker-error"] button').click({ timeout: 5000 });
      await page.waitForSelector('[data-testid="tracker-error"] button:has-text("Retry")');
      await page.context().close();
    });

    it(`the box inside a Settings panel keeps the path inside at ${px}`, async () => {
      const page = await settingsPanel(width);
      await mountErrorBox(page, { variant: 'box', testId: 'probe-box', message: LONG_PATH });
      assertFits(`panel box, path (${px})`, await errorLayout(page, 'probe-box'));
      await page.context().close();
    });

    // NEGATIVE — the fix may change nothing else. An ordinary sentence wraps at
    // the same words, and the strip is the same height, as without the fix.
    it(`NEGATIVE: an ordinary sentence wraps exactly as before, in all three shapes, at ${px}`, async () => {
      const box = await settingsPanel(width);
      await mountErrorBox(box, { variant: 'box', testId: 'probe-box', message: ORDINARY });
      const shapes = [
        { page: await profileFailing(width, ORDINARY), id: 'profile-error' },
        { page: await trackerFailing(width, ORDINARY), id: 'tracker-error' },
        { page: box, id: 'probe-box' },
      ];
      for (const { page, id } of shapes) {
        const reference = await drawReference(page, id);
        const now = await errorLayout(page, id);
        const before = await errorLayout(page, reference);
        const starts = await lineStarts(page, id);
        console.log(
          `${id}, ordinary sentence (${px}): height ${String(now.strip.height)}, ` +
            `lines start ${JSON.stringify(starts)}`,
        );
        assertFits(`${id}, ordinary (${px})`, now);
        assert.ok(starts.length > 1, `${id}: the sentence is on one line, so wrapping is untested`);
        assert.deepEqual(starts, await lineStarts(page, reference), `${id}: wraps elsewhere`);
        assert.equal(now.strip.height, before.strip.height, `${id}: a different height`);
        assert.equal(now.message.width, before.message.width, `${id}: the words take a new width`);
        assert.equal(now.button?.width, before.button?.width, `${id}: Retry is a different width`);
        await page.context().close();
      }
    });

    // BOUNDARY — a word that just fits stays whole on one line; one letter
    // more and it breaks, instead of running off.
    it(`BOUNDARY: a word exactly as wide as the line stays whole; one letter more wraps, at ${px}`, async () => {
      const page = await profileScreen(width);
      await mountErrorBox(page, { variant: 'strip', testId: 'one-line', message: 'x' });
      // The longest run of x that fits the strip's line (its content box, inside
      // the padding), measured on a copy without the fix, which never breaks it.
      const fits = await page.evaluate((fix) => {
        const strip = document.querySelector('[data-testid="one-line"]');
        if (strip === null) throw new Error('no strip');
        const probe = strip.cloneNode(true) as HTMLElement;
        probe.classList.remove(...fix);
        probe.removeAttribute('data-testid');
        probe.removeAttribute('role');
        strip.after(probe);
        const style = getComputedStyle(probe);
        const line =
          probe.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const range = document.createRange();
        let count = 1;
        for (; count < 1000; count += 1) {
          probe.textContent = 'x'.repeat(count + 1);
          range.selectNodeContents(probe);
          if (range.getBoundingClientRect().width > line) break;
        }
        probe.remove();
        return count;
      }, WRAP_FIX.strip);
      // Each measured before the next is drawn: one that spills makes the
      // screen around it wider, and that must not be blamed on the other.
      const line = await errorLayout(page, 'one-line');
      await mountErrorBox(page, { variant: 'strip', testId: 'exact', message: 'x'.repeat(fits) });
      const exact = await errorLayout(page, 'exact');
      await mountErrorBox(page, {
        variant: 'strip',
        testId: 'over',
        message: 'x'.repeat(fits + 1),
      });
      const over = await errorLayout(page, 'over');
      console.log(
        `a word as wide as the line (${px}): ${String(fits)} letters; heights ` +
          `${String(line.strip.height)} / ${String(exact.strip.height)} / ${String(over.strip.height)}`,
      );
      assert.ok(fits > 10 && fits < 1000, `${String(fits)} letters is not a line`);
      assertFits('exactly as wide', exact);
      assertFits('one letter more', over);
      assert.equal(exact.strip.height, line.strip.height, 'a word that fits was broken');
      assert.ok(over.strip.height > line.strip.height, 'one letter more did not wrap');
      await page.context().close();
    });

    it(`BOUNDARY: an empty message draws as it did before, in all three shapes, at ${px}`, async () => {
      const page = await profileScreen(width);
      await mountErrorBox(page, { variant: 'strip', testId: 'empty-strip', message: '' });
      await mountErrorBox(page, {
        variant: 'strip',
        layout: 'row',
        testId: 'empty-row',
        message: '',
      });
      const panel = await settingsPanel(width);
      await mountErrorBox(panel, { variant: 'box', testId: 'empty-box', message: '' });
      for (const [on, id] of [
        [page, 'empty-strip'],
        [page, 'empty-row'],
        [panel, 'empty-box'],
      ] as const) {
        const reference = await drawReference(on, id);
        const now = await errorLayout(on, id);
        assertFits(`${id} (${px})`, now);
        assert.ok(now.strip.height > 0, `${id}: not drawn`);
        assert.equal(now.strip.height, (await errorLayout(on, reference)).strip.height, id);
        assert.equal(await on.locator(`[role="alert"][data-testid="${id}"]`).count(), 1, id);
      }
      await page.context().close();
      await panel.context().close();
    });
  }

  // NEGATIVE — a check that cannot fail is not a check. The same strips with
  // the fix's classes taken off (what `main` drew) are reported.
  it('the check can fail: without the fix the path runs off, and Retry is off screen', async () => {
    const page = await trackerFailing(375, LONG_PATH);
    const without = await errorLayout(page, await drawReference(page, 'tracker-error'));
    console.log(`tracker strip without the fix: ${JSON.stringify(without)}`);
    // A row's span grows with the path, so it is the strip that is too wide.
    assert.ok(
      without.wider.some((line) => line.startsWith('tracker-error-reference')),
      `the spilling strip was not reported: ${JSON.stringify(without.wider)}`,
    );
    assert.ok((without.button?.right ?? 0) > without.viewport, 'Retry stayed on screen anyway');
    assert.ok(without.button?.onTop === false, 'Retry was pressable anyway');
    await page.context().close();

    const panel = await settingsPanel(375);
    await mountErrorBox(panel, { variant: 'box', testId: 'probe-box', message: LONG_PATH });
    const box = await errorLayout(panel, await drawReference(panel, 'probe-box'));
    assert.ok(
      box.wider.some((line) => line.startsWith('probe-box-reference')),
      `the spilling box was not reported: ${JSON.stringify(box.wider)}`,
    );
    await panel.context().close();
  });
});

/** Every mark there is: the sheet must draw them all, or it tested less than it says. */
const ALL_MARKS = ['back', 'cross', 'dot', 'down', 'ring', 'skipped', 'tick', 'up', 'warning'];

interface MarkReport {
  /** The mark names drawn on the sheet. */
  readonly drawn: readonly string[];
  /** How many rows and lines were compared with their no-mark twin. */
  readonly compared: number;
  readonly problems: readonly string[];
}

/** Every row, button and line that is taller with its mark, and every mark outside its box. */
async function markProblems(page: Page): Promise<MarkReport> {
  return page.evaluate(() => {
    const sheet = document.querySelector('[data-testid="marks-sheet"]');
    if (sheet === null) return { drawn: [], compared: 0, problems: ['no sheet'] };
    const problems: string[] = [];
    let compared = 0;
    const height = (element: Element): number => element.getBoundingClientRect().height;
    const nameOf = (element: Element): string =>
      element.getAttribute('data-testid') ??
      element.closest('[data-testid]')?.getAttribute('data-testid') ??
      element.tagName.toLowerCase();

    // The same row, beside itself, without its marks.
    const againstTwin = (row: Element, what: string): void => {
      const twin = row.cloneNode(true) as Element;
      for (const mark of twin.querySelectorAll('[data-mark]')) mark.remove();
      row.after(twin);
      const withMark = height(row);
      const without = height(twin);
      twin.remove();
      compared += 1;
      if (Math.abs(withMark - without) > 0.01) {
        problems.push(`${what}: ${String(withMark)}px with its mark, ${String(without)}px without`);
      }
    };

    const marked = (selector: string): Element[] =>
      [...sheet.querySelectorAll(selector)].filter((row) => row.querySelector('[data-mark]'));
    // The table's rows, and the keyword and bullet rows drawn as bars (L-396).
    for (const row of marked(
      '[data-testid="tailor-ats"] tbody tr, [data-testid="tailor-ats-bars"] > li',
    )) {
      againstTwin(row, `ATS row ${nameOf(row)}`);
    }
    for (const button of marked('[data-testid="job-steps"] button')) {
      againstTwin(button, `step button ${nameOf(button)}`);
    }
    for (const row of marked('[data-testid^="tracker-card-progress-"] > div')) {
      againstTwin(row, 'card dots row');
    }

    // One line of 13px text and one of 16px, with each kind of mark, against
    // the same words alone.
    const kinds = new Map<string, Element>();
    for (const mark of sheet.querySelectorAll('[data-mark]')) {
      const name = mark.getAttribute('data-mark') ?? '?';
      if (!kinds.has(name)) kinds.set(name, mark);
    }
    for (const [size, className] of [
      ['13px', 'text-xs'],
      ['16px', ''],
    ] as const) {
      for (const [name, mark] of kinds) {
        const line = document.createElement('p');
        line.className = className;
        line.append(mark.cloneNode(true), ' Missing');
        sheet.append(line);
        const actual = getComputedStyle(line).fontSize;
        if (actual !== size) problems.push(`the ${size} line is ${actual}`);
        againstTwin(line, `${size} line with ${name}`);
        line.remove();
      }
    }

    // Every mark inside the cell, button or card row that holds it, and on screen.
    for (const mark of sheet.querySelectorAll('[data-mark]')) {
      const holder = mark.closest(
        'td, [data-testid="tailor-ats-bars"] > li > *, button, [data-testid^="tracker-card-progress-"]',
      );
      const box = mark.getBoundingClientRect();
      const name = mark.getAttribute('data-mark') ?? '?';
      if (holder === null) {
        problems.push(`${name}: not in a cell, button or card`);
        continue;
      }
      const room = holder.getBoundingClientRect();
      const inside =
        box.left >= room.left - 0.5 &&
        box.right <= room.right + 0.5 &&
        box.top >= room.top - 0.5 &&
        box.bottom <= room.bottom + 0.5;
      if (!inside) problems.push(`${name} in ${nameOf(holder)}: outside its ${holder.tagName}`);
      if (box.right > window.innerWidth + 0.5 || box.left < -0.5) {
        problems.push(`${name}: off the side of the window`);
      }
    }
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) {
      problems.push(`page: ${String(root.scrollWidth - root.clientWidth)}px too wide`);
    }
    return { drawn: [...kinds.keys()].sort(), compared, problems };
  });
}

describe('drawn marks sit at a readable size beside their words (L-370)', () => {
  for (const [name, markWindow] of Object.entries(MARK_WINDOWS)) {
    it(`no row is taller for its mark, and every mark sits inside its cell, ${name}`, async () => {
      const page = await openMarks(markWindow);
      const report = await markProblems(page);
      console.log(`marks (${name}): ${JSON.stringify(report)}`);
      assert.deepEqual(report.drawn, ALL_MARKS, 'the sheet did not draw every mark');
      // 5 ATS rows, 6 step buttons, the dots row, and 9 marks × 2 line sizes.
      assert.ok(report.compared >= 30, `only ${String(report.compared)} rows compared`);
      assert.deepEqual(report.problems, []);
      await page.context().close();
    });
  }

  // NEGATIVE — a check that cannot fail is not a check. A mark twice the
  // height of its text makes its rows taller, and is caught.
  it('the check can fail: a mark drawn too big makes its rows taller, and is reported', async () => {
    const page = await openMarks(MARK_WINDOWS.desktop);
    await page.evaluate(() => {
      for (const svg of document.querySelectorAll('[data-mark] svg')) {
        svg.setAttribute('width', '2em');
        svg.setAttribute('height', '2em');
      }
    });
    const report = await markProblems(page);
    for (const kind of ['ATS row', 'step button', '13px line', '16px line']) {
      assert.ok(
        report.problems.some((line) => line.startsWith(kind)),
        `a taller ${kind} went unnoticed: ${JSON.stringify(report.problems)}`,
      );
    }
    await page.context().close();
  });

  it('the check can fail: a mark pushed out of its button is reported', async () => {
    const page = await openMarks(MARK_WINDOWS['phone 375px']);
    await page.evaluate(() => {
      const mark = document.querySelector<HTMLElement>('[data-testid="job-steps"] [data-mark]');
      if (mark === null) throw new Error('no mark in the step bar');
      mark.style.transform = 'translateX(-60px)';
    });
    const report = await markProblems(page);
    assert.ok(
      report.problems.some((line) => line.includes('outside its BUTTON')),
      `the pushed mark was not flagged: ${JSON.stringify(report.problems)}`,
    );
    await page.context().close();
  });
});

/**
 * A slimmer step bar (L-386).
 *
 * The bar under the page header was four stacked rows. On a desktop it is now
 * two: the job, its CV and engine, and Back and Next on one; the five steps,
 * joined by drawn lines, on the next. On a phone the steps are marks only, one
 * row of five 44px buttons, and one line of words under them says where the
 * user is and what was skipped — a tap on a step navigates, so its hint cannot
 * be reached there, and the words are what explain the marks.
 *
 * Measured on the real Tailor screen, opened from a tracker card's "Tailor".
 */
async function tailorWithBar(width: number): Promise<Page> {
  const page = await open('?seen=1&entries=1', { width, height: 800 });
  await goTo(page, 'tracker');
  await page.waitForSelector('[data-testid="tracker-card-c"]');
  await page.click('[data-testid="tracker-card-c"]');
  await page.click('[data-testid="detail-tailor"]');
  await page.waitForSelector('[data-testid="job-steps"] [data-testid="job-step-tailor"]');
  return page;
}

/**
 * The bar's height on main before L-386, measured with this harness in WebKit:
 * 227px at 375px (the steps wrapped onto two rows, Back and Next on a fourth)
 * and 153px at 1000px (four rows).
 */
const STEP_BAR_BEFORE_PX = { 375: 227, 1000: 153 } as const;

/** Everything about the bar's layout that is not as L-386 says, at this window's width. */
async function stepBarProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const bar = document.querySelector('[data-testid="job-steps"]');
    if (bar === null) return ['no step bar'];
    const problems: string[] = [];
    const phone = window.innerWidth < 768;
    const box = (element: Element): DOMRect => element.getBoundingClientRect();

    const steps = [...bar.querySelectorAll('[data-testid^="job-step-"][data-state]')];
    if (steps.length !== 5) problems.push(`${String(steps.length)} steps, not 5`);
    const rows = new Set(steps.map((step) => Math.round(box(step).top)));
    if (rows.size !== 1) problems.push(`steps: on ${String(rows.size)} rows`);
    for (const step of steps) {
      const { width, height } = box(step);
      if (phone && (width < 44 || height < 44)) {
        problems.push(
          `${step.getAttribute('data-testid') ?? '?'}: ${String(width)}×${String(height)}px`,
        );
      }
    }

    // Drawn, not typed: no text, a painted fill, and a size on screen.
    const lines = [...bar.querySelectorAll('[data-testid="job-steps-line"]')];
    if (lines.length !== 4) problems.push(`${String(lines.length)} connectors, not 4`);
    for (const line of lines) {
      const { width, height } = box(line);
      const fill = getComputedStyle(line).backgroundColor;
      const painted = fill !== 'rgba(0, 0, 0, 0)' && fill !== 'transparent';
      if ((line.textContent ?? '') !== '' || !painted || width < 1 || height < 0.5) {
        problems.push(`connector: not drawn (${String(width)}×${String(height)}px, ${fill})`);
      }
    }

    const where = bar.querySelector('[data-testid="job-steps-where"]');
    const shown = where !== null && box(where).height > 0;
    const stepsBottom = Math.max(...steps.map((step) => box(step).bottom));
    if (phone && !shown) problems.push('words line: not shown on a phone');
    if (phone && shown && box(where).top < stepsBottom - 0.5) {
      problems.push('words line: not under the steps');
    }
    if (!phone && shown) problems.push('words line: shown on a desktop, a third row');

    const job = bar.querySelector('[data-testid="job-steps-job"]');
    if (job === null) return [...problems, 'no job name'];
    const lineHeight = parseFloat(getComputedStyle(job).lineHeight);
    if (box(job).height > lineHeight * 1.5) {
      problems.push(`job name: wraps (${String(box(job).height)}px)`);
    }
    for (const id of ['job-steps-back', 'job-steps-next']) {
      const button = bar.querySelector(`[data-testid="${id}"]`);
      if (button === null) {
        problems.push(`${id}: missing`);
        continue;
      }
      const at = box(button);
      if (at.left < -0.5 || at.right > window.innerWidth + 0.5) problems.push(`${id}: off screen`);
      // A desktop's first row: Back and Next level with the job name.
      if (!phone && (at.top > box(job).bottom || at.bottom < box(job).top)) {
        problems.push(`${id}: not on the job's row`);
      }
      if (at.top >= stepsBottom) problems.push(`${id}: below the steps`);
    }

    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) {
      problems.push(`page: ${String(root.scrollWidth - root.clientWidth)}px too wide`);
    }
    return problems;
  });
}

async function stepBarHeight(page: Page): Promise<number> {
  return page.evaluate(
    () => document.querySelector('[data-testid="job-steps"]')?.getBoundingClientRect().height ?? 0,
  );
}

describe('a slimmer step bar (L-386)', () => {
  it('at 375px the steps are one row and each is at least 44px', async () => {
    const page = await tailorWithBar(375);
    assert.deepEqual(await stepBarProblems(page), []);
    await page.context().close();
  });

  it('at 1000px: the job with Back and Next, then the steps joined by drawn lines', async () => {
    const page = await tailorWithBar(1000);
    assert.deepEqual(await stepBarProblems(page), []);
    await page.context().close();
  });

  for (const width of [375, 1000] as const) {
    it(`the bar is shorter than before at ${String(width)}px`, async () => {
      const page = await tailorWithBar(width);
      const height = await stepBarHeight(page);
      console.log(
        `step bar at ${String(width)}px: ${String(height)}px (before L-386: ${String(STEP_BAR_BEFORE_PX[width])}px)`,
      );
      assert.ok(height > 0, 'the bar drew nothing');
      assert.ok(
        height < STEP_BAR_BEFORE_PX[width],
        `${String(height)}px is not shorter than ${String(STEP_BAR_BEFORE_PX[width])}px`,
      );
      await page.context().close();
    });

    it(`edge: a very long job name is cut short, and Back and Next stay put, at ${String(width)}px`, async () => {
      const page = await tailorWithBar(width);
      const before = await stepBarHeight(page);
      const cut = await page.evaluate(() => {
        const job = document.querySelector<HTMLElement>('[data-testid="job-steps-job"]');
        if (job === null) throw new Error('no job name');
        job.textContent = 'Principal Senior Lead Data Analyst '.repeat(8);
        return job.scrollWidth > job.clientWidth;
      });
      assert.ok(cut, 'the long name was not cut short');
      assert.deepEqual(await stepBarProblems(page), []);
      assert.equal(await stepBarHeight(page), before, 'the long name made the bar taller');
      await page.context().close();
    });
  }

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a small step, no words line and a typed connector are reported', async () => {
    const page = await tailorWithBar(375);
    await page.evaluate(() => {
      const step = document.querySelector<HTMLElement>('[data-testid="job-step-find"]');
      const where = document.querySelector<HTMLElement>('[data-testid="job-steps-where"]');
      const line = document.querySelector<HTMLElement>('[data-testid="job-steps-line"]');
      if (step === null || where === null || line === null) throw new Error('bar parts missing');
      step.style.minWidth = '0';
      step.style.padding = '0';
      where.style.display = 'none';
      line.className = '';
      line.textContent = '─';
    });
    const problems = await stepBarProblems(page);
    for (const expected of ['job-step-find: ', 'words line: not shown', 'connector: not drawn']) {
      assert.ok(
        problems.some((line) => line.startsWith(expected)),
        `"${expected}" went unreported: ${JSON.stringify(problems)}`,
      );
    }
    await page.context().close();
  });
});

/**
 * Hints show a small "i" button instead of a dotted underline (L-384).
 *
 * The words of a hint are plain text now; straight after them sits a small
 * circled "i" that is a real button and the Tab stop. Three things only a real
 * engine can say, measured on the same `?marks=1` sheet as the block above (the
 * ATS table, the step bar and a card's dots, drawn by the app's own code):
 *   - every "i" is at least 24×24 — the WCAG 2.2 AA minimum, the owner's named
 *     exception to the 44px phone rule — sits in no other button or link, and
 *     no ATS row is taller for its HEIGHT (its negative margin keeps the line
 *     height). The twin keeps each "i" as a flat box of the same width, so the
 *     words wrap the same way in both and only the height is compared: on a
 *     phone a cell may wrap onto one more line for the "i"'s width, and that is
 *     shown in the 375px picture rather than hidden by this check;
 *   - in the ATS table only the labels carry an "i" — the heading, the two
 *     column headers, the five row labels and the line under the table: nine
 *     on the sheet. The result cells (status, change, band) open their hint on
 *     hover and tap with no "i" (owner decision, 12 Nov 2026). The table still
 *     fits a 375px window;
 *   - a REAL tap opens the tip and leaves it open. A tap is followed by the
 *     mouse events a touch screen makes up, so the tip used to open on the
 *     made-up hover and shut on the click straight after it. Waits are on the
 *     click itself reaching the page, never on a clock.
 */
const HINT_WINDOWS = {
  desktop: { width: 1280, height: 800 },
  'phone 375px': { width: 375, height: 800 },
} as const;

/** The "i" every span-form hint draws. */
const HINT_BUTTON = '[data-testid="hint-info"]';

interface HintButtonReport {
  readonly count: number;
  readonly problems: readonly string[];
}

/** Every "i" under 24×24 or inside another control, every ATS row it makes taller, a too-wide page. */
async function hintButtonProblems(page: Page): Promise<HintButtonReport> {
  return page.evaluate((selector) => {
    const problems: string[] = [];
    const words = (button: Element): string =>
      (button.parentElement?.textContent ?? '?').trim().slice(0, 30);
    const buttons = [...document.querySelectorAll(selector)];
    for (const button of buttons) {
      const box = button.getBoundingClientRect();
      if (box.width < 24 || box.height < 24) {
        problems.push(`"${words(button)}": ${String(box.width)}×${String(box.height)}px`);
      }
      if (button.parentElement?.closest('button, a') != null) {
        problems.push(`"${words(button)}": inside another button or link`);
      }
      if (box.right > window.innerWidth + 0.5 || box.left < -0.5) {
        problems.push(`"${words(button)}": off the side of the window`);
      }
    }
    // The same row, beside itself, with each "i" flattened to no height.
    for (const row of document.querySelectorAll(
      '[data-testid="tailor-ats"] tr, [data-testid="tailor-ats-bars"] > li',
    )) {
      if (row.querySelector(selector) === null) continue;
      const twin = row.cloneNode(true) as Element;
      for (const button of twin.querySelectorAll<HTMLElement>(selector)) {
        button.replaceChildren();
        button.style.minHeight = '0';
        button.style.height = '0';
      }
      row.after(twin);
      const withButtons = row.getBoundingClientRect().height;
      const without = twin.getBoundingClientRect().height;
      twin.remove();
      if (Math.abs(withButtons - without) > 0.01) {
        problems.push(
          `ATS row "${(row.textContent ?? '').slice(0, 24)}": ${String(withButtons)}px, ${String(without)}px without its i`,
        );
      }
    }
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) {
      problems.push(`page: ${String(root.scrollWidth - root.clientWidth)}px too wide`);
    }
    return { count: buttons.length, problems };
  }, HINT_BUTTON);
}

/** Whether the tip of the hint whose words include `words` is showing. */
async function tipShowing(page: Page, words: string): Promise<boolean> {
  return page.evaluate((text) => {
    const wrapper = [...document.querySelectorAll('[data-testid="tailor-ats"] .cursor-help')].find(
      (element) => (element.textContent ?? '').includes(text),
    );
    const tip = document.getElementById(wrapper?.getAttribute('aria-describedby') ?? '');
    if (tip === null) throw new Error(`no hint on "${text}"`);
    return !tip.hidden;
  }, words);
}

/** Tap, then wait for the tap's click to reach the page and React to draw after it. */
async function tapAndSettle(page: Page, target: ReturnType<Page['locator']>): Promise<void> {
  const before = await page.evaluate(() => {
    const counted = window as unknown as { __clicks?: number };
    if (counted.__clicks === undefined) {
      counted.__clicks = 0;
      document.addEventListener(
        'click',
        () => (counted.__clicks = (counted.__clicks ?? 0) + 1),
        true,
      );
    }
    return counted.__clicks;
  });
  await target.tap();
  await page.waitForFunction(
    (count) => ((window as unknown as { __clicks?: number }).__clicks ?? 0) > count,
    before,
  );
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
}

describe('hints show a small "i" button (L-384)', () => {
  for (const [name, viewport] of Object.entries(HINT_WINDOWS)) {
    it(`every hint button is at least 24×24 and no row is taller for it, ${name}`, async () => {
      const page = await openHintSheet(viewport);
      const report = await hintButtonProblems(page);
      console.log(`hint buttons (${name}): ${JSON.stringify(report)}`);
      // ATS score, Before, After, five row labels, Fabrication check: the
      // result cells, the step bar's buttons and the card's dots draw none.
      assert.equal(report.count, 9, `${String(report.count)} hint buttons on the sheet, not 9`);
      assert.deepEqual(report.problems, []);
      await page.context().close();
    });
  }

  it('the ATS table does not scroll sideways at 375px with its hint buttons', async () => {
    const page = await openHintSheet(HINT_WINDOWS['phone 375px']);
    assert.equal(await page.locator(`[data-testid="tailor-ats"] ${HINT_BUTTON}`).count(), 9);
    assert.equal(
      await page.locator(`[data-testid="tailor-ats"] tbody td ${HINT_BUTTON}`).count(),
      0,
    );
    assert.equal(await atsTableOverflow(page), 0, 'the ATS table is wider than its card');
    await page.context().close();
  });

  it("a real tap on a status cell's words opens its tip and it stays open", async () => {
    const page = await openHintSheet(HINT_WINDOWS['phone 375px'], true);
    const words = page
      .locator('[data-testid="tailor-ats-check-section_headers"] td .cursor-help')
      .first();
    assert.equal(await words.locator('button').count(), 0, 'a status cell has a button');
    assert.equal(await tipShowing(page, 'Missing'), false, 'the tip showed before any tap');
    await tapAndSettle(page, words);
    assert.equal(await tipShowing(page, 'Missing'), true, 'one tap did not leave the tip open');
    await tapAndSettle(page, page.locator('[data-testid="tailor-ats"] p').first());
    assert.equal(await tipShowing(page, 'Missing'), false, 'a tap elsewhere left it open');
    await page.context().close();
  });

  it('the Tracker card dots draw no "i"', async () => {
    const page = await openHintSheet(HINT_WINDOWS['phone 375px']);
    assert.equal(
      await page.locator(`[data-testid^="tracker-card-progress-"] ${HINT_BUTTON}`).count(),
      0,
    );
    await page.context().close();
  });

  // The words and the "i" are both ways in, so a tap on either must work.
  for (const target of ['the words', 'the i'] as const) {
    it(`a real tap on ${target} opens the tip and it stays open; a tap elsewhere closes it`, async () => {
      const page = await openHintSheet(HINT_WINDOWS['phone 375px'], true);
      const wrapper = page.locator('[data-testid="tailor-ats"] thead .cursor-help', {
        hasText: 'Before',
      });
      const tapped = target === 'the i' ? wrapper.locator(HINT_BUTTON) : wrapper;
      assert.equal(await tipShowing(page, 'Before'), false, 'the tip showed before any tap');

      await tapAndSettle(page, tapped);
      assert.equal(await tipShowing(page, 'Before'), true, 'one tap did not leave the tip open');

      await tapAndSettle(page, tapped);
      assert.equal(await tipShowing(page, 'Before'), false, 'a second tap did not close it');

      await tapAndSettle(page, tapped);
      assert.equal(await tipShowing(page, 'Before'), true, 'a third tap did not open it again');
      await tapAndSettle(page, page.locator('[data-testid="tailor-ats"] p').first());
      assert.equal(await tipShowing(page, 'Before'), false, 'a tap elsewhere left it open');
      await page.context().close();
    });
  }

  // L-385: the tip is placed once at fixed screen coordinates, so a pinned tip
  // must close when the panel under it scrolls. The sheet itself does not
  // scroll, so its <main> is made a scroll panel here, as the app's screens
  // are: a panel's scroll event does not bubble, which is the case to prove.
  // The "i" is tapped, not the words, because a tap that scrolled it into view
  // would open the tip and shut it straight away — the first assertion.
  // TRAP — after a scroll WebKit sends a made-up mouseout from where the tap
  // was, and the mouse leaving closes a tip too. So the wait is on the tip's
  // own `hidden` changing, and it must change before any mouseout arrives.
  it('a tip opened by a real tap on the i closes when its panel scrolls', async () => {
    const page = await openHintSheet(HINT_WINDOWS['phone 375px'], true);
    await page.evaluate(() => {
      const sheet = document.querySelector<HTMLElement>('[data-testid="marks-sheet"]');
      if (sheet === null) throw new Error('no marks sheet');
      sheet.style.height = '400px';
      sheet.style.overflowY = 'auto';
    });
    const wrapper = page.locator('[data-testid="tailor-ats"] thead .cursor-help', {
      hasText: 'Before',
    });
    await tapAndSettle(page, wrapper.locator(HINT_BUTTON));
    assert.equal(await tipShowing(page, 'Before'), true, 'one tap did not leave the tip open');

    const seen = await page.evaluate(
      () =>
        new Promise<{ scrollTop: number; closedBy: string }>((done) => {
          const sheet = document.querySelector<HTMLElement>('[data-testid="marks-sheet"]');
          const words = [
            ...document.querySelectorAll('[data-testid="tailor-ats"] thead .cursor-help'),
          ].find((element) => (element.textContent ?? '').includes('Before'));
          const tip = document.getElementById(words?.getAttribute('aria-describedby') ?? '');
          if (sheet === null || words === undefined || tip === null) {
            throw new Error('no sheet, words or tip');
          }
          const report = (closedBy: string) => done({ scrollTop: sheet.scrollTop, closedBy });
          new MutationObserver(() => {
            if (tip.hidden) report('the scroll');
          }).observe(tip, { attributes: true, attributeFilter: ['hidden'] });
          words.addEventListener('mouseout', () => report('the mouse leaving'), true);
          // Only the failure path waits on a clock: nothing closed it at all.
          setTimeout(() => report('nothing'), 3000);
          sheet.scrollTop = 100;
        }),
    );
    assert.ok(seen.scrollTop > 0, 'the panel did not scroll');
    assert.equal(seen.closedBy, 'the scroll', 'the tip stayed open over the scroll');
    assert.equal(await tipShowing(page, 'Before'), false, 'the tip is showing after the scroll');
    await page.context().close();
  });

  // NEGATIVE — a size check that cannot fail is not a check.
  it('the check can fail: a shrunk "i", and one that makes its row taller, are reported', async () => {
    const page = await openHintSheet(HINT_WINDOWS.desktop);
    await page.evaluate((selector) => {
      const [first, second] = document.querySelectorAll<HTMLElement>(selector);
      if (first === undefined || second === undefined) throw new Error('no hint buttons');
      first.style.minWidth = '0';
      first.style.minHeight = '0';
      first.style.padding = '0';
      second.style.margin = '0';
      second.style.minHeight = '40px';
    }, HINT_BUTTON);
    const report = await hintButtonProblems(page);
    assert.ok(
      report.problems.some((line) => /: \d+(\.\d+)?×\d+(\.\d+)?px$/.test(line)),
      `the shrunk button was not reported: ${JSON.stringify(report.problems)}`,
    );
    assert.ok(
      report.problems.some((line) => line.startsWith('ATS row')),
      `the taller row was not reported: ${JSON.stringify(report.problems)}`,
    );
    await page.context().close();
  });
});

/**
 * A box that holds more than one block (L-377).
 *
 * Settings' notice (two paragraphs) and Erase everything's failure (a paragraph
 * and a list) moved onto `ErrorBox` as `variant="box" as="div"`. They gained
 * `break-words`, which is inherited, so a path inside a paragraph or a list
 * item breaks too. These checks draw the app's own `ErrorBox` in the `div` form
 * at the end of the Delete everything section, where the list form lives,
 * through `__mountBlockErrorBox` in the harness. With `reference`, the harness
 * draws the hand-built box `main` drew right after it, so "ordinary content
 * looks as it did" compares two boxes on the same machine with the same fonts.
 *
 * Uses the L-374 helpers above (`LONG_PATH`, `ORDINARY`, `errorLayout`,
 * `assertFits`, `lineStarts`, `open`, `goTo`); defines nothing they define.
 */
interface BlockMount {
  readonly holds: 'list' | 'paragraphs';
  readonly testId: string;
  readonly heading: string;
  readonly lines: readonly string[];
  readonly reference: boolean;
}

async function eraseSection(width: number): Promise<Page> {
  const page = await open('?seen=1', { width, height: 800 });
  await goTo(page, 'settings');
  await page.waitForSelector('[data-testid="settings-erase-section"]');
  return page;
}

async function mountBlockErrorBox(page: Page, box: BlockMount): Promise<void> {
  await page.evaluate((props) => {
    const into = document.createElement('div');
    document.querySelector('[data-testid="settings-erase-section"]')?.append(into);
    if (!into.isConnected) throw new Error(`nowhere to draw ${props.testId}`);
    (
      window as unknown as { __mountBlockErrorBox: (into: Element, box: unknown) => void }
    ).__mountBlockErrorBox(into, props);
  }, box);
  await page.waitForSelector(`[data-testid="${box.testId}"]`, { state: 'attached' });
}

/** The element, its role, and whether it sits inside the section, edge to edge. */
async function blockBox(
  page: Page,
  testId: string,
): Promise<{ tag: string; role: string | null; inside: boolean; text: string }> {
  return page.evaluate((id) => {
    const box = document.querySelector(`[data-testid="${id}"]`);
    const section = document.querySelector('[data-testid="settings-erase-section"]');
    if (box === null || section === null) throw new Error(`no ${id}`);
    const b = box.getBoundingClientRect();
    const s = section.getBoundingClientRect();
    return {
      tag: box.tagName,
      role: box.getAttribute('role'),
      inside: b.left >= s.left && b.right <= s.right,
      text: box.textContent ?? '',
    };
  }, testId);
}

const BLOCK_HEADING = 'Some of it could not be removed.';

describe('a box that holds more than one block (L-377)', () => {
  for (const width of ERROR_WIDTHS) {
    const px = `${String(width)}px`;

    for (const holds of ['list', 'paragraphs'] as const) {
      it(`the div form holding ${holds} keeps a 200-character path inside its panel at ${px}`, async () => {
        const page = await eraseSection(width);
        const lines = [LONG_PATH, 'Nothing else was changed.'];
        await mountBlockErrorBox(page, {
          holds,
          testId: 'block-box',
          heading: BLOCK_HEADING,
          lines,
          reference: false,
        });
        const box = await blockBox(page, 'block-box');
        assert.equal(box.tag, 'DIV', 'a box holding blocks must be a div, not a p');
        assert.equal(box.role, 'alert');
        assert.ok(box.inside, `the box is not inside its section at ${px}`);
        assertFits(`div box holding ${holds}, path (${px})`, await errorLayout(page, 'block-box'));
        // Every word is there: nothing was cut to make it fit.
        assert.equal(
          box.text,
          holds === 'list'
            ? `${BLOCK_HEADING}${lines.join('')}`
            : `${BLOCK_HEADING}${lines.join('\n')}`,
        );
        await page.context().close();
      });
    }

    // NEGATIVE — moving the box changed nothing with ordinary words: the same
    // height, width and line breaks as the hand-built box drawn beside it.
    it(`NEGATIVE: ordinary content looks exactly as the hand-built box did, both forms, at ${px}`, async () => {
      for (const holds of ['list', 'paragraphs'] as const) {
        const page = await eraseSection(width);
        await mountBlockErrorBox(page, {
          holds,
          testId: 'block-box',
          heading: BLOCK_HEADING,
          lines: [ORDINARY, 'The saved keys'],
          reference: true,
        });
        const now = await errorLayout(page, 'block-box');
        const before = await errorLayout(page, 'block-box-reference');
        const starts = await lineStarts(page, 'block-box');
        console.log(
          `div box holding ${holds}, ordinary (${px}): height ${String(now.strip.height)}, ` +
            `lines start ${JSON.stringify(starts)}`,
        );
        assertFits(`div box holding ${holds}, ordinary (${px})`, now);
        assert.ok(starts.length > 2, `${holds}: the content is on too few lines to test wrapping`);
        assert.deepEqual(
          starts,
          await lineStarts(page, 'block-box-reference'),
          `${holds}: wraps elsewhere`,
        );
        assert.equal(now.strip.height, before.strip.height, `${holds}: a different height`);
        assert.equal(now.message.width, before.message.width, `${holds}: a different width`);
        await page.context().close();
      }
    });

    it(`BOUNDARY: an empty div box draws as the hand-built one did, at ${px}`, async () => {
      const page = await eraseSection(width);
      await mountBlockErrorBox(page, {
        holds: 'paragraphs',
        testId: 'empty-block',
        heading: '',
        lines: [],
        reference: true,
      });
      const now = await errorLayout(page, 'empty-block');
      assertFits(`empty div box (${px})`, now);
      assert.ok(now.strip.height > 0, 'not drawn');
      assert.equal(
        now.strip.height,
        (await errorLayout(page, 'empty-block-reference')).strip.height,
      );
      assert.equal(await page.locator('[role="alert"][data-testid="empty-block"]').count(), 1);
      await page.context().close();
    });
  }

  // NEGATIVE — a check that cannot fail is not a check. The hand-built box,
  // without `break-words`, holding the path is reported spilling.
  it('the check can fail: the hand-built box holding the path spills out of its panel', async () => {
    for (const holds of ['list', 'paragraphs'] as const) {
      const page = await eraseSection(375);
      await mountBlockErrorBox(page, {
        holds,
        testId: 'block-box',
        heading: BLOCK_HEADING,
        lines: [LONG_PATH],
        reference: true,
      });
      const without = await errorLayout(page, 'block-box-reference');
      console.log(`hand-built box holding ${holds}, without the fix: ${JSON.stringify(without)}`);
      assert.ok(
        without.wider.some((line) => line.startsWith('block-box-reference')),
        `${holds}: the spilling box was not reported: ${JSON.stringify(without.wider)}`,
      );
      assert.ok(without.message.overrun > 100, `${holds}: the path did not run past the box`);
      await page.context().close();
    }
  });
});

/**
 * The last hand-built error boxes (L-380).
 *
 * The two boxes in the search results (one per job board, one per free feed
 * that failed) and the follow-up panel's box moved onto `ErrorBox`, so they
 * gained `break-words`. On `main` they were built by hand without it, and a
 * failed board's path ran 1666px wide in a 327px column (L-374's measurement).
 *
 * These checks draw the app's OWN `SearchResults` and `FollowUpPanel` through
 * the harness (`__mountSearchFailures`, `__mountFollowUpPanel`) — not a copy of
 * the box — in the real Search column and the real Tracker detail pane. So the
 * same spec, run on `main`'s screens, measures the hand-built boxes and is red.
 * "Looks as it did" compares against a reference drawn beside each box with the
 * fix's class taken off (`drawReference`, L-374): what `main` drew.
 *
 * Uses the L-374 helpers above (`LONG_PATH`, `ORDINARY`, `errorLayout`,
 * `assertFits`, `lineStarts`, `drawReference`, `open`, `goTo`); defines nothing
 * they define.
 */
const SEARCH_BOXES = ['search-error-reed', 'keyless-error-arbeitnow'] as const;

const FOLLOW_UP_BOX = 'detail-followup-error';

const FOLLOW_UP_WORDS = 'Your archived documents could not be read: ';

/** The Search screen with the real `SearchResults` drawn into its results column. */
async function searchWithFailures(width: number, message: string): Promise<Page> {
  const page = await open('?seen=1', { width, height: 800 });
  await goTo(page, 'search');
  await page.waitForSelector('[data-testid="search-empty"]');
  await page.evaluate(async (text) => {
    const empty = document.querySelector('[data-testid="search-empty"]');
    const into = document.createElement('div');
    into.setAttribute('data-testid', 'l380-search-results');
    empty?.before(into);
    if (!into.isConnected) throw new Error('nowhere to draw the search results');
    await (
      window as unknown as {
        __mountSearchFailures: (into: Element, props: { message: string }) => Promise<void>;
      }
    ).__mountSearchFailures(into, { message: text });
  }, message);
  for (const id of SEARCH_BOXES) await page.waitForSelector(`[data-testid="${id}"]`);
  return page;
}

/** Tracker with an application open, and the real `FollowUpPanel` failing to draft in its pane. */
async function followUpFailing(width: number, message: string): Promise<Page> {
  const page = await open('?seen=1&entries=1', { width, height: 800 });
  await goTo(page, 'tracker');
  await page.waitForSelector('[data-testid="tracker-card-c"]');
  await page.click('[data-testid="tracker-card-c"]');
  await page.waitForSelector('[data-testid="detail-followup"]');
  await page.evaluate(async (text) => {
    const panel = document.querySelector('[data-testid="detail-followup"]');
    const into = document.createElement('div');
    into.setAttribute('data-testid', 'l380-followup');
    panel?.after(into);
    if (!into.isConnected) throw new Error('nowhere to draw the follow-up panel');
    await (
      window as unknown as {
        __mountFollowUpPanel: (into: Element, props: { message: string }) => Promise<void>;
      }
    ).__mountFollowUpPanel(into, { message: text });
  }, message);
  const draft = page.locator('[data-testid="l380-followup"] [data-testid="detail-followup-draft"]');
  await draft.waitFor();
  await page.waitForFunction(() => {
    const button = document.querySelector(
      '[data-testid="l380-followup"] [data-testid="detail-followup-draft"]',
    );
    return button instanceof HTMLButtonElement && !button.disabled;
  });
  await draft.click();
  await page.waitForSelector(`[data-testid="l380-followup"] [data-testid="${FOLLOW_UP_BOX}"]`);
  return page;
}

/** The box: its element, role and kind, its words, and whether it sits inside its column. */
async function lastBox(
  page: Page,
  testId: string,
): Promise<{
  tag: string;
  role: string | null;
  kind: string | null;
  inside: boolean;
  text: string;
}> {
  return page.evaluate((id) => {
    const box = document.querySelector(`[data-testid="${id}"]`);
    const column = box?.closest('[data-testid^="l380-"]')?.parentElement;
    if (box === null || column === null || column === undefined) throw new Error(`no ${id}`);
    const b = box.getBoundingClientRect();
    const c = column.getBoundingClientRect();
    return {
      tag: box.tagName,
      role: box.getAttribute('role'),
      kind: box.getAttribute('data-kind'),
      inside: b.left >= c.left - 0.5 && b.right <= c.right + 0.5,
      text: box.textContent ?? '',
    };
  }, testId);
}

describe('the last hand-built error boxes (L-380)', () => {
  for (const width of ERROR_WIDTHS) {
    const px = `${String(width)}px`;

    it(`a failed board and a failed feed keep a 200-character path inside the search column at ${px}`, async () => {
      const page = await searchWithFailures(width, LONG_PATH);
      for (const id of SEARCH_BOXES) {
        const box = await lastBox(page, id);
        assert.equal(box.tag, 'P');
        assert.equal(box.role, 'alert');
        assert.equal(box.kind, 'server', `${id}: the kind of failure is not marked`);
        assert.ok(box.inside, `${id}: the box is not inside the search column at ${px}`);
        assert.equal(box.text, LONG_PATH, `${id}: words were lost`);
        assertFits(`${id}, path (${px})`, await errorLayout(page, id));
      }
      await page.context().close();
    });

    it(`the follow-up panel's box keeps a 200-character path inside the detail pane at ${px}`, async () => {
      const page = await followUpFailing(width, LONG_PATH);
      const box = await lastBox(page, FOLLOW_UP_BOX);
      assert.equal(box.tag, 'P');
      assert.equal(box.role, 'alert');
      assert.ok(box.inside, `the box is not inside the detail pane at ${px}`);
      assert.equal(box.text, `${FOLLOW_UP_WORDS}${LONG_PATH}`);
      assertFits(`follow-up box, path (${px})`, await errorLayout(page, FOLLOW_UP_BOX));
      await page.context().close();
    });

    // NEGATIVE — moving the boxes changed nothing with ordinary words: the same
    // height, width and line breaks as the hand-built box drawn beside each.
    it(`NEGATIVE: ordinary messages look exactly as the hand-built boxes did, at ${px}`, async () => {
      const pages = [
        { page: await searchWithFailures(width, ORDINARY), ids: SEARCH_BOXES },
        { page: await followUpFailing(width, ORDINARY), ids: [FOLLOW_UP_BOX] },
      ];
      for (const { page, ids } of pages) {
        for (const id of ids) {
          const reference = await drawReference(page, id);
          const now = await errorLayout(page, id);
          const before = await errorLayout(page, reference);
          const starts = await lineStarts(page, id);
          console.log(
            `${id}, ordinary (${px}): height ${String(now.strip.height)}, ` +
              `lines start ${JSON.stringify(starts)}`,
          );
          assertFits(`${id}, ordinary (${px})`, now);
          assert.ok(
            starts.length >= 2,
            `${id}: the message is on one line, so wrapping is untested`,
          );
          assert.deepEqual(starts, await lineStarts(page, reference), `${id}: wraps elsewhere`);
          assert.equal(now.strip.height, before.strip.height, `${id}: a different height`);
          assert.equal(now.message.width, before.message.width, `${id}: a different width`);
        }
        await page.context().close();
      }
    });
  }

  // NEGATIVE — a check that cannot fail is not a check. Without `break-words`
  // (what `main` drew), the path spills out of the box and widens its column.
  it('the check can fail: the hand-built boxes holding the path spill out', async () => {
    const pages = [
      { page: await searchWithFailures(375, LONG_PATH), ids: SEARCH_BOXES },
      { page: await followUpFailing(375, LONG_PATH), ids: [FOLLOW_UP_BOX] },
    ];
    for (const { page, ids } of pages) {
      for (const id of ids) {
        const reference = await drawReference(page, id);
        const without = await errorLayout(page, reference);
        console.log(`${id}, hand-built, without the fix: ${JSON.stringify(without)}`);
        assert.ok(
          without.wider.some((line) => line.startsWith(reference)),
          `${id}: the spilling box was not reported: ${JSON.stringify(without.wider)}`,
        );
        assert.ok(without.message.overrun > 100, `${id}: the path did not run past the box`);
      }
      await page.context().close();
    }
  });
});

/**
 * The six remaining folds draw the shared mark (L-466). Two are reachable
 * here: the Analysis sample's "Show where your CV says this" (`text-xs`) and
 * the Tailor draft's "What changed against your original" (16px). Only a real
 * engine can say that the browser's own mark is gone, that the mark turns with
 * its own fold, and that the titles are whole pixels: the browser's ▶ made them
 * 18.5px and 24.5px tall in WebKit (the L-364 half-pixel problem).
 */
const PROOF_FOLD = '[data-testid="analysis-sample"] [data-testid="analysis-proof"]';

const DRAFT_FOLD = 'details:has([data-testid="tailor-diff"])';

interface RestFoldMark {
  readonly open: boolean;
  readonly rotate: string;
  readonly svgs: number;
  readonly listStyle: string;
  readonly height: number;
  /** How far the mark starts inside its title's padding. A browser mark pushes it right. */
  readonly indent: number;
}

async function restFoldMark(page: Page, selector: string): Promise<RestFoldMark> {
  return page.evaluate((fold) => {
    const details = document.querySelector<HTMLDetailsElement>(fold);
    const summary = details?.querySelector<HTMLElement>(':scope > summary');
    const mark = summary?.firstElementChild;
    if (details == null || summary == null || !(mark instanceof HTMLElement)) {
      throw new Error(`${fold} has no title mark`);
    }
    const style = getComputedStyle(summary);
    return {
      open: details.open,
      rotate: getComputedStyle(mark).rotate,
      svgs: summary.querySelectorAll('svg').length,
      listStyle: style.listStyleType,
      height: summary.getBoundingClientRect().height,
      indent:
        mark.getBoundingClientRect().left -
        summary.getBoundingClientRect().left -
        parseFloat(style.paddingLeft) -
        parseFloat(style.borderLeftWidth),
    };
  }, selector);
}

/** What is wrong with one fold's mark. Empty means the house look. */
function restFoldMarkProblems(name: string, seen: RestFoldMark): string[] {
  const problems: string[] = [];
  const want = seen.open ? '90deg' : 'none';
  if (seen.rotate !== want) {
    problems.push(
      `${name} is ${seen.open ? 'open' : 'closed'} but its mark is turned ${seen.rotate}`,
    );
  }
  if (seen.svgs !== 1) problems.push(`${name} draws ${String(seen.svgs)} marks`);
  if (seen.listStyle !== 'none') problems.push(`${name} asks for a "${seen.listStyle}" mark`);
  // A turned mark's box is turned too, so the indent is judged closed only.
  if (!seen.open && Math.abs(seen.indent) > 0.5) {
    problems.push(`${name}: something is drawn before our mark, ${String(seen.indent)}px in`);
  }
  if (Math.abs(seen.height - Math.round(seen.height)) > 0.01) {
    problems.push(`${name}: title is ${String(seen.height)}px, not a whole pixel`);
  }
  return problems;
}

async function toggleFold(page: Page, selector: string, open: boolean): Promise<void> {
  await page.click(`${selector} > summary`);
  await page.waitForSelector(`${selector}${open ? '[open]' : ':not([open])'}`, {
    state: 'attached',
  });
}

describe('The remaining folds draw the shared mark, with whole-pixel titles (L-466)', () => {
  for (const viewport of [PHONE, { width: 768, height: 1024 }, { width: 1280, height: 800 }]) {
    const label = `${String(viewport.width)}×${String(viewport.height)}`;

    it(`at ${label} the Analysis proof fold draws one mark, turns it open and back`, async () => {
      const page = await openSample(viewport);
      await page.waitForSelector(PROOF_FOLD, { state: 'attached' });
      const closed = await restFoldMark(page, PROOF_FOLD);
      console.log(`Analysis proof fold at ${label}: ${JSON.stringify(closed)}`);
      assert.equal(closed.open, false);
      assert.deepEqual(restFoldMarkProblems('analysis-proof', closed), []);

      await toggleFold(page, PROOF_FOLD, true);
      const opened = await restFoldMark(page, PROOF_FOLD);
      assert.equal(opened.rotate, '90deg');
      assert.deepEqual(restFoldMarkProblems('analysis-proof', opened), []);

      await toggleFold(page, PROOF_FOLD, false);
      assert.equal((await restFoldMark(page, PROOF_FOLD)).rotate, 'none');
      assert.deepEqual(await sidewaysOverflow(page), []);
      await page.context().close();
    });

    it(`at ${label} the Tailor draft fold draws one mark, turns it open and back`, async () => {
      const page = await tailorWithDraft(viewport, 'contact');
      await page.waitForSelector(DRAFT_FOLD, { state: 'attached' });
      const closed = await restFoldMark(page, DRAFT_FOLD);
      console.log(`Tailor draft fold at ${label}: ${JSON.stringify(closed)}`);
      assert.equal(closed.open, false);
      assert.deepEqual(restFoldMarkProblems('tailor-draft-diff', closed), []);

      await toggleFold(page, DRAFT_FOLD, true);
      const opened = await restFoldMark(page, DRAFT_FOLD);
      assert.equal(opened.rotate, '90deg');
      assert.deepEqual(restFoldMarkProblems('tailor-draft-diff', opened), []);

      await toggleFold(page, DRAFT_FOLD, false);
      assert.equal((await restFoldMark(page, DRAFT_FOLD)).rotate, 'none');
      assert.deepEqual(await sidewaysOverflow(page), []);
      await page.context().close();
    });
  }

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: the browser mark back, a turned closed mark and a half-pixel title are reported', async () => {
    const page = await openSample({ width: 1280, height: 800 });
    await page.waitForSelector(PROOF_FOLD, { state: 'attached' });
    await page.evaluate((fold) => {
      const summary = document.querySelector<HTMLElement>(`${fold} > summary`);
      if (summary === null) throw new Error('no proof fold');
      summary.style.listStyleType = 'disclosure-closed';
      summary.style.display = 'list-item';
      summary.style.minHeight = '18.5px';
      (summary.firstElementChild as HTMLElement).style.rotate = '90deg';
    }, PROOF_FOLD);
    const problems = restFoldMarkProblems('analysis-proof', await restFoldMark(page, PROOF_FOLD));
    for (const expected of [
      'analysis-proof asks for a "disclosure-closed" mark',
      'analysis-proof is closed but its mark is turned 90deg',
      'analysis-proof: title is 18.5px, not a whole pixel',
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
 * The last four tick boxes wear the house look (L-469): each job board's tick,
 * "This runs on my own computer or network", the telemetry tick and the
 * update-on-launch tick. Only a real engine can say that the built CSS draws a
 * 16px blue box, that each label is a whole 44px on a phone and shrinks back on
 * a wider window (`md:min-h-0`), and that Settings' key rows stay whole pixels
 * with the taller labels above them (L-364).
 */
const LONG_BOARD_NAME = 'A board with a very long name that goes on and on past the edge';

interface SeenTick {
  readonly id: string;
  readonly box: string;
  readonly accent: string;
  readonly label: number;
  /** The board row around a board's tick, else 0. */
  readonly row: number;
}

async function settingsTicks(page: Page): Promise<SeenTick[]> {
  return page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLInputElement>(
        '[data-testid="boards-settings"] input[type="checkbox"], [data-testid="custom-service-own-network"], [data-testid="settings-telemetry"], [data-testid="settings-update-on-launch"]',
      ),
    ].map((input) => {
      const box = input.getBoundingClientRect();
      const label = input.closest('label');
      if (label === null) throw new Error(`${input.dataset.testid ?? '?'} has no label`);
      return {
        id: input.dataset.testid ?? '?',
        box: `${String(box.width)}×${String(box.height)}`,
        accent: getComputedStyle(input).accentColor,
        label: label.getBoundingClientRect().height,
        row: input.closest('li')?.getBoundingClientRect().height ?? 0,
      };
    }),
  );
}

/** What is wrong with the tick boxes. Empty means the house look, in whole pixels. */
function tickProblems(seen: readonly SeenTick[], phone: boolean): string[] {
  const problems: string[] = [];
  const whole = (value: number): boolean => Math.abs(value - Math.round(value)) <= 0.01;
  for (const id of [
    'custom-service-own-network',
    'settings-telemetry',
    'settings-update-on-launch',
  ]) {
    if (!seen.some((each) => each.id === id)) problems.push(`${id} is not drawn`);
  }
  if (!seen.some((each) => each.id.startsWith('board-toggle-'))) {
    problems.push('no board tick drawn');
  }
  for (const each of seen) {
    if (each.box !== '16×16') problems.push(`${each.id} box is ${each.box}, not 16×16`);
    if (each.accent === 'auto' || each.accent === '') {
      problems.push(`${each.id} has the browser's own colour`);
    }
    if (!whole(each.label)) {
      problems.push(`${each.id}: label is ${String(each.label)}px, not a whole pixel`);
    }
    if (each.row !== 0 && !whole(each.row)) {
      problems.push(`${each.id}: row is ${String(each.row)}px, not a whole pixel`);
    }
    if (phone && each.label < 44) {
      problems.push(`${each.id}: label is ${String(each.label)}px tall on a phone, under 44`);
    }
    // One-line labels shrink back on a wider window (`md:min-h-0`).
    if (!phone && each.id !== 'settings-telemetry' && each.label >= 44) {
      problems.push(`${each.id}: label is still ${String(each.label)}px on a wide window`);
    }
  }
  return problems;
}

/** Settings with Job-board keys and the custom service open, so every tick is drawn. */
async function settingsWithTicks(viewport: { width: number; height: number }): Promise<Page> {
  const page = await settingsWithRows(viewport);
  await toggleRow(page, 'custom-service-row', true);
  await page.locator('[data-testid="custom-service-own-network"]:visible').waitFor();
  return page;
}

/** A board with a long name, added the way a user adds one. */
async function addLongBoard(page: Page): Promise<string> {
  await page.click('[data-testid="boards-add-open"]');
  await page.fill('[data-testid="boards-new-label"]', LONG_BOARD_NAME);
  await page.fill(
    '[data-testid="boards-new-template"]',
    'https://www.example.com/jobs?q={keyword}',
  );
  await page.click('[data-testid="boards-add-submit"]');
  const row = page.locator('[data-testid="boards-list"] li', { hasText: LONG_BOARD_NAME });
  await row.waitFor();
  return (await row.getAttribute('data-testid')) ?? '?';
}

/** The long-named row holds its tick, its name and both arrows, nothing past its edge. */
async function longRowProblems(page: Page, rowId: string): Promise<string[]> {
  return page.evaluate((id) => {
    const row = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
    const edge = row.getBoundingClientRect();
    const problems: string[] = [];
    const parts = {
      tick: row.querySelector('input[type="checkbox"]'),
      name: row.querySelector('label span'),
      up: row.querySelector('[data-testid^="board-up-"]'),
      down: row.querySelector('[data-testid^="board-down-"]'),
    };
    for (const [name, part] of Object.entries(parts)) {
      if (part === null) {
        problems.push(`${id}: no ${name}`);
        continue;
      }
      const box = part.getBoundingClientRect();
      if (box.width === 0) problems.push(`${id}: its ${name} is squeezed to nothing`);
      if (box.left < edge.left - 0.5 || box.right > edge.right + 0.5) {
        problems.push(`${id}: its ${name} reaches past the row`);
      }
    }
    return problems;
  }, rowId);
}

describe('The last tick boxes wear the house look, 44px on a phone (L-469)', () => {
  for (const viewport of [PHONE, { width: 768, height: 1024 }, { width: 1280, height: 800 }]) {
    const label = `${String(viewport.width)}×${String(viewport.height)}`;

    it(`at ${label} every Settings tick is a blue 16px box in a whole-pixel label, and the key rows stay whole`, async () => {
      const page = await settingsWithTicks(viewport);
      const seen = await settingsTicks(page);
      console.log(`Settings ticks at ${label}: ${JSON.stringify(seen)}`);
      assert.deepEqual(tickProblems(seen, viewport.width < 768), []);
      assert.deepEqual(settingsFoldMarkProblems(await settingsFoldMarks(page)), []);
      assert.deepEqual(await sidewaysOverflow(page), []);
      await page.context().close();
    });
  }

  it('boundary: at 375 a board with a 60-character name keeps its tick, name and both arrows in the row', async () => {
    const page = await settingsWithRows(PHONE);
    const rowId = await addLongBoard(page);
    assert.deepEqual(await longRowProblems(page, rowId), []);
    const boards = tickProblems(await settingsTicks(page), true).filter((line) =>
      line.startsWith('board-'),
    );
    assert.deepEqual(boards, []);
    assert.deepEqual(await sidewaysOverflow(page), []);
    await page.context().close();
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a short phone label, a grey box, a small box and a half-pixel row are reported', async () => {
    const page = await settingsWithTicks(PHONE);
    await page.evaluate(() => {
      const pick = (id: string): HTMLElement =>
        document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
      pick('board-toggle-linkedin').closest('label')!.style.minHeight = '0';
      pick('settings-telemetry').style.accentColor = 'auto';
      pick('custom-service-own-network').style.width = '13px';
      document.querySelector<HTMLElement>(
        '[data-testid="boards-list"] li:last-child',
      )!.style.height = '50.5px';
    });
    const problems = tickProblems(await settingsTicks(page), true);
    for (const expected of [
      'board-toggle-linkedin: label is 24px tall on a phone, under 44',
      "settings-telemetry has the browser's own colour",
      'custom-service-own-network box is 13×16, not 16×16',
      ': row is 50.5px, not a whole pixel',
    ]) {
      assert.ok(
        problems.some((line) => line.includes(expected)),
        `"${expected}" was not reported: ${JSON.stringify(problems)}`,
      );
    }
    await page.context().close();
  });
});
