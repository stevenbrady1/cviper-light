/**
 * Tests for `readAll` / `writeAll` — the I/O counterparts to the pure
 * `exportBackup` / `importBackup` in `@cviper/core-types`.
 *
 * The properties that matter here are ORDERING and ATOMICITY, so most of these
 * assert the sequence of statements the database was asked to run rather than
 * a returned value. A `writeAll` that inserted the right rows in the wrong
 * order, or committed half of them, would return `ok` either way.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  emptyProfile,
  isErr,
  isOk,
  type Analysis,
  type Application,
  type Cv,
  type Document,
  type InterviewSubstage,
  type Job,
  type Profile,
} from '@cviper/core-types';

const sql = vi.hoisted(() => {
  const execute = vi.fn<(query: string, values?: unknown[]) => Promise<{ rowsAffected: number }>>();
  const select = vi.fn<(query: string, values?: unknown[]) => Promise<unknown[]>>();
  const load = vi.fn<(url: string) => Promise<unknown>>();
  // Stands in for Rust's `db_transaction`: each statement through `execute`,
  // stopping at the first failure. Atomicity itself is tested in sql_gate.rs.
  const transaction = vi.fn(async (statements: { sql: string; values?: unknown[] }[]) => {
    for (const { sql, values } of statements) await execute(sql, values);
  });
  return { execute, select, load, transaction, db: { execute, select, transaction } };
});

vi.mock('./sqlBridge', () => ({ default: { load: sql.load } }));

const PRAGMA = /^PRAGMA/i;

/** Statements sent to `execute`, minus the connection-time pragma. */
function statements(): string[] {
  return sql.execute.mock.calls.map((call) => call[0]).filter((query) => !PRAGMA.test(query));
}

/** The table each INSERT targeted, in the order the inserts were issued. */
function insertedTables(): string[] {
  return statements()
    .map((query) => /^INSERT INTO (\w+)/.exec(query)?.[1])
    .filter((table): table is string => table !== undefined);
}

beforeEach(() => {
  vi.resetModules();
  sql.execute.mockReset();
  sql.transaction.mockClear();
  sql.select.mockReset();
  sql.load.mockReset();

  sql.execute.mockResolvedValue({ rowsAffected: 1 });
  sql.select.mockResolvedValue([]);
  sql.load.mockResolvedValue(sql.db);
});

// --- Fixtures ---------------------------------------------------------------

const JOB: Job = {
  id: 'job-0001',
  source: 'adzuna',
  external_id: 'ADZ-1',
  title: 'Risk Analyst',
  company: 'HSBC',
  agency: null,
  location: 'London',
  salary_min: 65000,
  salary_max: 80000,
  salary_currency: 'GBP',
  salary_period: 'year',
  description: null,
  url: null,
  posted_date: '2026-08-10',
  created_at: '2026-08-19T09:00:00.000Z',
};

const CV: Cv = {
  id: 'cv-0001',
  name: 'Main CV',
  file_path: null,
  extracted_text: null,
  json_resume: null,
  created_at: '2026-08-19T09:01:00.000Z',
};

const APPLICATION: Application = {
  id: 'app-0001',
  job_id: 'job-0001',
  status: 'saved',
  applied_date: null,
  notes: null,
  next_action: null,
  next_action_date: null,
  updated_at: '2026-08-19T09:02:00.000Z',
  interview_substage_id: null,
};

const SUBSTAGE: InterviewSubstage = { id: 'sub-0001', name: 'HR Screen', position: 0 };

const ANALYSIS: Analysis = {
  id: 'ana-0001',
  cv_id: 'cv-0001',
  job_id: 'job-0001',
  provider: 'keyword',
  model: 'none',
  match_score: 44,
  result_json: {
    match_score: 44,
    verdict: 'weak',
    summary: 'Thin overlap.',
    matched_skills: [],
    missing_skills: ['Python'],
    keyword_gaps: ['stress testing'],
    matched_keywords: [],
    suggestions: [],
    ats_notes: [],
  },
  created_at: '2026-08-19T09:03:00.000Z',
};

const DOCUMENT: Document = {
  id: 'doc-0001',
  application_id: 'app-0001',
  kind: 'cover_letter',
  title: 'Cover letter',
  text: 'Dear hiring manager,',
  created_at: '2026-08-19T09:04:00.000Z',
};

const PROFILE: Profile = {
  ...emptyProfile('2026-08-19T09:05:00.000Z'),
  headline: 'Risk analyst',
  languages: [{ name: 'French', level: 'B2' }],
};

const EMPTY = {
  profile: null,
  jobs: [],
  applications: [],
  interview_substages: [],
  documents: [],
  cvs: [],
  analyses: [],
};
const FULL = {
  profile: PROFILE,
  jobs: [JOB],
  applications: [APPLICATION],
  interview_substages: [SUBSTAGE],
  documents: [DOCUMENT],
  cvs: [CV],
  analyses: [ANALYSIS],
};

// --- readAll ----------------------------------------------------------------

describe('readAll', () => {
  it('reads all seven tables in a fixed, deterministic order', async () => {
    const { readAll } = await import('./backup');

    const result = await readAll();

    expect(isOk(result)).toBe(true);
    const queries = sql.select.mock.calls.map((call) => call[0]);
    expect(queries).toHaveLength(7);
    expect(queries[0]).toMatch(/FROM jobs ORDER BY id$/);
    expect(queries[1]).toMatch(/FROM cvs ORDER BY id$/);
    expect(queries[2]).toMatch(/FROM applications ORDER BY id$/);
    expect(queries[3]).toMatch(/FROM analyses ORDER BY id$/);
    expect(queries[4]).toMatch(/FROM documents ORDER BY id$/);
    // The one row, by its fixed id, bound rather than interpolated.
    expect(queries[5]).toMatch(/FROM profile WHERE id = \$1$/);
    expect(sql.select.mock.calls[5]?.[1]).toEqual(['me']);
    // Display order, with `id` as the tie-break so equal positions read stably.
    expect(queries[6]).toMatch(/FROM interview_substages ORDER BY position, id$/);
  });

  it('returns an empty snapshot when the database is empty', async () => {
    const { readAll } = await import('./backup');

    const result = await readAll();

    expect(isOk(result) && result.value).toEqual(EMPTY);
  });

  it('maps every table back into domain objects', async () => {
    const rows = await import('./rows');
    const analysisValues = rows.analysisToValues(ANALYSIS);
    if (!isOk(analysisValues)) throw new Error('fixture failed to serialise');
    const profileValues = rows.profileToValues(PROFILE);
    if (!isOk(profileValues)) throw new Error('fixture failed to serialise');

    const asRow = (columns: readonly string[], values: readonly (string | number | null)[]) =>
      Object.fromEntries(columns.map((column, index) => [column, values[index]]));

    sql.select
      .mockResolvedValueOnce([asRow(rows.JOB_COLUMNS, rows.jobToValues(JOB))])
      .mockResolvedValueOnce([asRow(rows.CV_COLUMNS, rows.cvToValues(CV))])
      .mockResolvedValueOnce([
        asRow(rows.APPLICATION_COLUMNS, rows.applicationToValues(APPLICATION)),
      ])
      .mockResolvedValueOnce([asRow(rows.ANALYSIS_COLUMNS, analysisValues.value)])
      .mockResolvedValueOnce([asRow(rows.DOCUMENT_COLUMNS, rows.documentToValues(DOCUMENT))])
      .mockResolvedValueOnce([asRow(rows.PROFILE_COLUMNS, profileValues.value)])
      .mockResolvedValueOnce([
        asRow(rows.INTERVIEW_SUBSTAGE_COLUMNS, rows.interviewSubstageToValues(SUBSTAGE)),
      ]);

    const { readAll } = await import('./backup');
    const result = await readAll();

    expect(isOk(result) && result.value).toEqual(FULL);
  });

  it('boundary: no profile row reads as null, with everything else intact', async () => {
    const { readAll } = await import('./backup');

    const result = await readAll();

    expect(isOk(result) && result.value.profile).toBeNull();
  });

  it('refuses the whole snapshot when the profile row is unreadable', async () => {
    sql.select.mockImplementation(async (query: string) =>
      /FROM profile/.test(query) ? [{ id: 'me', languages_json: '{broken' }] : [],
    );

    const { readAll } = await import('./backup');
    const result = await readAll();

    expect(isErr(result) && result.error.code).toBe('MALFORMED_ROW');
    expect(isErr(result) && result.error.table).toBe('profile');
  });

  it('refuses the whole snapshot when one row is unreadable', async () => {
    sql.select.mockResolvedValueOnce([{ id: 'job-0001', source: 'monster' }]);

    const { readAll } = await import('./backup');
    const result = await readAll();

    expect(isErr(result) && result.error.code).toBe('MALFORMED_ROW');
    expect(isErr(result) && result.error.table).toBe('jobs');
  });

  it('does not let another operation slip between its seven reads', async () => {
    const order: string[] = [];
    sql.select.mockImplementation(async () => {
      order.push('read');
      return [];
    });
    sql.execute.mockImplementation(async (query: string) => {
      if (!PRAGMA.test(query)) order.push('write');
      return { rowsAffected: 1 };
    });

    const { readAll } = await import('./backup');
    const { upsertJob } = await import('./jobs');

    const snapshot = readAll();
    const write = upsertJob(JOB);
    await Promise.all([snapshot, write]);

    expect(order).toEqual(['read', 'read', 'read', 'read', 'read', 'read', 'read', 'write']);
  });

  it('reports a failed read as an error rather than an empty export', async () => {
    sql.select.mockRejectedValue(new Error('no such table: analyses'));

    const { readAll } = await import('./backup');
    const result = await readAll();

    expect(isErr(result) && result.error.code).toBe('QUERY_FAILED');
  });
});

// --- writeAll ---------------------------------------------------------------

describe('writeAll', () => {
  it('wraps everything in one transaction', async () => {
    const { writeAll } = await import('./backup');

    const result = await writeAll(FULL);

    expect(isOk(result)).toBe(true);
    // ONE Rust call holds the transaction on one connection (L-473).
    expect(sql.transaction).toHaveBeenCalledTimes(1);
    expect(sql.transaction.mock.calls[0]?.[0].map((s) => s.sql)).toEqual(statements());
  });

  it('writes parents before children so the foreign keys hold, then the profile', async () => {
    // `interview_substages` is a parent of `applications` (a card points at one),
    // so it goes first among the tables that have one.
    const { writeAll } = await import('./backup');

    await writeAll(FULL);

    expect(insertedTables()).toEqual([
      'jobs',
      'cvs',
      'interview_substages',
      'applications',
      'documents',
      'analyses',
      'profile',
    ]);
  });

  it('writes the profile INSIDE the transaction, never after the commit', async () => {
    const { writeAll } = await import('./backup');

    await writeAll(FULL);

    const batch = sql.transaction.mock.calls[0]?.[0].map((s) => s.sql) ?? [];
    expect(batch.some((query) => /^INSERT INTO profile/.test(query))).toBe(true);
  });

  it('boundary: a snapshot with no profile writes no profile row and touches nothing else', async () => {
    const { writeAll } = await import('./backup');

    await writeAll({ ...FULL, profile: null });

    expect(insertedTables()).not.toContain('profile');
    expect(insertedTables()).toContain('documents');
  });

  it('writes nothing at all when the profile cannot be serialised', async () => {
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;

    const { writeAll } = await import('./backup');
    const result = await writeAll({
      ...FULL,
      profile: {
        ...PROFILE,
        star_examples: [circular as unknown as Profile['star_examples'][number]],
      },
    });

    expect(isErr(result) && result.error.code).toBe('SERIALISE_FAILED');
    expect(statements()).toEqual([]);
  });

  it('still opens and closes a transaction for an empty payload', async () => {
    const { writeAll } = await import('./backup');

    const result = await writeAll(EMPTY);

    expect(isOk(result)).toBe(true);
    expect(sql.transaction).toHaveBeenCalledTimes(1);
    expect(sql.transaction.mock.calls[0]?.[0]).toEqual([]);
  });

  it('stops at a rejected row and reports it as a constraint failure', async () => {
    sql.execute.mockImplementation(async (query: string) => {
      if (/^INSERT INTO applications/.test(query)) {
        throw new Error('FOREIGN KEY constraint failed');
      }
      return { rowsAffected: 1 };
    });

    const { writeAll } = await import('./backup');
    const result = await writeAll(FULL);

    expect(isErr(result) && result.error.code).toBe('CONSTRAINT_VIOLATION');
    expect(insertedTables()).not.toContain('documents');
  });

  it("reports the database's own words for the failure", async () => {
    sql.execute.mockImplementation(async (query: string) => {
      if (/^INSERT INTO jobs/.test(query)) throw new Error('UNIQUE constraint failed: jobs.id');
      return { rowsAffected: 1 };
    });

    const { writeAll } = await import('./backup');
    const result = await writeAll(FULL);

    expect(isErr(result) && result.error.message).toBe('UNIQUE constraint failed: jobs.id');
  });

  it('writes nothing at all when a record cannot be serialised', async () => {
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;

    const { writeAll } = await import('./backup');
    const result = await writeAll({
      ...FULL,
      analyses: [{ ...ANALYSIS, result_json: circular as unknown as Analysis['result_json'] }],
    });

    expect(isErr(result) && result.error.code).toBe('SERIALISE_FAILED');
    // No transaction at all: the failure is detected before one opens.
    expect(sql.transaction).not.toHaveBeenCalled();
    expect(statements()).toEqual([]);
  });

  it('cannot be interrupted by another operation mid-transaction', async () => {
    const order: string[] = [];
    sql.execute.mockImplementation(async (query: string) => {
      if (!PRAGMA.test(query)) order.push(query.split(' ').slice(0, 3).join(' '));
      return { rowsAffected: 1 };
    });

    const { writeAll } = await import('./backup');
    const { deleteJob } = await import('./jobs');

    const importing = writeAll(FULL);
    const competing = deleteJob('job-0001');
    await Promise.all([importing, competing]);

    // The competing delete runs only after the whole import has been sent.
    expect(order.at(-1)).toBe('DELETE FROM jobs');
    expect(order.filter((query) => query === 'DELETE FROM jobs')).toHaveLength(1);
  });
});
