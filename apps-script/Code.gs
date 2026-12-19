/**
 * House App - Google Apps Script backend.
 *
 * Paste this whole file into your Google Sheet: Extensions > Apps Script.
 * Then deploy it as a web app (see SETUP.md).
 *
 * Reading (GET ?action=maintenance) is open to anyone with the link.
 * Changes (POST) need the passcode saved in Project Settings >
 * Script Properties as PASSCODE.
 */

const MAINTENANCE_TAB = 'Maintenance';
const HISTORY_TAB = 'History';
const HISTORY_HEADERS = ['Date Done', 'Item', 'Done By', 'Note', 'Logged At'];

// ---- web app entry points ------------------------------------------------

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || 'maintenance';
  return respond_(function () {
    if (action === 'maintenance') return { items: getMaintenance_() };
    throw new Error('Unknown action: ' + action);
  });
}

function doPost(e) {
  return respond_(function () {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    checkPasscode_(body.passcode);
    if (body.action === 'check') return {};

    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      if (body.action === 'done') return markDone_(body);
      if (body.action === 'add') return addItem_(body);
      if (body.action === 'edit') return editItem_(body);
      throw new Error('Unknown action: ' + body.action);
    } finally {
      lock.releaseLock();
    }
  });
}

function respond_(fn) {
  let result;
  try {
    result = Object.assign({ ok: true }, fn());
  } catch (err) {
    result = { ok: false, error: err.message || String(err) };
  }
  return ContentService
    .createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

function checkPasscode_(given) {
  const expected = PropertiesService.getScriptProperties().getProperty('PASSCODE');
  if (!expected) {
    throw new Error('No passcode is set up yet. Add PASSCODE under Project Settings > Script Properties.');
  }
  if (String(given || '').trim() !== String(expected).trim()) {
    throw new Error('Wrong passcode');
  }
}

// ---- sheet helpers ---------------------------------------------------------

function maintenanceSheet_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MAINTENANCE_TAB);
  if (!sheet) throw new Error('No tab named "' + MAINTENANCE_TAB + '"');
  return sheet;
}

/** 1-based column numbers for each field, found by header text. 0 = missing. */
function columns_(sheet) {
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
    .map(function (h) { return String(h).trim().toLowerCase(); });
  const col = function (prefix) {
    return headers.findIndex(function (h) { return h.indexOf(prefix) === 0; }) + 1;
  };
  const c = {
    item: col('item'),
    interval: col('maintenance interval'),
    last: col('last maintained'),
    next: col('next service'),
    cost: col('estimated cost'),
    diy: col('diy'),
  };
  if (!c.item) throw new Error('The Maintenance tab needs an "Item" column');
  return c;
}

function parseDate_(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) throw new Error('Bad date: ' + s);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function addMonths_(d, n) {
  const r = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const lastDay = new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate();
  r.setDate(Math.min(d.getDate(), lastDay));
  return r;
}

/**
 * Finds the sheet row for an item. Uses the row number the app sent, but
 * double-checks the name in case rows were moved in the sheet since loading.
 */
function findRow_(sheet, c, row, name) {
  const lastRow = sheet.getLastRow();
  if (row >= 2 && row <= lastRow &&
      String(sheet.getRange(row, c.item).getValue()).trim() === name) {
    return row;
  }
  const names = sheet.getRange(1, c.item, lastRow, 1).getValues();
  for (let i = 1; i < names.length; i++) {
    if (String(names[i][0]).trim() === name) return i + 1;
  }
  throw new Error('Couldn\u2019t find "' + name + '" in the sheet. Reload the page and try again.');
}

/** Keeps Next Service right: leaves a formula alone, otherwise writes the date. */
function updateNext_(sheet, c, row) {
  if (!c.next) return;
  const cell = sheet.getRange(row, c.next);
  if (cell.getFormula()) return;
  const last = c.last ? sheet.getRange(row, c.last).getValue() : null;
  const months = c.interval ? Number(sheet.getRange(row, c.interval).getValue()) : 0;
  cell.setValue(last instanceof Date && months ? addMonths_(last, months) : '');
}

function cleanText_(v) {
  return String(v == null ? '' : v).trim();
}

// ---- reads -----------------------------------------------------------------

function getMaintenance_() {
  const sheet = maintenanceSheet_();
  const c = columns_(sheet);
  const tz = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
  const values = sheet.getDataRange().getValues();
  values.shift();

  const get = function (row, col) { return col ? row[col - 1] : null; };
  const fmt = function (v) {
    return v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : null;
  };

  const items = [];
  values.forEach(function (row, i) {
    const name = cleanText_(get(row, c.item));
    if (!name) return;
    const last = fmt(get(row, c.last));
    const cost = get(row, c.cost);
    items.push({
      row: i + 2,
      item: name,
      intervalMonths: Number(get(row, c.interval)) || null,
      lastMaintained: last,
      // A formula on a blank Last Maintained date gives a date in 1900; ignore it.
      nextService: last ? fmt(get(row, c.next)) : null,
      estimatedCost: cost === '' || cost == null ? null : cost,
      diyInstructions: cleanText_(get(row, c.diy)) || null,
    });
  });
  return items;
}

// ---- writes ----------------------------------------------------------------

function markDone_(b) {
  const sheet = maintenanceSheet_();
  const c = columns_(sheet);
  if (!c.last) throw new Error('The Maintenance tab needs a "Last Maintained" column');
  const name = cleanText_(b.item);
  const row = findRow_(sheet, c, Number(b.row), name);
  const date = parseDate_(b.date);

  sheet.getRange(row, c.last).setValue(date);
  updateNext_(sheet, c, row);
  logHistory_(date, name, cleanText_(b.by), cleanText_(b.note));
  return { row: row };
}

function addItem_(b) {
  const sheet = maintenanceSheet_();
  const c = columns_(sheet);
  const name = cleanText_(b.item);
  if (!name) throw new Error('Give the item a name');
  const months = Number(b.intervalMonths);
  if (!(months > 0)) throw new Error('How often (months) must be a number above 0');

  // First empty Item cell below the header, so formatting or formulas
  // filled further down the sheet don't push new items to the bottom.
  const lastRow = Math.max(sheet.getLastRow(), 1);
  const names = sheet.getRange(1, c.item, lastRow, 1).getValues();
  let row = 0;
  for (let i = 1; i < names.length; i++) {
    if (!cleanText_(names[i][0])) { row = i + 1; break; }
  }
  if (!row) {
    row = lastRow + 1;
    if (row > sheet.getMaxRows()) sheet.insertRowAfter(lastRow);
  }

  sheet.getRange(row, c.item).setValue(name);
  if (c.interval) sheet.getRange(row, c.interval).setValue(months);
  if (c.last && b.lastMaintained) sheet.getRange(row, c.last).setValue(parseDate_(b.lastMaintained));
  if (c.cost) sheet.getRange(row, c.cost).setValue(b.estimatedCost === '' || b.estimatedCost == null ? '' : Number(b.estimatedCost));
  if (c.diy) sheet.getRange(row, c.diy).setValue(cleanText_(b.diyInstructions));

  if (c.next) {
    const cell = sheet.getRange(row, c.next);
    if (!cell.getFormula()) {
      // Match the rest of the sheet: Next Service = EDATE(Last Maintained, Interval).
      const above = row > 2 ? sheet.getRange(row - 1, c.next).getFormula() : '';
      if (above && c.last && c.interval) {
        cell.setFormulaR1C1('=EDATE(R[0]C[' + (c.last - c.next) + '],R[0]C[' + (c.interval - c.next) + '])');
      } else {
        updateNext_(sheet, c, row);
      }
    }
  }
  return { row: row };
}

function editItem_(b) {
  const sheet = maintenanceSheet_();
  const c = columns_(sheet);
  const row = findRow_(sheet, c, Number(b.row), cleanText_(b.originalItem));
  const name = cleanText_(b.item);
  if (!name) throw new Error('Give the item a name');
  const months = Number(b.intervalMonths);
  if (!(months > 0)) throw new Error('How often (months) must be a number above 0');

  sheet.getRange(row, c.item).setValue(name);
  if (c.interval) sheet.getRange(row, c.interval).setValue(months);
  if (c.last && b.lastMaintained) sheet.getRange(row, c.last).setValue(parseDate_(b.lastMaintained));
  if (c.cost) sheet.getRange(row, c.cost).setValue(b.estimatedCost === '' || b.estimatedCost == null ? '' : Number(b.estimatedCost));
  if (c.diy) sheet.getRange(row, c.diy).setValue(cleanText_(b.diyInstructions));
  updateNext_(sheet, c, row);
  return { row: row };
}

function logHistory_(date, item, by, note) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(HISTORY_TAB);
  if (!sheet) {
    sheet = ss.insertSheet(HISTORY_TAB);
    sheet.appendRow(HISTORY_HEADERS);
    sheet.getRange(1, 1, 1, HISTORY_HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  sheet.appendRow([date, item, by, note, new Date()]);
}
