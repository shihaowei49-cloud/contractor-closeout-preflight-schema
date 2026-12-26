# Contractor Closeout Preflight Schema

Zero-dependency Node.js ES module and CLI for validating contractor job-photo closeout packets before client or property-manager sign-off. It reconciles paired **Before / After** work-order lines, catches reversed EXIF capture timestamps, flags duplicate or missing line numbers, summarizes open/blocked punch-list items, and lints public report captions for leaked PII or raw data payloads.

For full PDF/CSV closeout binder generation, EXIF orientation normalization, and client sign-off packets, use [CloseoutPack](https://closeout.anvildeck.com/) or open the live [Before & After Job Photo Report Workbench](https://closeout.anvildeck.com/job-photo-report).

## Capabilities

- **Paired Before/After Line Reconciliation**: Audits every work-order line (`WO-01`, `WO-02`, ...) for missing before photos, missing after photos, or accidentally duplicated photo references.
- **Reversed Timestamp Detection**: Flags `swappedPhotos` whenever `Date.parse(beforeTakenAt) > Date.parse(afterTakenAt)`, and includes an immutable `swapPhotos(item)` helper to repair reversed pairs.
- **Case-Insensitive Line-Number Hygiene**: Detects blank line numbers and duplicate line identifiers (`wo-01` vs `WO-01`) across up to 100 lines per work order, plus supports `closeout-binder` tab validation.
- **Open Punch-Item Blocker Gate**: Aggregates `open` and `blocked` punch items so incomplete scopes cannot slip into a final invoice closeout packet.
- **PII & Payload Hygiene Linter**: Scans notes, room labels, scope titles, and attribution slugs for 7+ digit sequences (tenant phone numbers, gate/lockbox codes, account IDs), email addresses in client-facing captions, raw base64 blobs, and inline `data:` / `blob:` URIs.

## Quick Start (ESM)

Requires Node.js 20+ (zero npm dependencies; runs identically in modern browsers).

```js
import {
  validateCloseoutPreflight,
  swapPhotos,
  parsePunchlistText,
} from './src/index.js';

const report = validateCloseoutPreflight({
  workOrderNo: 'WO-2026-418',
  propertyName: 'Maplewood Apt 3B',
  preset: 'before-after',
  items: [
    {
      id: 'line-1',
      lineNo: 'WO-01',
      room: 'Hall bath',
      scopeTitle: 'Replace vanity faucet and supply stops',
      status: 'completed',
      notes: 'Installed brushed-nickel faucet and checked for leaks.',
      beforePhoto: 'photos/vanity-before.jpg',
      afterPhoto: 'photos/vanity-after.jpg',
      beforeTakenAt: '2026-04-20T14:00:00.000Z',
      afterTakenAt: '2026-04-21T18:00:00.000Z',
    },
  ],
});

console.log(report.readyForSignoff); // true
console.log(report.summary);
```

## CLI Usage

Run preflight checks against a JSON work-order payload from disk, `stdin`, or built-in fixtures:

```bash
node ./src/cli.js --sample
node ./src/cli.js --sample-clean --format json --strict
node ./src/cli.js ./work-order.json --strict
```

With `--strict`, the CLI exits with status code `1` if any missing photo, reversed timestamp, duplicate line number, open punch item, or PII hygiene issue blocks sign-off.

## Interactive Browser Validator (`docs/`)

The `docs/` folder contains a zero-dependency interactive preflight workbench ready for static hosting or GitHub Pages (`/docs` branch deployment, `.nojekyll` included). Serve the directory locally with any static HTTP server to test paired work-order lines, quick-paste punchlists, and PII hygiene checks completely client-side.

## Tests

```bash
npm test
```

## Production Workbench

<ul>
  <li><a href="https://closeout.anvildeck.com/">CloseoutPack — Field Closeout &amp; Turnover Photo Documentation</a></li>
  <li><a href="https://closeout.anvildeck.com/job-photo-report">Before &amp; After Job Photo Report Workbench</a></li>
</ul>

## License

[MIT](./LICENSE)
