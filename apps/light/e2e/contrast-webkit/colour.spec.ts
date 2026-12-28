/**
 * Rendered WebKit checks for colour contrast (axe) on every screen.
 *
 * One of the files that used to be `contrast-webkit.spec.ts`, split by screen
 * so two changes rarely edit the same test file (L-475). The harness, the
 * honest limits and how this runs are in `session.ts`.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type Page } from 'playwright-core';
import { contrast, goTo, judge, open, useHarness, VIEWPORTS, VIEWS } from './session.ts';
import { openResults, openSample, profileWithCvs } from './shared.ts';

useHarness();

describe('colour contrast on the rendered app (WCAG 2.1 AA)', () => {
  it('the first-run welcome screen', async () => {
    const page = await open('', VIEWPORTS.desktop);
    judge('welcome', await contrast(page));
    await page.context().close();
  });

  for (const [width, viewport] of Object.entries(VIEWPORTS)) {
    for (const view of VIEWS) {
      it(`the ${view} screen, ${width}`, async () => {
        const page = await open('?seen=1', viewport);
        await goTo(page, view);
        judge(`${view} (${width})`, await contrast(page));
        await page.context().close();
      });
    }
  }

  it('the sample result on the CV check', async () => {
    const page = await open('?seen=1', VIEWPORTS.desktop);
    await goTo(page, 'analysis');
    await page.click('[data-testid="analysis-try-sample"]');
    await page.waitForSelector('[data-testid="analysis-sample"]');
    // The result itself, not just its frame: the score and the skill lists.
    await page.waitForSelector('[data-testid="analysis-sample"] [data-testid="analysis-proof"]', {
      state: 'attached',
    });
    judge('sample result', await contrast(page));
    await page.context().close();
  });

  // NEGATIVE — a check that cannot fail is not a check. Grey #aaa on the
  // app's white card is 2.3:1, and must be caught on the real, styled page.
  it('the check itself: text below 4.5:1 on the styled page is caught', async () => {
    const page = await open('?seen=1', VIEWPORTS.desktop);
    await page.evaluate(() => {
      const probe = document.createElement('p');
      probe.dataset.testid = 'contrast-probe';
      probe.textContent = 'This sentence is too pale to read.';
      probe.style.cssText = 'color:#aaaaaa;background:#ffffff;font-size:14px';
      document.querySelector('main')?.prepend(probe);
    });
    const report = await contrast(page);
    assert.ok(
      report.failures.some((line) => line.includes('contrast-probe')),
      `the pale probe was not flagged: ${JSON.stringify(report.failures)}`,
    );
    await page.context().close();
  });

  it('a board with applications, and one opened at interview stage', async () => {
    const page = await open('?seen=1&entries=1', VIEWPORTS.desktop);
    await goTo(page, 'tracker');
    await page.waitForSelector('[data-testid="tracker-card-c"]');
    judge('board', await contrast(page));
    await page.click('[data-testid="tracker-card-c"]');
    await page.waitForSelector('[data-testid="detail-pane"]');
    judge('opened application', await contrast(page));
    await page.context().close();
  });

  /*
    L-390: the key cards are closed rows now, and axe skips what a closed fold
    hides, so the plain Settings visit above measures less than it used to.
    This puts the inside of a row back under the check: one AI row open, and
    the job-board fold with its Reed row open. With every key saved too, so
    the saved lines and the model in each title are measured.
  */
  for (const [width, viewport] of Object.entries(VIEWPORTS)) {
    for (const query of ['?seen=1', '?seen=1&results=1']) {
      it(`Settings with an AI row and the Reed row open, ${width}, ${query}`, async () => {
        const page = await open(query, viewport);
        await goTo(page, 'settings');
        await page.click('[data-testid="ai-key-row-openai"] > summary');
        await page.locator('[data-testid="ai-key-input-openai"]:visible').waitFor();
        // axe measures only text on screen, so each open row is brought into view.
        await page.locator('[data-testid="ai-key-card-openai"]').scrollIntoViewIfNeeded();
        judge(`settings, AI row open (${width}, ${query})`, await contrast(page));
        await page.click('[data-testid="settings-advanced"] > summary');
        await page.click('[data-testid="key-row-reed"] > summary');
        await page.locator('[data-testid="key-input-reed_api_key"]:visible').waitFor();
        await page.locator('[data-testid="key-card-reed"]').scrollIntoViewIfNeeded();
        judge(`settings, Reed row open (${width}, ${query})`, await contrast(page));
        await page.context().close();
      });
    }
  }

  /*
    L-406: the "On this PC" box at the top of Settings, in each of its three
    states. The plain Settings visit above only ever draws "nothing found",
    because the harness has no Ollama; `?ollama=` makes the probe answer.
    `long` is a model name with nowhere to break: at phone width it must wrap
    inside the box, with the label still inside it and no sideways scroll.
  */
  for (const [width, viewport] of Object.entries(VIEWPORTS)) {
    for (const [state, query, drawn] of [
      ['nothing found', '?seen=1', 'settings-ollama-link'],
      ['ready', '?seen=1&ollama=ready', 'on-this-pc-status'],
      ['no chat model', '?seen=1&ollama=empty', 'settings-ollama-link'],
      ['a very long model name', '?seen=1&ollama=long', 'on-this-pc-status'],
    ] as const) {
      it(`Settings "On this PC", ${state}, ${width}`, async () => {
        const page = await open(query, viewport);
        await goTo(page, 'settings');
        // The probe answers after the screen draws: wait for the state itself.
        await page.locator(`[data-testid="${drawn}"]:visible`).waitFor();
        await page.locator('[data-testid="settings-on-this-pc"]').scrollIntoViewIfNeeded();
        judge(`settings, on this PC, ${state} (${width})`, await contrast(page));

        const spill = await page.evaluate(() => {
          const box = document.querySelector('[data-testid="settings-on-this-pc"]');
          if (box === null) return ['no box'];
          const edge = box.getBoundingClientRect();
          const out = [...box.querySelectorAll('h2, p, [data-testid="on-this-pc-status"]')]
            .filter((part) => {
              const at = part.getBoundingClientRect();
              return at.left < edge.left - 0.5 || at.right > edge.right + 0.5;
            })
            .map((part) => `${part.tagName} leaves the box`);
          // Text too long for its line sticks out of the paragraph without
          // moving the paragraph's own edges, and Settings' scroll area then
          // scrolls sideways in place of the page. So both are asked directly.
          const line = box.querySelector('[data-testid="on-this-pc-line"]');
          if (line !== null && line.scrollWidth > line.clientWidth) out.push('the sentence spills');
          for (const area of [document.documentElement, box.closest('.overflow-y-auto')]) {
            if (area !== null && area.scrollWidth > area.clientWidth) out.push('sideways scroll');
          }
          return out;
        });
        assert.deepEqual(spill, [], `on this PC, ${state} (${width})`);
        await page.context().close();
      });
    }
  }

  /*
    L-410: "What I have agreed to" in Settings, with nothing agreed (the one
    empty line) and with three providers agreed (`?consent=`, three rows, each
    with Withdraw). The plain Settings visit above only ever draws the empty
    line. Rows must stay inside the section with no sideways scroll, Withdraw
    must be a finger-sized target on a phone, and pressing it must take the
    row away.
  */
  for (const [width, viewport] of Object.entries(VIEWPORTS)) {
    it(`Settings "What I have agreed to", nothing agreed, ${width}`, async () => {
      const page = await open('?seen=1', viewport);
      await goTo(page, 'settings');
      const empty = page.locator('[data-testid="settings-agreed-empty"]:visible');
      await empty.waitFor();
      await page.locator('[data-testid="settings-agreed"]').scrollIntoViewIfNeeded();
      judge(`settings, agreed list, nothing agreed (${width})`, await contrast(page));
      assert.equal(
        await empty.textContent(),
        'Nothing yet. A company appears here after you agree to send it your CV.',
      );
      assert.equal(await page.locator('[data-testid="settings-agreed-error"]').count(), 0);
      await page.context().close();
    });

    it(`Settings "What I have agreed to", three agreed, ${width}`, async () => {
      const page = await open('?seen=1&consent=openai,google,mistral', viewport);
      await goTo(page, 'settings');
      const section = page.locator('[data-testid="settings-agreed"]');
      await section.locator('[data-testid="analysis-consent-status-mistral"]:visible').waitFor();
      await section.scrollIntoViewIfNeeded();
      judge(`settings, agreed list, three agreed (${width})`, await contrast(page));

      const seen = await page.evaluate(() => {
        const box = document.querySelector('[data-testid="settings-agreed"]');
        if (box === null) throw new Error('no agreed section');
        const edge = box.getBoundingClientRect();
        const problems = [...box.querySelectorAll('h2, li, li > span, li > button')]
          .filter((part) => {
            const at = part.getBoundingClientRect();
            return at.left < edge.left - 0.5 || at.right > edge.right + 0.5;
          })
          .map((part) => `${part.tagName} leaves the section`);
        for (const area of [document.documentElement, box.closest('.overflow-y-auto')]) {
          if (area !== null && area.scrollWidth > area.clientWidth)
            problems.push('sideways scroll');
        }
        return {
          problems,
          rows: box.querySelectorAll('li').length,
          empty: box.querySelector('[data-testid="settings-agreed-empty"]') !== null,
          buttons: [...box.querySelectorAll('li > button')].map((button) => ({
            text: button.textContent,
            height: button.getBoundingClientRect().height,
          })),
        };
      });
      assert.deepEqual(seen.problems, [], `agreed list, three agreed (${width})`);
      assert.equal(seen.rows, 3);
      assert.equal(seen.empty, false, '"Nothing yet" beside three rows');
      assert.deepEqual(
        seen.buttons.map((button) => button.text),
        ['Withdraw', 'Withdraw', 'Withdraw'],
      );
      if (width === 'phone') {
        for (const button of seen.buttons) {
          assert.ok(button.height >= 44, `Withdraw is ${String(button.height)}px tall on a phone`);
        }
      }

      // Withdraw takes its own row away and leaves the others.
      await section.locator('[data-testid="analysis-consent-withdraw-google"]').click();
      await section
        .locator('[data-testid="analysis-consent-status-google"]')
        .waitFor({ state: 'detached' });
      assert.equal(await section.locator('li').count(), 2);
      assert.equal(
        await section.locator('[data-testid="analysis-consent-status-openai"]').count(),
        1,
      );
      await page.context().close();
    });
  }

  /*
    L-398: "Where to look" is a closed fold now, so the plain Search visit
    above no longer measures its text. This opens it and measures its top and
    its foot in view, with and without a key saved (the keyed boards row).
  */
  for (const [width, viewport] of Object.entries(VIEWPORTS)) {
    for (const query of ['?seen=1', '?seen=1&results=1']) {
      it(`Search with Where to look open, ${width}, ${query}`, async () => {
        const page = await open(query, viewport);
        await goTo(page, 'search');
        await page.click('[data-testid="search-where-fold"] > summary');
        await page.locator('[data-testid="keyless-bar"]:visible').waitFor();
        await page.locator('[data-testid="keyless-feeds"]').scrollIntoViewIfNeeded();
        judge(`search, where open, top (${width}, ${query})`, await contrast(page));
        await page.locator('[data-testid="keyless-bar"]').scrollIntoViewIfNeeded();
        judge(`search, where open, foot (${width}, ${query})`, await contrast(page));
        await page.context().close();
      });
    }
  }
});

/**
 * Placeholder text (L-316). axe's colour-contrast rule does not measure the
 * example text in an empty box, so read the colour WebKit paints it in. Before
 * the theme rule it was the text colour at 50%, about 3.4:1.
 */
const INK_FAINT = 'rgb(95, 107, 128)';

// --color-ink-faint, #5f6b80

async function placeholderColours(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('[placeholder]')].map(
      (box) =>
        `${box.getAttribute('data-testid') ?? box.tagName}: ${getComputedStyle(box, '::placeholder').color}`,
    ),
  );
}

describe('placeholder text is painted in ink-faint (L-316)', () => {
  for (const view of ['profile', 'search'] as const) {
    it(`every placeholder on ${view} computes to the ink-faint colour`, async () => {
      const page = await open('?seen=1', VIEWPORTS.desktop);
      await goTo(page, view);
      const found = await placeholderColours(page);
      assert.ok(found.length >= 4, `${view}: only ${String(found.length)} placeholders found`);
      assert.deepEqual(
        found.filter((line) => !line.endsWith(`: ${INK_FAINT}`)),
        [],
        `${view}: placeholders not in ink-faint`,
      );
      await page.context().close();
    });
  }

  // The rule sits in `@layer base`, so a box's own `placeholder:` class (layer
  // utilities) must still win. SubstageEditor ships `placeholder:text-ink-muted`.
  it("a box's own placeholder: class still beats the theme rule", async () => {
    const page = await open('?seen=1', VIEWPORTS.desktop);
    const colour = await page.evaluate(() => {
      const box = document.createElement('input');
      box.placeholder = 'probe';
      box.className = 'placeholder:text-ink-muted';
      document.querySelector('main')?.prepend(box);
      return getComputedStyle(box, '::placeholder').color;
    });
    assert.equal(colour, 'rgb(70, 83, 106)', 'the per-box ink-muted placeholder lost to the theme');
    await page.context().close();
  });
});

/** What the engine drew for each label: its face, its case and its spacing. */
async function labelStyles(page: Page, selector: string): Promise<string[]> {
  return page.evaluate((query) => {
    const found = [...document.querySelectorAll<HTMLElement>(query)];
    if (found.length === 0) return [`${query}: none drawn`];
    return found.flatMap((element) => {
      const style = getComputedStyle(element);
      const problems: string[] = [];
      if (/mono/i.test(style.fontFamily)) problems.push(`mono face: ${style.fontFamily}`);
      if (style.textTransform !== 'none') problems.push(`text-transform ${style.textTransform}`);
      if (style.letterSpacing !== 'normal') problems.push(`letter-spacing ${style.letterSpacing}`);
      return problems.map((line) => `${element.textContent ?? ''}: ${line}`);
    });
  }, selector);
}

const BAND_LABELS = '[data-testid^="band-scale-label-"]';

describe('the last labels are Inter in normal case, and still readable (L-456)', () => {
  it('on a sample result, the band names and headings are Inter, normal case, spaced normally', async () => {
    const page = await openSample({ width: 1000, height: 700 });
    assert.deepEqual(await labelStyles(page, BAND_LABELS), []);
    assert.deepEqual(await labelStyles(page, '[data-testid="analysis-sample"] h2'), []);
    const words = await page.evaluate((query) => {
      return [...document.querySelectorAll(query)].map((element) => element.textContent);
    }, BAND_LABELS);
    assert.deepEqual(words, ['Weak', 'Possible', 'Strong']);
    await page.context().close();
  });

  it('their colours meet WCAG AA contrast at 12px', async () => {
    const page = await openSample({ width: 1000, height: 700 });
    const report = await contrast(page);
    console.log(`labels: ${String(report.checked)} text nodes passed`);
    assert.ok(report.checked >= 10, `only ${String(report.checked)} text nodes measured`);
    assert.deepEqual(report.failures, [], 'a label is below WCAG AA contrast');
    await page.context().close();
  });

  it('a search result’s source chip is Inter too, and its numbers stay mono', async () => {
    const page = await openResults({ width: 1000, height: 700 });
    assert.deepEqual(await labelStyles(page, '[data-testid^="result-source-"]'), []);
    const salaryFace = await page.evaluate(() => {
      const salary = document.querySelector('[data-testid^="result-salary-"]');
      return salary === null ? null : getComputedStyle(salary).fontFamily;
    });
    if (salaryFace !== null) assert.match(salaryFace, /mono/i);
    await page.context().close();
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a label put back to mono capitals is reported', async () => {
    const page = await openSample({ width: 1000, height: 700 });
    await page.evaluate((query) => {
      const label = document.querySelector<HTMLElement>(query);
      if (label === null) throw new Error('no band label');
      label.style.cssText = 'font-family:monospace;text-transform:uppercase;letter-spacing:0.14em';
    }, BAND_LABELS);
    const problems = await labelStyles(page, BAND_LABELS);
    assert.ok(
      problems.some((line) => line.includes('mono face')),
      JSON.stringify(problems),
    );
    assert.ok(
      problems.some((line) => line.includes('text-transform')),
      JSON.stringify(problems),
    );
    assert.ok(
      problems.some((line) => line.includes('letter-spacing')),
      JSON.stringify(problems),
    );
    await page.context().close();
  });
});

// ---------------------------------------------------------------------------
// Quiet buttons look pressable (L-458). Blue words, red Delete, and the focus
// ring already on them. jsdom paints nothing, so the colour the engine really
// draws is only knowable here.
// ---------------------------------------------------------------------------
const QUIET_BLUE = 'rgb(26, 86, 219)';

const QUIET_DANGER = 'rgb(181, 51, 42)';

const QUIET_WHITE: readonly [number, number, number] = [255, 255, 255];

const QUIET_SUNKEN: readonly [number, number, number] = [237, 240, 245];

function rgbOf(text: string): [number, number, number] {
  const found = /rgba?\((\d+), (\d+), (\d+)/.exec(text);
  if (found === null) throw new Error(`not a colour: ${text}`);
  return [Number(found[1]), Number(found[2]), Number(found[3])];
}

function wcagRatio(a: readonly number[], b: readonly number[]): number {
  const light = (rgb: readonly number[]): number => {
    const [r, g, bl] = rgb.map((v) => {
      const s = (v ?? 0) / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** One line per quiet button whose drawn words are not the colour it should have. */
async function quietWordsProblems(
  page: Page,
  expected: readonly { selector: string; colour: string }[],
): Promise<string[]> {
  const drawn = await page.evaluate(
    (list) =>
      list.map(({ selector }) => {
        const element = document.querySelector<HTMLElement>(selector);
        return element === null
          ? null
          : {
              colour: getComputedStyle(element).color,
              fill: getComputedStyle(element).backgroundColor,
            };
      }),
    expected,
  );
  return expected.flatMap(({ selector, colour }, index) => {
    const seen = drawn[index];
    if (seen === null || seen === undefined) return [`${selector}: not drawn`];
    const problems: string[] = [];
    if (seen.colour !== colour) problems.push(`words ${seen.colour}, wanted ${colour}`);
    if (seen.fill !== 'rgba(0, 0, 0, 0)') problems.push(`resting fill ${seen.fill}`);
    for (const surface of [QUIET_WHITE, QUIET_SUNKEN]) {
      if (wcagRatio(rgbOf(seen.colour), surface) < 4.5)
        problems.push(`words below 4.5:1 on ${surface.join(',')}`);
    }
    return problems.map((line) => `${selector}: ${line}`);
  });
}

async function tailorQuiet(): Promise<Page> {
  const page = await open('?seen=1&cv=short', VIEWPORTS.desktop);
  await goTo(page, 'tailor');
  await page.waitForSelector('[data-testid="tailor-cv-preview-toggle"]');
  return page;
}

describe('quiet buttons read as pressable: blue words, red Delete (L-458)', () => {
  it('on Tailor and Search the quiet buttons are the blue token, with no fill at rest', async () => {
    const page = await tailorQuiet();
    assert.deepEqual(
      await quietWordsProblems(page, [
        { selector: '[data-testid="tailor-cv-preview-toggle"]', colour: QUIET_BLUE },
      ]),
      [],
    );
    await goTo(page, 'search');
    assert.deepEqual(
      await quietWordsProblems(page, [
        { selector: '[data-testid="saved-search-open"]', colour: QUIET_BLUE },
        { selector: '[data-testid="search-bring-in"]', colour: QUIET_BLUE },
      ]),
      [],
    );
    await page.context().close();
  });

  it('on a saved CV Rename is blue and Delete is the danger red', async () => {
    const page = await profileWithCvs(VIEWPORTS.desktop);
    const ids = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid^="profile-cv-rename-"]')].map((e) =>
        (e.getAttribute('data-testid') ?? '').replace('profile-cv-rename-', ''),
      ),
    );
    assert.ok(ids.length >= 1, 'no saved CV drawn');
    const list = ids.flatMap((id) => [
      { selector: `[data-testid="profile-cv-rename-${id}"]`, colour: QUIET_BLUE },
      { selector: `[data-testid="profile-cv-delete-${id}"]`, colour: QUIET_DANGER },
    ]);
    assert.deepEqual(await quietWordsProblems(page, list), []);
    await page.context().close();
  });

  it('Tab onto a quiet button shows the blue focus ring, at 3:1 or better against the page', async () => {
    const page = await tailorQuiet();
    const target = '[data-testid="tailor-cv-preview-toggle"]';
    let reached = false;
    for (let step = 0; step < 80 && !reached; step += 1) {
      await page.keyboard.press('Tab');
      reached = await page.evaluate(
        (selector) => document.activeElement === document.querySelector(selector),
        target,
      );
    }
    assert.ok(reached, 'Tab never reached the button');
    const shadow = await page.evaluate(
      (selector) => getComputedStyle(document.querySelector(selector) as HTMLElement).boxShadow,
      target,
    );
    assert.ok(shadow.includes(QUIET_BLUE), `no blue ring: ${shadow}`);
    assert.ok(wcagRatio(rgbOf(QUIET_BLUE), QUIET_WHITE) >= 3, 'the ring is under 3:1');
    await page.context().close();
  });

  it('contrast: axe passes on Tailor and on Profile with the quiet buttons drawn', async () => {
    const tailor = await tailorQuiet();
    judge('tailor quiet buttons', await contrast(tailor));
    await tailor.context().close();
    const profile = await profileWithCvs(VIEWPORTS.desktop);
    judge('profile quiet buttons', await contrast(profile));
    await profile.context().close();
  });

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: grey words, a blue Delete and a filled button are all reported', async () => {
    const page = await tailorQuiet();
    const selector = '[data-testid="tailor-cv-preview-toggle"]';
    await page.evaluate((query) => {
      const button = document.querySelector<HTMLElement>(query);
      if (button === null) throw new Error('no button');
      button.style.cssText = 'color:rgb(70, 83, 106);background-color:rgb(26, 86, 219)';
    }, selector);
    const problems = await quietWordsProblems(page, [{ selector, colour: QUIET_BLUE }]);
    assert.ok(
      problems.some((line) => line.includes('words rgb(70, 83, 106)')),
      JSON.stringify(problems),
    );
    assert.ok(
      problems.some((line) => line.includes('resting fill')),
      JSON.stringify(problems),
    );
    const wrongDelete = await quietWordsProblems(page, [{ selector, colour: QUIET_DANGER }]);
    assert.ok(wrongDelete.length >= 1, 'a wrong colour for Delete went unreported');
    await page.context().close();
  });
});
