#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  CLEAN_CLOSEOUT_PROJECT,
  SAMPLE_CLOSEOUT_PROJECT,
  validateCloseoutPreflight,
} from './index.js';

const HELP_TEXT = `Usage: closeout-preflight [file.json] [options]

Options:
  --sample         Run against the built-in turnover sample with preflight blockers
  --sample-clean   Run against a clean sign-off ready work order
  --format <fmt>   Output format: "text" (default) or "json"
  --strict         Exit with code 1 when readyForSignoff is false
  -h, --help       Show this help message
`;

export function formatPreflightText(report) {
  const lines = [
    `Work Order: ${report.workOrderNo || '(missing)'}  |  Mode: ${report.preset}`,
    `Sign-off Gate: ${report.readyForSignoff ? 'PASS (Ready for closeout packet)' : 'BLOCKED'}`,
    `Lines: ${report.summary.totalLines} total, ${report.summary.pairedLines} paired, ${report.summary.readyLines} ready`,
    `Issues: ${report.summary.totalIssueCount} total (${report.summary.missingBeforeCount} missing before, ${report.summary.missingAfterCount} missing after, ${report.summary.swappedPairCount} reversed timestamps, ${report.summary.duplicateLineCount} duplicate line Nos, ${report.summary.openBlockerCount} open/blocked punch items, ${report.summary.hygieneFindingCount} PII/hygiene)`,
  ];

  if (report.projectIssues.length > 0) {
    lines.push(`Project Issues: ${report.projectIssues.join(', ')}`);
  }

  for (const row of report.rows) {
    const tags = [
      ...row.findings,
      ...row.hygieneFindings.map((h) => `hygiene:${h.rule}`),
    ];
    lines.push(
      `  [${row.isReady ? 'OK' : '!!'}] ${row.lineNo || '(no-line)'} | ${row.room || '—'} | ${row.scopeTitle || '—'} | status=${row.status} | pair=${row.pairState}${tags.length ? ` | issues=${tags.join(',')}` : ''}`
    );
  }
  return lines.join('\n');
}

export function runCli(argv = process.argv.slice(2), io = {}) {
  const writeOut = io.stdout ?? ((s) => process.stdout.write(`${s}\n`));
  const writeErr = io.stderr ?? ((s) => process.stderr.write(`${s}\n`));

  let format = 'text';
  let strict = false;
  let sampleMode = null;
  let filePath = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      writeOut(HELP_TEXT.trimEnd());
      return 0;
    }
    if (arg === '--sample') {
      sampleMode = 'sample';
    } else if (arg === '--sample-clean') {
      sampleMode = 'clean';
    } else if (arg === '--strict') {
      strict = true;
    } else if (arg === '--json') {
      format = 'json';
    } else if (arg === '--format') {
      format = argv[i + 1] ?? '';
      i += 1;
    } else if (!arg.startsWith('-') && !filePath) {
      filePath = arg;
    } else {
      writeErr(`Unknown argument: ${arg}`);
      return 2;
    }
  }

  if (format !== 'text' && format !== 'json') {
    writeErr('Format must be "text" or "json".');
    return 2;
  }

  let project;
  try {
    if (sampleMode === 'sample') {
      project = SAMPLE_CLOSEOUT_PROJECT;
    } else if (sampleMode === 'clean') {
      project = CLEAN_CLOSEOUT_PROJECT;
    } else if (filePath) {
      project = JSON.parse(readFileSync(filePath, 'utf8'));
    } else if (typeof io.stdinText === 'string') {
      project = JSON.parse(io.stdinText);
    } else {
      project = JSON.parse(readFileSync(0, 'utf8'));
    }
  } catch (err) {
    writeErr(`Failed to read closeout JSON: ${err.message}`);
    return 2;
  }

  try {
    const report = validateCloseoutPreflight(project);
    if (format === 'json') {
      writeOut(JSON.stringify(report, null, 2));
    } else {
      writeOut(formatPreflightText(report));
    }
    return strict && !report.readyForSignoff ? 1 : 0;
  } catch (err) {
    writeErr(`Validation error: ${err.message}`);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runCli();
}
