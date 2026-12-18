/**
 * `npm run notes:audit` (scripts/notes/audit.ts, SPEC §7 Library "Check
 * formatting"): its pure parts — the command line (never --remote), the
 * local D1 rows, a Settings backup read back through the real export
 * builder and zip, and the report with its exit codes.
 */
import { strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import {
  AUDIT_SQL,
  auditReport,
  parseAuditArgs,
  readBackup,
  rowsFromD1,
  rowsFromNotesFiles,
  runAudit,
  splitMetadataComment,
  UsageError,
} from '../scripts/notes/audit';
import { auditDeck } from '../src/shared/notesFormat';
import { buildExportFiles } from '../src/worker/export';
import { card, position } from './helpers/dedupDeck';

describe('the command line', () => {
  it('reads the local D1 by default, a scratch one with --persist-to, a backup with --backup', () => {
    expect(parseAuditArgs([])).toEqual({ source: { kind: 'd1', persist: [] }, strict: false });
    expect(parseAuditArgs(['--persist-to', 'x', '--strict'])).toEqual({
      source: { kind: 'd1', persist: ['--persist-to', resolve('x')] },
      strict: true,
    });
    expect(parseAuditArgs(['--persist-to=x']).source).toEqual({
      kind: 'd1',
      persist: ['--persist-to', resolve('x')],
    });
    expect(parseAuditArgs(['--backup', 'matmind-export.zip'])).toEqual({
      source: { kind: 'backup', file: 'matmind-export.zip' },
      strict: false,
    });
  });

  it('never --remote: the owner downloads a backup instead', () => {
    expect(() => parseAuditArgs(['--remote'])).toThrow(UsageError);
    expect(() => parseAuditArgs(['--remote'])).toThrow(/Download backup|backup/);
  });

  it('refuses what it cannot read', () => {
    for (const argv of [
      ['--fix'],
      ['--backup'],
      ['--backup', '--strict'],
      ['--persist-to'],
      ['--backup', 'a.zip', '--persist-to', 'x'],
    ]) {
      expect(() => parseAuditArgs(argv), argv.join(' ')).toThrow(UsageError);
    }
  });
});

describe('the local D1', () => {
  it('reads live cards under live positions only, and parses each row', () => {
    expect(AUDIT_SQL).toContain('t.deleted_at IS NULL AND p.deleted_at IS NULL');
    const rows = rowsFromD1([
      {
        id: 'dogfight',
        name: 'Dogfight',
        position_name: 'Half Guard Bottom',
        type: 'sweep',
        notes_md: '- If no space: drop the knee',
        updated_at: '2026-10-28T10:00:00.000Z',
      },
    ]);
    expect(rows).toEqual([
      {
        id: 'dogfight',
        name: 'Dogfight',
        position_id: 'Half Guard Bottom',
        type: 'sweep',
        notes_md: '- If no space: drop the knee',
        updated_at: '2026-10-28T10:00:00.000Z',
        deleted_at: null,
      },
    ]);
    expect(() => rowsFromD1([{ id: 'x' }])).toThrow();
  });
});

describe('a Settings backup, read back through the real export and zip', () => {
  const half = position('half_guard_bottom', 'Half Guard Bottom');
  const dogfight = card(
    'dogfight',
    half.id,
    'Dogfight',
    'sweep',
    null,
    'He drives in | low',
    '- If no grip on the far leg: drop the knee\n- **Otherwise:** swing over',
  );
  const page = { ...card('principles', half.id, 'Principles', 'reference', null, null, '1. Base') };
  const tidy = card('tidy', half.id, 'Tidy Card', null, null, null, '- Knee in\n- Come up');

  function backup(): Record<string, Uint8Array> {
    const files = buildExportFiles([half], [dogfight, page, tidy], [], []);
    const zippable: Zippable = {};
    for (const [path, content] of Object.entries(files)) zippable[path] = strToU8(content);
    return unzipSync(zipSync(zippable));
  }

  it('finds every card with its type and notes', () => {
    const rows = rowsFromNotesFiles(backup());
    expect(rows.map((row) => [row.name, row.type, row.notes_md])).toEqual([
      ['Dogfight', 'sweep', dogfight.notes_md],
      ['Principles', 'reference', '1. Base'],
      ['Tidy Card', null, tidy.notes_md],
    ]);
    expect(rows.every((row) => row.position_id === 'Half Guard Bottom')).toBe(true);
  });

  it('audits it like the app: the page left out, the untidy card listed', () => {
    const audit = auditDeck(rowsFromNotesFiles(backup()));
    expect(audit.checked).toBe(2);
    expect(audit.references).toBe(1);
    expect(audit.cards.map((c) => [c.name, c.tidy])).toEqual([
      ['Dogfight', '- **If no grip on the far leg:** drop the knee\n- **Otherwise:** swing over'],
    ]);
  });

  it('reads the type from the metadata comment, even when a later field holds " | "', () => {
    expect(splitMetadataComment('<!-- matmind type: sweep | trigger: a | b -->\n\n- x')).toEqual({
      type: 'sweep',
      notes: '- x',
    });
    expect(splitMetadataComment('<!-- matmind type: reference -->')).toEqual({
      type: 'reference',
      notes: '',
    });
    expect(splitMetadataComment('<!-- matmind trigger: when -->\n- x')).toEqual({
      type: null,
      notes: '- x',
    });
    expect(splitMetadataComment('- no comment')).toEqual({ type: null, notes: '- no comment' });
  });
});

describe('review 1 (2026-10-29): a backup reads exactly, or says it cannot', () => {
  const half = position('half_guard_bottom', 'Half Guard Bottom');
  const zipOf = (files: Record<string, string>): Record<string, Uint8Array> => {
    const zippable: Zippable = {};
    for (const [path, content] of Object.entries(files)) zippable[path] = strToU8(content);
    return unzipSync(zipSync(zippable));
  };
  const dogfight = card(
    'dogfight',
    half.id,
    'Dogfight',
    'sweep',
    null,
    'He stands --> I follow',
    '## Setup\n- Underhook\n## Finish\n- Come up',
  );

  it('M3: a new backup is read from techniques.json — a "## " line in notes is one card, to tidy', () => {
    const files = buildExportFiles([half], [dogfight], [], []);
    const { rows, exact } = readBackup(zipOf(files));
    expect(exact).toBe(true);
    expect(rows.map((row) => [row.name, row.position_id, row.notes_md])).toEqual([
      ['Dogfight', 'Half Guard Bottom', dogfight.notes_md],
    ]);
    const report = auditReport(auditDeck(rows), { strict: false });
    expect(report.exitCode).toBe(1);
    expect(report.lines.join('\n')).toContain('TIDY    Dogfight (Half Guard Bottom)');
  });

  it('M3: an older backup (no techniques.json) is read from its notes files and says so — no ✓', () => {
    const files = buildExportFiles(
      [half],
      [card('knee', half.id, 'Knee', null, null, null, '- Knee in')],
      [],
      [],
    );
    delete files['techniques.json'];
    const { rows, exact } = readBackup(zipOf(files));
    expect(exact).toBe(false);
    const report = auditReport(auditDeck(rows), { strict: false, approximate: true });
    expect(report.exitCode).toBe(0);
    expect(report.lines.join('\n')).toContain('an older backup');
    expect(report.lines).not.toContain('✓ every card is correctly formatted');
  });

  it('L7: a trigger holding " -->" stays in the comment, never in the notes', () => {
    const files = buildExportFiles(
      [half],
      [{ ...dogfight, notes_md: '- Grip the collar' }],
      [],
      [],
    );
    delete files['techniques.json'];
    const rows = rowsFromNotesFiles(zipOf(files));
    expect(rows.map((row) => [row.type, row.notes_md])).toEqual([['sweep', '- Grip the collar']]);
  });

  it('L6: a backup that cannot be read is exit 2 with a line, never 1 ("cards to tidy")', () => {
    const missing = runAudit(['--backup', 'missing.zip'], {
      readFile: () => {
        throw new Error("ENOENT: no such file or directory, open 'missing.zip'");
      },
      d1: () => [],
    });
    expect(missing.exitCode).toBe(2);
    expect(missing.lines.join('\n')).toContain('could not read');
    const corrupt = runAudit(['--backup', 'x.zip'], {
      readFile: () => new Uint8Array([1, 2, 3]),
      d1: () => [],
    });
    expect(corrupt.exitCode).toBe(2);
    const d1Down = runAudit([], {
      readFile: () => new Uint8Array(),
      d1: () => {
        throw new Error('wrangler failed');
      },
    });
    expect(d1Down.exitCode).toBe(2);
    expect(
      runAudit(['--remote'], { readFile: () => new Uint8Array(), d1: () => [] }).exitCode,
    ).toBe(2);
  });
});

describe('review 2 (2026-10-29): a zip that is no backup', () => {
  const zipOf = (files: Record<string, string>): Record<string, Uint8Array> => {
    const zippable: Zippable = {};
    for (const [path, content] of Object.entries(files)) zippable[path] = strToU8(content);
    return unzipSync(zipSync(zippable));
  };

  it('A1: neither techniques.json nor notes files — "not a MatMind backup", exit 2', () => {
    expect(() => readBackup(zipOf({ 'holiday.jpg': 'x' }))).toThrow(/not a MatMind backup/);
    const result = runAudit(['--backup', 'holiday.zip'], {
      readFile: () => zipSync({ 'holiday.jpg': strToU8('x') }),
      d1: () => [],
    });
    expect(result.exitCode).toBe(2);
    expect(result.lines.join('\n')).toContain('not a MatMind backup');
  });

  it('A1: a backup re-zipped under one folder is still read', () => {
    const half = position('half_guard_bottom', 'Half Guard Bottom');
    const files = buildExportFiles(
      [half],
      [card('dogfight', half.id, 'Dogfight', 'sweep', null, null, '- If no space: drop the knee')],
      [],
      [],
    );
    const nested: Record<string, string> = {};
    for (const [path, content] of Object.entries(files))
      nested[`matmind-export-2026-10-29/${path}`] = content;
    const { rows, exact } = readBackup(zipOf(nested));
    expect(exact).toBe(true);
    expect(rows.map((row) => row.name)).toEqual(['Dogfight']);
  });
});

describe('the report and its exit code', () => {
  const row = (id: string, notes: string) => ({
    id,
    name: id,
    position_id: 'Standing',
    type: 'takedown',
    notes_md: notes,
    updated_at: '',
    deleted_at: null,
  });

  it('a card to tidy fails the audit (exit 1) and says how to fix it in the app', () => {
    const report = auditReport(auditDeck([row('Single Leg', '- If he sprawls: shin whizzer')]), {
      strict: false,
    });
    expect(report.exitCode).toBe(1);
    expect(report.lines).toContain('TIDY    Single Leg (Standing) — 1 condition in bold');
    expect(report.lines.join('\n')).toContain('Library → Check formatting → Tidy all');
  });

  it('advice alone passes (exit 0) unless --strict', () => {
    const audit = auditDeck([row('Ankle Pick', '')]);
    const relaxed = auditReport(audit, { strict: false });
    expect(relaxed.exitCode).toBe(0);
    expect(relaxed.lines).toContain('ADVICE  Ankle Pick (Standing) — No steps yet.');
    expect(auditReport(audit, { strict: true }).exitCode).toBe(1);
  });

  it('a deck in the house format passes and says so', () => {
    const report = auditReport(auditDeck([row('Knee Slide', '- Knee in\n- Come up')]), {
      strict: true,
    });
    expect(report.exitCode).toBe(0);
    expect(report.lines).toContain('✓ every card is correctly formatted');
    expect(report.lines[0]).toBe(
      'Notes format — 1 review card checked (0 reference pages left out)',
    );
    expect(report.lines).toContain(
      'PASS    1 of 1 card in the house format with nothing to suggest',
    );
  });
});
