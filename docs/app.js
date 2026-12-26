import {
  CLEAN_CLOSEOUT_PROJECT,
  SAMPLE_CLOSEOUT_PROJECT,
  parsePunchlistText,
  swapPhotos,
  validateCloseoutPreflight,
} from './lib.js';

const woNo = document.querySelector('#wo-no');
const woProperty = document.querySelector('#wo-property');
const woPreset = document.querySelector('#wo-preset');
const lineContainer = document.querySelector('#line-items');
const lineTemplate = document.querySelector('#line-template');
const gateLabel = document.querySelector('#gate-label');
const mPaired = document.querySelector('#m-paired');
const mSwapped = document.querySelector('#m-swapped');
const mOpen = document.querySelector('#m-open');
const mHygiene = document.querySelector('#m-hygiene');
const auditRows = document.querySelector('#audit-rows');
const blockerList = document.querySelector('#blocker-list');
const hygieneList = document.querySelector('#hygiene-list');
const quickPaste = document.querySelector('#quick-paste');
const pasteError = document.querySelector('#paste-error');

let state = structuredClone(SAMPLE_CLOSEOUT_PROJECT);

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function readStateFromDom() {
  const items = Array.from(lineContainer.children).map((fieldset, idx) => {
    const val = (name) => fieldset.querySelector(`[name="${name}"]`).value;
    return {
      id: fieldset.dataset.id || `line-${idx + 1}`,
      lineNo: val('lineNo'),
      room: val('room'),
      scopeTitle: val('scopeTitle'),
      status: val('status'),
      notes: val('notes'),
      beforePhoto: val('beforePhoto').trim() || null,
      afterPhoto: val('afterPhoto').trim() || null,
      beforeTakenAt: val('beforeTakenAt').trim() || null,
      afterTakenAt: val('afterTakenAt').trim() || null,
    };
  });
  return {
    ...state,
    workOrderNo: woNo.value,
    propertyName: woProperty.value,
    preset: woPreset.value,
    items,
  };
}

function renderEditor(project) {
  woNo.value = project.workOrderNo ?? '';
  woProperty.value = project.propertyName ?? '';
  woPreset.value = project.preset ?? 'before-after';
  lineContainer.replaceChildren();

  project.items.forEach((item, index) => {
    const row = lineTemplate.content.firstElementChild.cloneNode(true);
    row.dataset.id = item.id || `line-${index + 1}`;
    row.querySelector('legend').textContent = `Line #${index + 1}`;
    for (const key of ['lineNo', 'room', 'status', 'scopeTitle', 'notes', 'beforePhoto', 'afterPhoto', 'beforeTakenAt', 'afterTakenAt']) {
      row.querySelector(`[name="${key}"]`).value = item[key] ?? '';
    }
    row.querySelector('.btn-remove').addEventListener('click', () => {
      row.remove();
      evaluate();
    });
    lineContainer.append(row);
  });
}

function renderReport(report) {
  if (report.readyForSignoff) {
    gateLabel.textContent = 'PASS — Ready for Client Sign-Off';
    gateLabel.className = 'gate-status gate-pass';
  } else {
    gateLabel.textContent = `BLOCKED — ${report.summary.totalIssueCount} Preflight Issue(s)`;
    gateLabel.className = 'gate-status gate-blocked';
  }

  mPaired.textContent = `${report.summary.pairedLines} / ${report.summary.totalLines}`;
  mSwapped.textContent = String(report.summary.swappedPairCount);
  mOpen.textContent = String(report.summary.openBlockerCount);
  mHygiene.textContent = String(report.summary.hygieneFindingCount);

  auditRows.replaceChildren();
  for (const row of report.rows) {
    const tr = document.createElement('tr');
    tr.append(
      el('td', row.lineNo || '(blank)', 'mono'),
      el('td', `${row.scopeTitle || 'Untitled scope'}${row.room ? ` · ${row.room}` : ''}`),
      el('td', row.pairState, 'mono')
    );
    const findingsTd = document.createElement('td');
    if (row.isReady) {
      findingsTd.append(el('span', 'ready', 'chip chip-ok'));
    } else {
      for (const code of row.findings) {
        findingsTd.append(el('span', code, 'chip chip-err'));
      }
      for (const h of row.hygieneFindings) {
        findingsTd.append(el('span', `pii:${h.rule}`, 'chip chip-warn'));
      }
    }
    tr.append(findingsTd);
    auditRows.append(tr);
  }

  blockerList.replaceChildren();
  if (report.openPunchBlockers.length === 0 && report.projectIssues.length === 0) {
    blockerList.append(el('li', 'No open or blocked punch items.'));
  } else {
    for (const issue of report.projectIssues) {
      blockerList.append(el('li', `Project blocker: ${issue}`));
    }
    for (const b of report.openPunchBlockers) {
      blockerList.append(el('li', `${b.lineNo} (${b.status}): ${b.scopeTitle || 'Untitled'}${b.room ? ` [${b.room}]` : ''}`));
    }
  }

  hygieneList.replaceChildren();
  if (report.hygiene.length === 0) {
    hygieneList.append(el('li', 'Zero PII or raw data-URI leaks detected.'));
  } else {
    for (const h of report.hygiene) {
      const prefix = h.lineNo ? `${h.lineNo} · ` : '';
      const masked = h.maskedMatches ? ` (${h.maskedMatches.join(', ')})` : '';
      hygieneList.append(el('li', `${prefix}${h.message}${masked}`));
    }
  }
}

function evaluate() {
  state = readStateFromDom();
  const report = validateCloseoutPreflight(state);
  renderReport(report);
}

document.querySelector('#preflight-form').addEventListener('input', evaluate);
document.querySelector('#btn-sample-issues').addEventListener('click', () => {
  state = structuredClone(SAMPLE_CLOSEOUT_PROJECT);
  renderEditor(state);
  evaluate();
});
document.querySelector('#btn-sample-clean').addEventListener('click', () => {
  state = structuredClone(CLEAN_CLOSEOUT_PROJECT);
  renderEditor(state);
  evaluate();
});
document.querySelector('#btn-fix-swaps').addEventListener('click', () => {
  const current = readStateFromDom();
  const report = validateCloseoutPreflight(current);
  const swappedIds = new Set(
    report.rows.filter((r) => r.findings.includes('swappedPhotos')).map((r) => r.itemId)
  );
  state = {
    ...current,
    items: current.items.map((item) => (swappedIds.has(item.id) ? swapPhotos(item) : item)),
  };
  renderEditor(state);
  evaluate();
});
document.querySelector('#btn-add-line').addEventListener('click', () => {
  const current = readStateFromDom();
  const nextNo = `WO-${String(current.items.length + 1).padStart(2, '0')}`;
  current.items.push({
    id: `line-${Date.now()}`,
    lineNo: nextNo,
    room: '',
    scopeTitle: '',
    status: 'open',
    notes: '',
    beforePhoto: null,
    afterPhoto: null,
    beforeTakenAt: null,
    afterTakenAt: null,
  });
  state = current;
  renderEditor(state);
  evaluate();
});
document.querySelector('#btn-import-paste').addEventListener('click', () => {
  try {
    const current = readStateFromDom();
    const updatedItems = parsePunchlistText(quickPaste.value, current.items);
    state = { ...current, items: updatedItems };
    quickPaste.value = '';
    pasteError.hidden = true;
    renderEditor(state);
    evaluate();
  } catch (err) {
    pasteError.textContent = err.message;
    pasteError.hidden = false;
  }
});

renderEditor(state);
evaluate();
