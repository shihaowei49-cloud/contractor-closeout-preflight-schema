import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  CLEAN_CLOSEOUT_PROJECT,
  SAMPLE_CLOSEOUT_PROJECT,
  auditProject,
  lintCloseoutHygiene,
  parsePunchlistText,
  swapPhotos,
  validateCampaignLabel,
  validateCloseoutPreflight,
} from '../src/index.js';
import { runCli } from '../src/cli.js';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');

test('clean closeout work order passes all preflight checks and sign-off gate', () => {
  const report = validateCloseoutPreflight(CLEAN_CLOSEOUT_PROJECT);
  assert.equal(report.readyForSignoff, true);
  assert.equal(report.summary.totalLines, 2);
  assert.equal(report.summary.pairedLines, 2);
  assert.equal(report.summary.readyLines, 2);
  assert.equal(report.summary.totalIssueCount, 0);
  assert.deepEqual(report.openPunchBlockers, []);
  assert.deepEqual(report.duplicateLineNumbers, []);
});

test('sample turnover project flags reversed timestamps, missing after photo, open punch item, and phone PII', () => {
  const report = validateCloseoutPreflight(SAMPLE_CLOSEOUT_PROJECT);
  assert.equal(report.readyForSignoff, false);
  assert.equal(report.summary.swappedPairCount, 1);
  assert.equal(report.summary.missingAfterCount, 1);
  assert.equal(report.summary.openCount, 1);
  assert.equal(report.summary.hygieneFindingCount, 1);

  assert.deepEqual(report.rows[0].findings, ['swappedPhotos']);
  assert.equal(report.rows[0].pairState, 'reversed-timestamps');
  assert.deepEqual(report.rows[1].findings, ['missingAfter']);
  assert.equal(report.rows[1].pairState, 'missing-after');
  assert.deepEqual(report.rows[2].findings, ['open']);
  assert.equal(report.rows[2].hygieneFindings[0].rule, 'digitSequence');
  assert.equal(report.rows[3].isReady, true);
});

test('swapPhotos immutably repairs reversed before and after timestamps', () => {
  const broken = SAMPLE_CLOSEOUT_PROJECT.items[0];
  const fixed = swapPhotos(broken);
  assert.notEqual(fixed, broken);
  assert.equal(broken.beforeTakenAt, '2026-04-21T18:00:00.000Z');
  assert.equal(fixed.beforeTakenAt, '2026-04-20T14:00:00.000Z');
  assert.equal(fixed.afterTakenAt, '2026-04-21T18:00:00.000Z');
  assert.equal(fixed.beforePhoto, 'photos/wo01-vanity-before.jpg');
  assert.equal(fixed.afterPhoto, 'photos/wo01-vanity-after.jpg');

  const rechecked = validateCloseoutPreflight({
    ...CLEAN_CLOSEOUT_PROJECT,
    items: [fixed],
  });
  assert.equal(rechecked.readyForSignoff, true);
});

test('case-insensitive duplicate line numbers and missing line numbers are reconciled accurately', () => {
  const report = validateCloseoutPreflight({
    ...CLEAN_CLOSEOUT_PROJECT,
    workOrderNo: '   ',
    items: [
      { ...CLEAN_CLOSEOUT_PROJECT.items[0], id: 'a', lineNo: 'wo-01' },
      { ...CLEAN_CLOSEOUT_PROJECT.items[1], id: 'b', lineNo: ' WO-01 ' },
      { ...CLEAN_CLOSEOUT_PROJECT.items[1], id: 'c', lineNo: '' },
    ],
  });
  assert.deepEqual(report.projectIssues, ['missingWorkOrderNo']);
  assert.deepEqual(report.duplicateLineNumbers, ['WO-01']);
  assert.equal(report.summary.duplicateLineCount, 2);
  assert.ok(report.rows[0].findings.includes('duplicateLineNo'));
  assert.ok(report.rows[1].findings.includes('duplicateLineNo'));
  assert.ok(report.rows[2].findings.includes('missingLineNo'));
});

test('identical photo references and unparseable ISO timestamps are caught', () => {
  const issues = auditProject({
    workOrderNo: 'WO-900',
    items: [
      {
        id: 'dup-photo',
        lineNo: 'WO-01',
        room: 'Kitchen',
        scopeTitle: 'Replace sink trap',
        status: 'completed',
        notes: '',
        beforePhoto: 'photos/same-file.jpg',
        afterPhoto: 'photos/same-file.jpg',
        beforeTakenAt: '2026-05-01T10:00:00Z',
        afterTakenAt: 'not-a-timestamp',
      },
    ],
  });
  const codes = issues.map((i) => i.code);
  assert.ok(codes.includes('identicalPhotos'));
  assert.ok(codes.includes('invalidTimestamp'));
});

test('closeout-binder preset validates line uniqueness and status without requiring before/after photo pairs', () => {
  const report = validateCloseoutPreflight({
    workOrderNo: 'BINDER-2026-09',
    preset: 'closeout-binder',
    items: [
      {
        id: 'sec-1',
        lineNo: 'TAB-01',
        room: 'Mechanical',
        scopeTitle: 'HVAC startup sheet & warranty certificate',
        status: 'completed',
        notes: 'Signed by commissioning engineer.',
        beforePhoto: null,
        afterPhoto: null,
      },
      {
        id: 'sec-2',
        lineNo: 'TAB-02',
        room: 'Electrical',
        scopeTitle: 'Panel schedule redlines',
        status: 'blocked',
        notes: 'Awaiting inspector sign-off.',
        beforePhoto: null,
        afterPhoto: null,
      },
    ],
  });
  assert.equal(report.rows[0].isReady, true);
  assert.equal(report.rows[0].pairState, 'binder-item');
  assert.deepEqual(report.rows[1].findings, ['blocked']);
  assert.equal(report.summary.blockedCount, 1);
  assert.equal(report.summary.openBlockerCount, 1);
});

test('hygiene linter catches emails, 7+ digit sequences, data URIs, base64 payloads, and invalid campaign tags', () => {
  const base64Leak = 'A'.repeat(164);
  const findings = lintCloseoutHygiene({
    workOrderNo: 'WO-77',
    propertyName: 'Sunset Plaza',
    unitAddress: '900 West Ave',
    contractorName: 'Apex Maintenance',
    contractorContact: 'dispatch@apex.example',
    attribution: {
      utm_source: 'partner_directory',
      utm_campaign: 'leak_5551234@bad',
    },
    items: [
      {
        id: 'h-1',
        lineNo: 'WO-01',
        room: 'Lobby',
        scopeTitle: 'Call resident jane.doe@tenant.example for access',
        status: 'completed',
        notes: `Gate code 884-9921-00 and inline data:image/png;base64,${base64Leak}`,
      },
    ],
  });
  const rules = new Set(findings.map((f) => f.rule));
  assert.ok(rules.has('invalidCampaignSlug'));
  assert.ok(rules.has('emailInPublicText'));
  assert.ok(rules.has('digitSequence'));
  assert.ok(rules.has('embeddedDataUri'));
  assert.ok(rules.has('base64Payload'));

  assert.equal(validateCampaignLabel('github_oss_2026'), true);
  assert.equal(validateCampaignLabel('user@domain.com'), false);
  assert.equal(validateCampaignLabel('phone_555_123_4567'), false);
});

test('parsePunchlistText auto-numbers new lines and fills blank placeholder items', () => {
  const initial = [
    {
      id: 'init-1',
      lineNo: 'WO-01',
      room: '',
      scopeTitle: '',
      status: 'open',
      notes: '',
      beforePhoto: null,
      afterPhoto: null,
    },
  ];
  const parsed = parsePunchlistText(
    '- Kitchen | Replace disposal reset switch | Test under load\nBath 2: Re-grout shower threshold',
    initial
  );
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].lineNo, 'WO-01');
  assert.equal(parsed[0].room, 'Kitchen');
  assert.equal(parsed[0].scopeTitle, 'Replace disposal reset switch');
  assert.equal(parsed[0].notes, 'Test under load');
  assert.equal(parsed[1].lineNo, 'WO-02');
  assert.equal(parsed[1].room, 'Bath 2');
  assert.equal(parsed[1].scopeTitle, 'Re-grout shower threshold');
});

test('CLI supports --sample, --sample-clean, JSON output, and --strict exit codes', () => {
  const out = [];
  const err = [];
  const blockedCode = runCli(['--sample', '--strict'], {
    stdout: (s) => out.push(s),
    stderr: (s) => err.push(s),
  });
  assert.equal(blockedCode, 1);
  assert.equal(err.length, 0);
  assert.match(out[0], /BLOCKED/);

  const jsonOut = [];
  const cleanCode = runCli(['--sample-clean', '--format', 'json', '--strict'], {
    stdout: (s) => jsonOut.push(s),
    stderr: (s) => err.push(s),
  });
  assert.equal(cleanCode, 0);
  const parsed = JSON.parse(jsonOut[0]);
  assert.equal(parsed.readyForSignoff, true);
});

test('docs/lib.js stays byte-identical to src/index.js for GitHub Pages deployment', () => {
  const srcBytes = readFileSync(join(rootDir, 'src/index.js'), 'utf8');
  const docsBytes = readFileSync(join(rootDir, 'docs/lib.js'), 'utf8');
  assert.equal(docsBytes, srcBytes);
});
