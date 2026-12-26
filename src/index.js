/*
MIT License — Copyright (c) 2026 CloseoutPack Contributors
Zero-dependency contractor job-photo closeout preflight validator & hygiene linter.
*/

export const ITEM_STATUSES = Object.freeze(['completed', 'open', 'blocked']);
export const CLOSEOUT_PRESETS = Object.freeze(['before-after', 'closeout-binder']);

export const AUDIT_CODES = Object.freeze([
  'missingWorkOrderNo',
  'emptyItems',
  'tooManyItems',
  'missingLineNo',
  'duplicateLineNo',
  'missingBefore',
  'missingAfter',
  'swappedPhotos',
  'invalidTimestamp',
  'identicalPhotos',
  'open',
  'blocked',
]);

export const HYGIENE_RULES = Object.freeze([
  'digitSequence',
  'emailInPublicText',
  'embeddedDataUri',
  'base64Payload',
  'invalidCampaignSlug',
  'maxLengthExceeded',
]);

export const FIELD_LIMITS = Object.freeze({
  workOrderNo: 80,
  lineNo: 40,
  room: 100,
  scopeTitle: 160,
  notes: 2000,
  propertyName: 160,
  unitAddress: 180,
  contractorName: 160,
  contractorContact: 160,
  pasteChars: 20_000,
  maxItems: 100,
});

const CAMPAIGN_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const CAMPAIGN_PII_RE = /[\s@]|\d(?:[_-]*\d){6}/;
const DIGIT_SEQUENCE_RE = /\d(?:[\s._()-]*\d){6,}/g;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const DATA_OR_BLOB_URI_RE = /data\s*[:：]|blob\s*[:：]/i;
const BASE64_BLOB_RE = /[A-Za-z0-9+/]{160,}={0,2}/;

function ensureObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label} must be a plain object.`);
  }
  return value;
}

function asString(value, fallback = '') {
  if (value == null) return fallback;
  if (typeof value !== 'string') throw new TypeError('Expected string field.');
  return value;
}

function hasPhotoRef(photo) {
  if (photo == null || photo === false) return false;
  if (typeof photo === 'string') return photo.trim().length > 0;
  if (typeof photo === 'object') return true;
  return Boolean(photo);
}

function photoKey(photo) {
  return typeof photo === 'string' ? photo.trim() : null;
}

function parseIsoTimestamp(raw) {
  if (raw == null || raw === '') return null;
  if (typeof raw !== 'string') return Number.NaN;
  return Date.parse(raw.trim());
}

function maskToken(token) {
  const trimmed = token.trim();
  if (trimmed.length <= 4) return '[REDACTED]';
  return `${trimmed.slice(0, 2)}***${trimmed.slice(-2)}`;
}

export function normalizeLineNo(lineNo) {
  return asString(lineNo).trim().toUpperCase();
}

export function validateCampaignLabel(value) {
  if (typeof value !== 'string') return false;
  return CAMPAIGN_SLUG_RE.test(value) && !CAMPAIGN_PII_RE.test(value);
}

export function swapPhotos(item) {
  ensureObject(item, 'WorkOrderItem');
  return {
    ...item,
    beforePhoto: item.afterPhoto ?? null,
    afterPhoto: item.beforePhoto ?? null,
    beforeTakenAt: item.afterTakenAt ?? null,
    afterTakenAt: item.beforeTakenAt ?? null,
  };
}

export function parsePunchlistText(text, existingItems = []) {
  if (typeof text !== 'string') throw new TypeError('Punchlist text must be a string.');
  if (text.length > FIELD_LIMITS.pasteChars) {
    throw new RangeError(`Paste exceeds ${FIELD_LIMITS.pasteChars} characters.`);
  }
  if (!Array.isArray(existingItems)) {
    throw new TypeError('existingItems must be an array.');
  }

  const lines = text
    .split(/\r\n?|\n/)
    .map((line) => line.trim().replace(/^[-•*]\s+/, ''))
    .filter(Boolean);

  const next = existingItems.map((item) => ({ ...ensureObject(item, 'Existing WorkOrderItem') }));
  const used = new Set(next.map((item) => normalizeLineNo(item.lineNo)).filter(Boolean));
  let seq = 1;
  const formatLineNo = (n) => `WO-${String(n).padStart(2, '0')}`;

  for (const line of lines) {
    const separator = line.includes('\t') ? '\t' : line.includes('|') ? '|' : null;
    let parts;
    if (separator) {
      parts = line.split(separator).map((part) => part.trim());
    } else {
      const colon = line.indexOf(':');
      parts = colon < 0 ? [line] : [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
    }

    const [room, scopeTitle, notes = ''] = parts.length === 1 ? ['', parts[0]] : parts;
    if (
      !scopeTitle ||
      parts.length > 3 ||
      room.length > FIELD_LIMITS.room ||
      scopeTitle.length > FIELD_LIMITS.scopeTitle ||
      notes.length > FIELD_LIMITS.notes
    ) {
      throw new RangeError(`Invalid punchlist line: "${line.slice(0, 60)}"`);
    }

    const blankIndex = next.findIndex(
      (item) =>
        !asString(item.room).trim() &&
        !asString(item.scopeTitle).trim() &&
        !asString(item.notes).trim() &&
        (item.status ?? 'open') === 'open' &&
        !hasPhotoRef(item.beforePhoto) &&
        !hasPhotoRef(item.afterPhoto)
    );

    if (blankIndex >= 0) {
      next[blankIndex] = { ...next[blankIndex], room, scopeTitle, notes };
    } else {
      if (next.length >= FIELD_LIMITS.maxItems) {
        throw new RangeError(`Cannot exceed ${FIELD_LIMITS.maxItems} work-order lines.`);
      }
      while (used.has(formatLineNo(seq))) seq += 1;
      const lineNo = formatLineNo(seq);
      seq += 1;
      used.add(lineNo);
      next.push({
        id: `item-${String(next.length + 1).padStart(2, '0')}`,
        lineNo,
        room,
        scopeTitle,
        status: 'open',
        notes,
        beforePhoto: null,
        afterPhoto: null,
        beforeTakenAt: null,
        afterTakenAt: null,
      });
    }
  }

  return next;
}

export function lintCloseoutHygiene(project, options = {}) {
  ensureObject(project, 'CloseoutProject');
  ensureObject(options, 'Options');
  const strictContactPii = options.strictContactPii === true;
  const findings = [];

  const scanText = (raw, field, meta = {}) => {
    const value = asString(raw);
    if (!value) return;
    const limit = FIELD_LIMITS[field];
    if (limit && value.length > limit) {
      findings.push({
        rule: 'maxLengthExceeded',
        field,
        ...meta,
        message: `${field} length (${value.length}) exceeds limit of ${limit} characters.`,
      });
    }
    if (DATA_OR_BLOB_URI_RE.test(value)) {
      findings.push({
        rule: 'embeddedDataUri',
        field,
        ...meta,
        message: `${field} contains an embedded data: or blob: URI instead of clean text.`,
      });
    }
    if (BASE64_BLOB_RE.test(value)) {
      findings.push({
        rule: 'base64Payload',
        field,
        ...meta,
        message: `${field} contains a raw base64 payload (>=160 chars).`,
      });
    }
    if (meta.checkEmail !== false) {
      const emails = value.match(EMAIL_RE);
      if (emails) {
        findings.push({
          rule: 'emailInPublicText',
          field,
          ...meta,
          maskedMatches: emails.map(maskToken),
          message: `${field} contains ${emails.length} email address(es) in client-facing report text.`,
        });
      }
    }
    if (meta.checkDigits !== false) {
      const digits = value.match(DIGIT_SEQUENCE_RE);
      if (digits) {
        findings.push({
          rule: 'digitSequence',
          field,
          ...meta,
          maskedMatches: digits.map(maskToken),
          message: `${field} contains ${digits.length} digit sequence(s) (7+ digits: phone, lockbox, or account ID).`,
        });
      }
    }
  };

  scanText(project.workOrderNo, 'workOrderNo', { checkDigits: false, checkEmail: true });
  scanText(project.propertyName, 'propertyName', { checkDigits: true, checkEmail: true });
  scanText(project.unitAddress, 'unitAddress', { checkDigits: false, checkEmail: true });
  scanText(project.contractorName, 'contractorName', { checkDigits: true, checkEmail: true });
  scanText(project.contractorContact, 'contractorContact', {
    checkDigits: strictContactPii,
    checkEmail: strictContactPii,
  });

  if (project.attribution != null) {
    const attribution = ensureObject(project.attribution, 'project.attribution');
    for (const tagKey of ['utm_source', 'utm_medium', 'utm_campaign']) {
      if (attribution[tagKey] != null && attribution[tagKey] !== '') {
        if (!validateCampaignLabel(attribution[tagKey])) {
          findings.push({
            rule: 'invalidCampaignSlug',
            field: `attribution.${tagKey}`,
            message: `attribution.${tagKey} must match lowercase slug syntax without emails or 7+ digit sequences.`,
          });
        }
      }
    }
  }

  const items = Array.isArray(project.items) ? project.items : [];
  items.forEach((rawItem, index) => {
    const item = ensureObject(rawItem, `items[${index}]`);
    const itemId = asString(item.id, `row-${index + 1}`);
    const lineNo = asString(item.lineNo);
    const meta = { itemId, lineNo };
    scanText(item.lineNo, 'lineNo', { ...meta, checkDigits: false, checkEmail: true });
    scanText(item.room, 'room', meta);
    scanText(item.scopeTitle, 'scopeTitle', meta);
    scanText(item.notes, 'notes', meta);
  });

  return findings.map(({ checkDigits, checkEmail, ...clean }) => clean);
}

export function auditProject(project, options = {}) {
  ensureObject(project, 'CloseoutProject');
  ensureObject(options, 'Options');
  const preset = project.preset ?? 'before-after';
  if (!CLOSEOUT_PRESETS.includes(preset)) {
    throw new RangeError(`preset must be one of: ${CLOSEOUT_PRESETS.join(', ')}.`);
  }
  if (!Array.isArray(project.items)) {
    throw new TypeError('project.items must be an array.');
  }

  const flagIdenticalPhotos = options.flagIdenticalPhotos ?? true;
  const issues = [];
  if (!asString(project.workOrderNo).trim()) {
    issues.push({ code: 'missingWorkOrderNo' });
  }
  if (project.items.length === 0) {
    issues.push({ code: 'emptyItems' });
  }
  if (project.items.length > FIELD_LIMITS.maxItems) {
    issues.push({ code: 'tooManyItems' });
  }

  const counts = new Map();
  project.items.forEach((rawItem, index) => {
    const item = ensureObject(rawItem, `items[${index}]`);
    const key = normalizeLineNo(item.lineNo);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  });

  project.items.forEach((rawItem, index) => {
    const item = ensureObject(rawItem, `items[${index}]`);
    const itemId = asString(item.id, `row-${index + 1}`);
    const lineNo = asString(item.lineNo);
    const status = item.status ?? 'open';
    if (!ITEM_STATUSES.includes(status)) {
      throw new RangeError(`Invalid item status "${status}" at line "${lineNo || index}".`);
    }

    const flag = (code) => issues.push({ code, itemId, lineNo });
    const key = normalizeLineNo(lineNo);
    if (!key) flag('missingLineNo');
    else if ((counts.get(key) ?? 0) > 1) flag('duplicateLineNo');

    if (preset === 'closeout-binder') {
      if (status !== 'completed') flag(status);
      return;
    }

    const hasBefore = hasPhotoRef(item.beforePhoto);
    const hasAfter = hasPhotoRef(item.afterPhoto);
    if (!hasBefore) flag('missingBefore');
    if (!hasAfter) flag('missingAfter');

    const beforeTs = parseIsoTimestamp(item.beforeTakenAt);
    const afterTs = parseIsoTimestamp(item.afterTakenAt);
    if (Number.isNaN(beforeTs) || Number.isNaN(afterTs)) {
      flag('invalidTimestamp');
    } else if (hasBefore && hasAfter && beforeTs !== null && afterTs !== null && beforeTs > afterTs) {
      flag('swappedPhotos');
    }

    if (flagIdenticalPhotos && hasBefore && hasAfter) {
      const bKey = photoKey(item.beforePhoto);
      const aKey = photoKey(item.afterPhoto);
      if (bKey && aKey && bKey === aKey) {
        flag('identicalPhotos');
      }
    }

    if (status !== 'completed') flag(status);
  });

  return issues;
}

export function validateCloseoutPreflight(project, options = {}) {
  const auditIssues = auditProject(project, options);
  const hygiene = lintCloseoutHygiene(project, options);
  const preset = project.preset ?? 'before-after';

  const projectIssues = [];
  const findingsByItem = new Map();
  for (const issue of auditIssues) {
    if (!issue.itemId) {
      projectIssues.push(issue.code);
      continue;
    }
    const list = findingsByItem.get(issue.itemId) ?? [];
    list.push(issue.code);
    findingsByItem.set(issue.itemId, list);
  }

  const hygieneByItem = new Map();
  for (const finding of hygiene) {
    if (!finding.itemId) continue;
    const list = hygieneByItem.get(finding.itemId) ?? [];
    list.push(finding);
    hygieneByItem.set(finding.itemId, list);
  }

  const lineCounts = new Map();
  for (const item of project.items) {
    const key = normalizeLineNo(item.lineNo);
    if (key) lineCounts.set(key, (lineCounts.get(key) ?? 0) + 1);
  }
  const duplicateLineNumbers = [...lineCounts.entries()]
    .filter(([, count]) => count > 1)
    .map(([key]) => key);

  let pairedLines = 0;
  let readyLines = 0;
  let missingBeforeCount = 0;
  let missingAfterCount = 0;
  let swappedPairCount = 0;
  let duplicateLineCount = 0;
  let openCount = 0;
  let blockedCount = 0;

  const openPunchBlockers = [];
  const rows = project.items.map((item, index) => {
    const itemId = asString(item.id, `row-${index + 1}`);
    const lineNo = asString(item.lineNo);
    const normalizedLineNo = normalizeLineNo(lineNo);
    const status = item.status ?? 'open';
    const findings = findingsByItem.get(itemId) ?? [];
    const hygieneFindings = hygieneByItem.get(itemId) ?? [];

    if (findings.includes('missingBefore')) missingBeforeCount += 1;
    if (findings.includes('missingAfter')) missingAfterCount += 1;
    if (findings.includes('swappedPhotos')) swappedPairCount += 1;
    if (findings.includes('duplicateLineNo')) duplicateLineCount += 1;
    if (status === 'open') openCount += 1;
    if (status === 'blocked') blockedCount += 1;

    if (status !== 'completed') {
      openPunchBlockers.push({
        itemId,
        lineNo: lineNo || '(unnumbered)',
        room: asString(item.room),
        scopeTitle: asString(item.scopeTitle),
        status,
      });
    }

    let pairState = 'binder-item';
    if (preset !== 'closeout-binder') {
      const hasBefore = hasPhotoRef(item.beforePhoto);
      const hasAfter = hasPhotoRef(item.afterPhoto);
      if (!hasBefore && !hasAfter) pairState = 'missing-both';
      else if (!hasBefore) pairState = 'missing-before';
      else if (!hasAfter) pairState = 'missing-after';
      else if (findings.includes('swappedPhotos')) pairState = 'reversed-timestamps';
      else if (findings.includes('identicalPhotos')) pairState = 'duplicate-photo-ref';
      else {
        pairState = 'paired';
        pairedLines += 1;
      }
    }

    const isReady = findings.length === 0 && hygieneFindings.length === 0;
    if (isReady) readyLines += 1;

    return {
      itemId,
      lineNo,
      normalizedLineNo,
      room: asString(item.room),
      scopeTitle: asString(item.scopeTitle),
      status,
      pairState,
      findings,
      hygieneFindings,
      isReady,
    };
  });

  const totalIssueCount = auditIssues.length + hygiene.length;
  const readyForSignoff = totalIssueCount === 0;

  return {
    workOrderNo: asString(project.workOrderNo).trim(),
    preset,
    readyForSignoff,
    projectIssues,
    duplicateLineNumbers,
    openPunchBlockers,
    rows,
    hygiene,
    summary: {
      totalLines: project.items.length,
      pairedLines,
      readyLines,
      missingBeforeCount,
      missingAfterCount,
      swappedPairCount,
      duplicateLineCount,
      openCount,
      blockedCount,
      openBlockerCount: openCount + blockedCount,
      hygieneFindingCount: hygiene.length,
      totalIssueCount,
    },
  };
}

export const SAMPLE_CLOSEOUT_PROJECT = Object.freeze({
  workOrderNo: 'WO-2026-418',
  propertyName: 'Maplewood Apt 3B',
  unitAddress: '418 Maplewood Lane, Unit 3B',
  contractorName: 'Juniper Repair Co.',
  contractorContact: 'dispatch@juniper-repair.example',
  invoiceRef: 'INV-418',
  preparedDate: '2026-04-22',
  preset: 'before-after',
  items: Object.freeze([
    Object.freeze({
      id: 'sample-01',
      lineNo: 'WO-01',
      room: 'Hall bath',
      scopeTitle: 'Replace vanity faucet and supply stops',
      status: 'completed',
      notes: 'Installed brushed-nickel faucet and pressure tested.',
      beforePhoto: 'photos/wo01-vanity-after.jpg',
      afterPhoto: 'photos/wo01-vanity-before.jpg',
      beforeTakenAt: '2026-04-21T18:00:00.000Z',
      afterTakenAt: '2026-04-20T14:00:00.000Z',
    }),
    Object.freeze({
      id: 'sample-02',
      lineNo: 'WO-02',
      room: 'Primary bedroom',
      scopeTitle: 'Patch drywall anchor holes and repaint',
      status: 'completed',
      notes: 'Skim-coated, sanded smooth, and applied two finish coats.',
      beforePhoto: 'photos/wo02-wall-before.jpg',
      afterPhoto: null,
      beforeTakenAt: '2026-04-20T14:15:00.000Z',
      afterTakenAt: null,
    }),
    Object.freeze({
      id: 'sample-03',
      lineNo: 'WO-03',
      room: 'Entryway',
      scopeTitle: 'Adjust fire-rated entry door latch alignment',
      status: 'open',
      notes: 'Tenant lockbox / callback 555-239-8841 left in field notes; return visit scheduled.',
      beforePhoto: 'photos/wo03-door-before.jpg',
      afterPhoto: 'photos/wo03-door-after.jpg',
      beforeTakenAt: '2026-04-20T15:00:00.000Z',
      afterTakenAt: '2026-04-21T16:30:00.000Z',
    }),
    Object.freeze({
      id: 'sample-04',
      lineNo: 'WO-04',
      room: 'Living room',
      scopeTitle: 'Recaulk and enamel-coat south window sill',
      status: 'completed',
      notes: 'Silicone cured and sill received two enamel coats.',
      beforePhoto: 'photos/wo04-sill-before.jpg',
      afterPhoto: 'photos/wo04-sill-after.jpg',
      beforeTakenAt: '2026-04-20T15:20:00.000Z',
      afterTakenAt: '2026-04-21T17:10:00.000Z',
    }),
  ]),
});

export const CLEAN_CLOSEOUT_PROJECT = Object.freeze({
  workOrderNo: 'WO-2026-502',
  propertyName: 'Oakridge Commons Suite 210',
  unitAddress: '210 Oakridge Blvd',
  contractorName: 'Anvil Field Services',
  contractorContact: 'ops@anvil-field.example',
  invoiceRef: 'INV-502',
  preparedDate: '2026-05-04',
  preset: 'before-after',
  items: Object.freeze([
    Object.freeze({
      id: 'clean-01',
      lineNo: 'WO-01',
      room: 'Breakroom',
      scopeTitle: 'Replace GFCI duplex receptacle and test trip threshold',
      status: 'completed',
      notes: 'GFCI tested with plug-in tester and labeled on panel schedule.',
      beforePhoto: 'photos/clean-gfci-before.jpg',
      afterPhoto: 'photos/clean-gfci-after.jpg',
      beforeTakenAt: '2026-05-03T09:10:00.000Z',
      afterTakenAt: '2026-05-03T11:40:00.000Z',
    }),
    Object.freeze({
      id: 'clean-02',
      lineNo: 'WO-02',
      room: 'Corridor',
      scopeTitle: 'Install LED exit sign battery backup pack',
      status: 'completed',
      notes: '90-minute load test passed.',
      beforePhoto: 'photos/clean-exit-before.jpg',
      afterPhoto: 'photos/clean-exit-after.jpg',
      beforeTakenAt: '2026-05-03T10:00:00.000Z',
      afterTakenAt: '2026-05-03T12:15:00.000Z',
    }),
  ]),
});
