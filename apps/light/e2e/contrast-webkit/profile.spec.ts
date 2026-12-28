/**
 * Rendered WebKit checks for Profile.
 *
 * One of the files that used to be `contrast-webkit.spec.ts`, split by screen
 * so two changes rarely edit the same test file (L-475). The harness, the
 * honest limits and how this runs are in `session.ts`.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type Page } from 'playwright-core';
import { contrast, goTo, judge, open, useHarness } from './session.ts';
import { profileWithCvs, sidewaysOverflow, YOUR_CV } from './shared.ts';

useHarness();

/**
 * Rename and Delete for a saved CV (L-408). jsdom lays nothing out, so
 * `Profile.cvManage.test.tsx` proves what is stored and said, and not where
 * anything lands. This draws Profile's real "Your CV" section (the harness's
 * `__mountYourCv`) in the real Profile column, with one name as long as a name
 * may be (100 characters, no spaces), and measures three states at the
 * smallest window and on a phone: the rows at rest, the name box with its
 * error, and the delete question. The colours of each are measured with it.
 */
const SAVED_CV_WINDOWS = [
  { name: '1280×800', width: 1280, height: 800, button: 24 },
  { name: '1000×700', width: 1000, height: 700, button: 24 },
  // A phone: every button is a thumb target, 44px (L-81).
  { name: '375×812', width: 375, height: 812, button: 44 },
] as const;

/** Every drawn control and line of the section: inside it, and each button tall enough. */
async function cvSectionProblems(page: Page, minButton: number): Promise<string[]> {
  return page.evaluate(
    ({ root, min }) => {
      const section = document.querySelector(`${root} [data-testid="profile-cv"]`);
      if (section === null) return ['no "Your CV" section'];
      const frame = section.getBoundingClientRect();
      const problems: string[] = [];
      const parts = section.querySelectorAll(
        'button, input, label, [role="alert"], [data-testid="profile-cv-name"], [data-testid="profile-cv-facts"]',
      );
      if (parts.length < 4) problems.push(`only ${String(parts.length)} parts drawn`);
      for (const part of parts) {
        if (part.closest('[role="dialog"]') !== null) continue;
        const box = part.getBoundingClientRect();
        // A file input kept off screen for the upload button is not drawn.
        if (box.width < 1 || box.height < 1) continue;
        const name = part.getAttribute('data-testid') ?? part.tagName.toLowerCase();
        if (box.left < frame.left - 0.5 || box.right > frame.right + 0.5) {
          problems.push(`${name}: outside the section`);
        }
        if (part.tagName === 'BUTTON' && box.height < min - 0.5) {
          problems.push(`${name}: ${String(Math.round(box.height))}px tall, under ${String(min)}`);
        }
      }
      return problems;
    },
    { root: YOUR_CV, min: minButton },
  );
}

/** The delete question: wholly inside the window, its heading and buttons inside it. */
async function cvQuestionProblems(page: Page, minButton: number): Promise<string[]> {
  return page.evaluate((min) => {
    const dialog = document.querySelector('[data-testid="profile-cv-delete-dialog"]');
    if (dialog === null) return ['no question'];
    const problems: string[] = [];
    const box = dialog.getBoundingClientRect();
    if (
      box.left < 0 ||
      box.top < 0 ||
      box.right > window.innerWidth + 0.5 ||
      box.bottom > window.innerHeight + 0.5
    ) {
      problems.push('the question is not wholly inside the window');
    }
    for (const id of ['profile-cv-delete-title', 'profile-cv-delete-body']) {
      const text = dialog.querySelector(`#${id}`);
      if (text === null) problems.push(`${id}: missing`);
      else if (text.scrollWidth > text.clientWidth + 1) problems.push(`${id}: runs off its line`);
    }
    for (const id of ['profile-cv-delete-cancel', 'profile-cv-delete-confirm']) {
      const button = dialog.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect();
      if (button === undefined) {
        problems.push(`${id}: missing`);
        continue;
      }
      if (
        button.left < box.left - 0.5 ||
        button.right > box.right + 0.5 ||
        button.bottom > box.bottom + 0.5
      ) {
        problems.push(`${id}: outside the question`);
      }
      if (button.height < min - 0.5) {
        problems.push(`${id}: ${String(Math.round(button.height))}px tall, under ${String(min)}`);
      }
    }
    if (document.activeElement?.getAttribute('data-testid') !== 'profile-cv-delete-cancel') {
      problems.push('focus did not open on Cancel');
    }
    return problems;
  }, minButton);
}

describe('Rename and Delete for a saved CV (L-408)', () => {
  for (const size of SAVED_CV_WINDOWS) {
    it(`at ${size.name} each row shows its name, facts, Rename and Delete inside the section`, async () => {
      const page = await profileWithCvs(size);
      const problems = await cvSectionProblems(page, size.button);
      console.log(`CV rows at ${size.name}: ${JSON.stringify(problems)}`);
      assert.deepEqual(problems, []);
      assert.deepEqual(await sidewaysOverflow(page), []);
      assert.equal(
        await page.locator(`${YOUR_CV} [data-testid^="profile-cv-rename-"]`).count(),
        2,
        'one Rename per CV',
      );
      assert.equal(
        await page.locator(`${YOUR_CV} [data-testid^="profile-cv-delete-"]`).count(),
        2,
        'one Delete per CV',
      );
      judge(`CV rows (${size.name})`, await contrast(page));
      await page.context().close();
    });

    it(`at ${size.name} the name box, its error, Save and Cancel sit inside the section`, async () => {
      const page = await profileWithCvs(size);
      await page.click('[data-testid="profile-cv-rename-cv-2"]');
      await page.fill('[data-testid="profile-cv-name-input-cv-2"]', '');
      await page.click('[data-testid="profile-cv-name-save-cv-2"]');
      const error = page.locator('[data-testid="profile-cv-name-error-cv-2"]');
      await error.waitFor();
      assert.equal(await error.textContent(), 'Give the CV a name.');

      const problems = await cvSectionProblems(page, size.button);
      console.log(`CV name box at ${size.name}: ${JSON.stringify(problems)}`);
      assert.deepEqual(problems, []);
      assert.deepEqual(await sidewaysOverflow(page), []);
      judge(`CV name box with its error (${size.name})`, await contrast(page));
      await page.context().close();
    });

    for (const [id, says] of [
      ['cv-1', 'This also deletes 3 saved checks made with this CV.'],
      // The 100-character name: the heading must wrap, not run off the question.
      ['cv-2', 'No saved checks use this CV.'],
    ] as const) {
      it(`at ${size.name} the delete question for ${id} is inside the window, opens on Cancel and says what goes`, async () => {
        const page = await profileWithCvs(size);
        await page.click(`[data-testid="profile-cv-delete-${id}"]`);
        const body = page.locator('[data-testid="profile-cv-delete-body"]');
        await body.waitFor();
        assert.ok((await body.textContent())?.startsWith(says), `the question says: ${says}`);

        const problems = await cvQuestionProblems(page, size.button);
        console.log(`CV delete question (${id}) at ${size.name}: ${JSON.stringify(problems)}`);
        assert.deepEqual(problems, []);
        judge(`CV delete question, ${id} (${size.name})`, await contrast(page));

        // Escape answers "no": the question goes and both CVs are still listed.
        await page.keyboard.press('Escape');
        await page.waitForSelector('[data-testid="profile-cv-delete-dialog"]', {
          state: 'detached',
        });
        assert.equal(await page.locator(`${YOUR_CV} [data-testid="profile-cv-name"]`).count(), 2);
        await page.context().close();
      });
    }
  }

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a button pushed out of the section is reported', async () => {
    const page = await profileWithCvs(SAVED_CV_WINDOWS[2]);
    await page.evaluate(() => {
      const button = document.querySelector<HTMLElement>('[data-testid="profile-cv-delete-cv-1"]');
      if (button !== null) button.style.cssText = 'min-width:900px;min-height:0;height:20px';
    });
    const problems = await cvSectionProblems(page, SAVED_CV_WINDOWS[2].button);
    assert.ok(
      problems.includes('profile-cv-delete-cv-1: outside the section') &&
        problems.some((line) => line.startsWith('profile-cv-delete-cv-1: 20px tall')),
      `the pushed-out button was not flagged: ${JSON.stringify(problems)}`,
    );
    await page.context().close();
  });

  it('the check can fail: a question wider than the window is reported', async () => {
    const page = await profileWithCvs(SAVED_CV_WINDOWS[2]);
    await page.click('[data-testid="profile-cv-delete-cv-2"]');
    await page.waitForSelector('[data-testid="profile-cv-delete-dialog"]');
    await page.evaluate(() => {
      const dialog = document.querySelector<HTMLElement>(
        '[data-testid="profile-cv-delete-dialog"]',
      );
      if (dialog !== null) dialog.style.cssText = 'min-width:900px';
    });
    const problems = await cvQuestionProblems(page, SAVED_CV_WINDOWS[2].button);
    assert.ok(
      problems.includes('the question is not wholly inside the window'),
      `the wide question was not flagged: ${JSON.stringify(problems)}`,
    );
    await page.context().close();
  });
});

/**
 * Each saved CV is one row (L-436). `Profile.cvManage.test.tsx` proves the
 * row's shape; jsdom lays nothing out, so this measures where it lands, using
 * L-408's real "Your CV" section, whose second CV has a 100-character name
 * with no spaces. At 1000×700 Rename and Delete sit to the right of the name;
 * on a phone they sit under it. At both, nothing scrolls sideways, every
 * button is wholly on screen, and the long name wraps inside its row.
 */
const CV_ROW_WINDOWS = [
  { name: '1000×700', width: 1000, height: 700, phone: false },
  { name: '375×812', width: 375, height: 812, phone: true },
] as const;

/** What is wrong with where each row's name, facts and buttons land. */
async function cvRowProblems(page: Page, phone: boolean): Promise<string[]> {
  return page.evaluate(
    ({ root, phone }) => {
      const rows = document.querySelectorAll(`${root} [data-testid="profile-cv-list"] > li`);
      if (rows.length !== 2) return [`${String(rows.length)} rows, not 2`];
      const problems: string[] = [];
      for (const row of rows) {
        const name = row.querySelector<HTMLElement>('[data-testid="profile-cv-name"]');
        const facts = row.querySelector('[data-testid="profile-cv-facts"]');
        const buttons = [...row.querySelectorAll('button')];
        if (name === null || facts === null || buttons.length !== 2) {
          problems.push('a row is missing its name, facts or buttons');
          continue;
        }
        const label = name.textContent ?? '';
        const nameBox = name.getBoundingClientRect();
        const text = [nameBox, facts.getBoundingClientRect()];
        const textRight = Math.max(...text.map((box) => box.right));
        const textBottom = Math.max(...text.map((box) => box.bottom));
        const frame = row.getBoundingClientRect();

        if (name.scrollWidth > name.clientWidth + 1)
          problems.push(`${label}: name runs off its line`);
        if (label.length === 100) {
          const line = parseFloat(getComputedStyle(name).lineHeight);
          if (!(nameBox.height > line * 1.5)) {
            problems.push(`${label}: the long name did not wrap`);
          }
        }

        for (const button of buttons) {
          const box = button.getBoundingClientRect();
          const which = `${label}: ${button.textContent ?? ''}`;
          if (box.left < 0 || box.right > window.innerWidth + 0.5) {
            problems.push(`${which}: not wholly on screen`);
          }
          if (box.left < frame.left - 0.5 || box.right > frame.right + 0.5) {
            problems.push(`${which}: outside its row`);
          }
          if (phone) {
            if (box.top < textBottom - 0.5) problems.push(`${which}: not under the name`);
          } else if (
            box.left < textRight - 0.5 ||
            box.top >= textBottom ||
            box.bottom <= nameBox.top
          ) {
            problems.push(`${which}: not beside the name`);
          }
        }
      }
      return problems;
    },
    { root: YOUR_CV, phone },
  );
}

describe('each saved CV is one row (L-436)', () => {
  for (const size of CV_ROW_WINDOWS) {
    it(`at ${size.name} the buttons sit ${size.phone ? 'under' : 'beside'} the name, wholly on screen, and the 100-character name wraps`, async () => {
      const page = await profileWithCvs(size);
      const problems = await cvRowProblems(page, size.phone);
      console.log(`CV rows (L-436) at ${size.name}: ${JSON.stringify(problems)}`);
      assert.deepEqual(problems, []);
      assert.deepEqual(await sidewaysOverflow(page), []);
      await page.context().close();
    });
  }

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: stacked buttons at 1000 and a name that will not wrap are reported', async () => {
    const page = await profileWithCvs(CV_ROW_WINDOWS[0]);
    await page.evaluate((root) => {
      for (const row of document.querySelectorAll<HTMLElement>(
        `${root} [data-testid="profile-cv-list"] > li`,
      )) {
        row.style.flexDirection = 'column';
      }
      const name = document.querySelector<HTMLElement>(`${root} [data-testid="profile-cv-name"]`);
      if (name !== null) name.style.cssText = 'white-space:nowrap;overflow:hidden;width:200px';
    }, YOUR_CV);
    const problems = await cvRowProblems(page, false);
    assert.ok(
      problems.some((line) => line.endsWith(': not beside the name')) &&
        problems.some((line) => line.endsWith(': name runs off its line')) &&
        problems.some((line) => line.endsWith(': the long name did not wrap')),
      `the broken rows were not flagged: ${JSON.stringify(problems)}`,
    );
    await page.context().close();
  });
});

/**
 * Profile's checklist (L-413). jsdom lays nothing out, so
 * `Profile.progress.test.tsx` proves what is counted and said, and not where
 * anything lands. The harness's `?profile=` gives the real Profile, in the
 * real shell, a profile with none, five or all six of its parts filled in.
 * Each is measured at the two desktop sizes and on a phone: the card is on
 * screen under the page header, its count, six pills, "Next:" line and button
 * are inside it, and the colours of both pill states are measured with it.
 */
const CHECKLIST_WINDOWS = [
  { name: '1280×800', width: 1280, height: 800, button: 24 },
  { name: '1000×700', width: 1000, height: 700, button: 24 },
  // A phone: every button is a thumb target, 44px (L-81).
  { name: '375×812', width: 375, height: 812, button: 44 },
] as const;

const CHECKLIST_STATES = [
  { filled: 'none', says: '0 of 6 parts filled in', next: 'Next: Your CV', ticks: 0 },
  {
    filled: 'five',
    says: '5 of 6 parts filled in',
    next: 'Next: What energises you, what drains you',
    ticks: 5,
  },
  { filled: 'six', says: 'All 6 parts filled in.', next: null, ticks: 6 },
] as const;

const CHECKLIST = '[data-testid="profile-progress"]';

const HELD_ON_A_DESKTOP = ['none', 'five', 'six'] as const;

async function openChecklist(
  viewport: { width: number; height: number },
  filled: string,
  late = false,
): Promise<Page> {
  const page = await open(`?seen=1&profile=${filled}${late ? '&profileCvsLate=1' : ''}`, viewport);
  await goTo(page, 'profile');
  await page.waitForSelector(CHECKLIST);
  if (!late) await page.waitForSelector('[data-testid="profile-progress-count"]');
  return page;
}

interface ChecklistReport {
  readonly problems: string[];
  /** How many lines the six pills take. */
  readonly rows: number;
  readonly ticks: number;
  readonly rings: number;
  /** Whether the "Next:" line and the button share a line. */
  readonly nextBesideButton: boolean;
  readonly buttonUnderPills: boolean;
}

/** The card: on screen, clear of "Your CV", and everything it draws inside it. */
async function checklistReport(page: Page, minButton: number): Promise<ChecklistReport> {
  return page.evaluate(
    ({ root, min }) => {
      const problems: string[] = [];
      const none = {
        problems,
        rows: 0,
        ticks: 0,
        rings: 0,
        nextBesideButton: false,
        buttonUnderPills: false,
      };
      const card = document.querySelector(root);
      const area = card?.closest('.overflow-y-auto');
      if (card === null || area === null || area === undefined) {
        problems.push('no checklist inside a scroll area');
        return none;
      }
      const frame = card.getBoundingClientRect();
      const seen = area.getBoundingClientRect();
      if (frame.top < seen.top - 0.5 || frame.bottom > seen.bottom + 0.5) {
        problems.push('the card is not wholly on screen');
      }
      if (frame.left < seen.left - 0.5 || frame.right > seen.right + 0.5) {
        problems.push('the card is wider than its area');
      }
      const inside = (name: string, part: Element | null): DOMRect | null => {
        if (part === null) {
          problems.push(`${name}: missing`);
          return null;
        }
        const box = part.getBoundingClientRect();
        if (box.width < 1 || box.height < 1) problems.push(`${name}: not drawn`);
        if (
          box.left < frame.left - 0.5 ||
          box.right > frame.right + 0.5 ||
          box.top < frame.top - 0.5 ||
          box.bottom > frame.bottom + 0.5
        ) {
          problems.push(`${name}: outside the card`);
        }
        return box;
      };

      inside('count', card.querySelector('#profile-progress-count'));
      const pills = [...card.querySelectorAll('[data-testid^="profile-progress-part-"]')];
      if (pills.length !== 6) problems.push(`${String(pills.length)} pills drawn`);
      const pillBoxes = pills
        .map((pill) => inside(pill.getAttribute('data-testid') ?? 'pill', pill))
        .filter((box): box is DOMRect => box !== null);
      const next = card.querySelector('[data-testid="profile-progress-next"]');
      const nextBox = next === null ? null : inside('next', next);
      const button = inside('button', card.querySelector('[data-testid="profile-progress-fill"]'));
      if (button !== null && button.height < min - 0.5) {
        problems.push(`button: ${String(Math.round(button.height))}px tall, under ${String(min)}`);
      }

      // "Your CV" starts below the card, with a gap: the card does not crowd it.
      const cv = document.querySelector('[data-testid="profile-cv"]')?.getBoundingClientRect();
      if (cv === undefined || cv.top < frame.bottom + 8) problems.push('"Your CV" crowds the card');

      return {
        problems,
        rows: new Set(pillBoxes.map((box) => Math.round(box.top))).size,
        ticks: card.querySelectorAll('[data-mark="tick"]').length,
        rings: card.querySelectorAll('[data-mark="ring"]').length,
        nextBesideButton: nextBox !== null && button !== null && button.top < nextBox.bottom - 0.5,
        buttonUnderPills:
          button !== null && button.top >= Math.max(...pillBoxes.map((box) => box.bottom)) - 0.5,
      };
    },
    { root: CHECKLIST, min: minButton },
  );
}

/** Where "Your CV" starts: the first thing under the card, so it moves if the card grows. */
async function yourCvTop(page: Page): Promise<number> {
  return page.evaluate(
    () => document.querySelector('[data-testid="profile-cv"]')?.getBoundingClientRect().top ?? -1,
  );
}

describe('the Profile checklist (L-413)', () => {
  for (const size of CHECKLIST_WINDOWS) {
    for (const state of CHECKLIST_STATES) {
      it(`at ${size.name}, "${state.says}": the card is on screen with everything inside it`, async () => {
        const page = await openChecklist(size, state.filled);
        assert.equal(
          await page.locator('[data-testid="profile-progress-count"]').textContent(),
          state.says,
        );
        const next = page.locator('[data-testid="profile-progress-next"]');
        if (state.next === null)
          assert.equal(await next.count(), 0, 'no "Next:" when all are done');
        else assert.equal(await next.textContent(), state.next);
        assert.equal(
          await page.locator('[data-testid="profile-progress-fill"]').isDisabled(),
          state.next === null,
          'the button is disabled only when nothing is left',
        );

        const report = await checklistReport(page, size.button);
        console.log(`checklist ${state.filled} at ${size.name}: ${JSON.stringify(report)}`);
        assert.deepEqual(report.problems, []);
        assert.equal(report.ticks, state.ticks, 'one tick per part filled in');
        assert.equal(report.rings, 6 - state.ticks, 'one ring per part not filled in');
        assert.ok(report.buttonUnderPills, 'the button sits under the pills');
        if (size.width < 768) {
          assert.ok(report.rows > 1, 'on a phone the pills wrap');
          assert.ok(!report.nextBesideButton, 'on a phone the button sits under "Next:"');
        } else if (state.next !== null) {
          assert.ok(report.nextBesideButton, '"Next:" and the button share a line');
        }
        assert.deepEqual(await sidewaysOverflow(page), []);
        judge(`checklist, ${state.filled} filled in (${size.name})`, await contrast(page));
        await page.context().close();
      });
    }

    it(`at ${size.name}, "Fill it in" brings the next part on screen and puts the cursor in it`, async () => {
      const page = await openChecklist(size, 'five');
      await page.click('[data-testid="profile-progress-fill"]');
      // The scroll is smooth: wait for the part to come to rest inside the area.
      await page.waitForFunction(() => {
        const part = document.getElementById('profile-part-energy');
        const area = part?.closest('.overflow-y-auto');
        if (part === null || area === null || area === undefined) return false;
        const box = part.getBoundingClientRect();
        const seen = area.getBoundingClientRect();
        return box.top >= seen.top - 0.5 && box.top < seen.top + seen.height / 2;
      });
      assert.equal(
        await page.evaluate(() => document.activeElement?.getAttribute('data-testid')),
        'profile-energising',
      );
      const field = await page.evaluate(() => {
        const box = document.activeElement?.getBoundingClientRect();
        return box === undefined ? null : { top: box.top, bottom: box.bottom };
      });
      assert.ok(
        field !== null && field.top >= 0 && field.bottom <= size.height,
        `the box with the cursor is on screen: ${JSON.stringify(field)}`,
      );
      assert.deepEqual(await sidewaysOverflow(page), []);
      await page.context().close();
    });

    // On a phone the card is only held exactly while "Next:" fits one line. The
    // longest title wraps there (five filled in), and with all six filled in
    // there is no "Next:" line at all, so those two are one line out.
    for (const filled of size.width < 768 ? (['none'] as const) : HELD_ON_A_DESKTOP) {
      it(`at ${size.name}, ${filled} filled in: the card holds its place before the count arrives, and says nothing`, async () => {
        const page = await openChecklist(size, filled, true);
        const waiting = await page.evaluate((root) => {
          const card = document.querySelector<HTMLElement>(root);
          return {
            waiting: card?.getAttribute('data-waiting') ?? null,
            // What a person can read: nothing, while the list is still being read.
            reads: card?.innerText.trim() ?? null,
            height: card?.getBoundingClientRect().height ?? 0,
          };
        }, CHECKLIST);
        assert.deepEqual(
          { waiting: waiting.waiting, reads: waiting.reads },
          { waiting: 'true', reads: '' },
        );
        const before = await yourCvTop(page);

        await page.waitForSelector('[data-testid="profile-progress-count"]');
        const after = await yourCvTop(page);
        console.log(
          `checklist ${filled} at ${size.name}: "Your CV" at ${String(before)} waiting, ${String(after)} answered; card ${String(waiting.height)}px`,
        );
        assert.ok(waiting.height > 60, 'the waiting card takes real room');
        assert.ok(
          Math.abs(after - before) <= 0.5,
          `"Your CV" moved ${String(after - before)}px when the count arrived`,
        );
        await page.context().close();
      });
    }
  }

  // L-416 — while an import is being reviewed "Fill it in" is greyed out, and
  // one line under it says why. The line is a new row in the card, so the page
  // below moves down by that row; the bound here is what "one row" means.
  for (const size of [CHECKLIST_WINDOWS[0], CHECKLIST_WINDOWS[2]]) {
    it(`at ${size.name}, with an import being reviewed, the reason is on screen inside the card (L-416)`, async () => {
      const page = await openChecklist(size, 'five');
      const before = await yourCvTop(page);
      await page.click('[data-testid="profile-import-ajs"]');
      await page.waitForSelector('[data-testid="profile-import-review"]');
      await page.waitForSelector('[data-testid="profile-progress-reason"]');
      // Back to the top, where the card is: the click scrolled to the import.
      await page.evaluate((root) => {
        const area = document.querySelector(root)?.closest('.overflow-y-auto');
        if (area !== null && area !== undefined) area.scrollTop = 0;
      }, CHECKLIST);

      const reason = await page.evaluate((root) => {
        const card = document.querySelector(root);
        const line = card?.querySelector('[data-testid="profile-progress-reason"]');
        const button = card?.querySelector('[data-testid="profile-progress-fill"]');
        const area = card?.closest('.overflow-y-auto');
        if (card == null || line == null || button == null || area == null) return null;
        const frame = card.getBoundingClientRect();
        const seen = area.getBoundingClientRect();
        const box = line.getBoundingClientRect();
        return {
          text: line.textContent,
          describes: button.getAttribute('aria-describedby') === line.id,
          disabled: (button as HTMLButtonElement).disabled,
          drawn: box.width >= 1 && box.height >= 1,
          insideCard:
            box.left >= frame.left - 0.5 &&
            box.right <= frame.right + 0.5 &&
            box.top >= frame.top - 0.5 &&
            box.bottom <= frame.bottom + 0.5,
          onScreen: box.top >= seen.top - 0.5 && box.bottom <= seen.bottom + 0.5,
          underButton: box.top >= button.getBoundingClientRect().bottom - 0.5,
        };
      }, CHECKLIST);
      assert.deepEqual(reason, {
        text: 'Finish the import below first.',
        describes: true,
        disabled: true,
        drawn: true,
        insideCard: true,
        onScreen: true,
        underButton: true,
      });

      const grew = (await yourCvTop(page)) - before;
      assert.ok(grew > 0.5 && grew <= 40, `the card grew by ${String(grew)}px, not one row`);
      assert.deepEqual(await sidewaysOverflow(page), []);
      judge(`checklist with an import being reviewed (${size.name})`, await contrast(page));
      await page.context().close();
    });
  }

  // NEGATIVE — a check that cannot fail is not a check.
  it('the check can fail: a pill pushed out of the card is reported', async () => {
    const page = await openChecklist(CHECKLIST_WINDOWS[2], 'five');
    await page.evaluate(() => {
      const pill = document.querySelector<HTMLElement>(
        '[data-testid="profile-progress-part-energy"]',
      );
      if (pill !== null) pill.style.cssText = 'min-width:900px';
    });
    const report = await checklistReport(page, CHECKLIST_WINDOWS[2].button);
    assert.ok(
      report.problems.includes('profile-progress-part-energy: outside the card'),
      `the pushed-out pill was not flagged: ${JSON.stringify(report.problems)}`,
    );
    await page.context().close();
  });

  it('the check can fail: a card that grows when the count arrives is reported', async () => {
    const page = await openChecklist(CHECKLIST_WINDOWS[0], 'five', true);
    const before = await yourCvTop(page);
    await page.waitForSelector('[data-testid="profile-progress-count"]');
    await page.evaluate(() => {
      const next = document.querySelector<HTMLElement>('[data-testid="profile-progress-next"]');
      if (next !== null) next.style.cssText = 'padding-bottom:40px';
    });
    assert.ok(Math.abs((await yourCvTop(page)) - before) > 0.5, 'a taller card moved nothing');
    await page.context().close();
  });
});
