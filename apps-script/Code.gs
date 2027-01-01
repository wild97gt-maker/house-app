/**
 * House App - Google Apps Script backend.
 *
 * Paste this whole file into your Google Sheet: Extensions > Apps Script.
 * Then deploy it as a web app (see SETUP.md).
 *
 * Reading (GET ?action=maintenance) is open to anyone with the link, except
 * appliance serial numbers. Those, and all changes (POST), need the passcode
 * saved in Project Settings > Script Properties as PASSCODE.
 */

const MAINTENANCE_TAB = 'Maintenance';
const HISTORY_TAB = 'History';
const HISTORY_HEADERS = ['Date Done', 'Item', 'Done By', 'Note', 'Logged At'];

// Stage 3: two project lists, each in its own tab. They're created the first
// time the app asks for them, seeded from the old "Upgrades" tab (items with
// Category "Inspection" go to Repairs, the rest to Upgrades). The old tab is
// left as it is.
const OLD_UPGRADES_TAB = 'Upgrades';
const PROJECT_LISTS = {
  upgrades: { tab: 'Upgrade List', label: 'Upgrade', statuses: ['Idea', 'Planned', 'In progress', 'Done', 'Not doing'] },
  repairs: { tab: 'Repair List', label: 'Repair', statuses: ['To do', 'In progress', 'Done', 'Not doing'] },
};
const PROJECT_HEADERS = ['Priority', 'Category', 'Item', 'Status', 'Price', 'Link', 'Notes', 'Done Date'];
const P = { priority: 1, category: 2, item: 3, status: 4, price: 5, link: 6, notes: 7, doneDate: 8 };
const PRIORITIES = ['Top', 'Medium', 'Low'];

/**
 * Turns a priority into Top, Medium or Low. Old numeric priorities map as
 * 1-3 = Top, 4-7 = Medium, 8 and up = Low. Blank stays blank.
 */
function priorityBucket_(v) {
  const text = cleanText_(v);
  if (!text) return '';
  const match = PRIORITIES.filter(function (p) { return p.toLowerCase() === text.toLowerCase(); })[0];
  if (match) return match;
  const n = Number(text);
  if (isNaN(n)) return text; // leave anything unexpected as typed
  return n <= 3 ? 'Top' : n <= 7 ? 'Medium' : 'Low';
}

// ---- web app entry points ------------------------------------------------

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || 'maintenance';
  return respond_(function () {
    if (action === 'maintenance') return { items: getMaintenance_() };
    if (action === 'projects') return { items: getProjects_(e.parameter.list) };
    if (action === 'appliances') return { items: getAppliances_(false) };
    throw new Error('Unknown action: ' + action);
  });
}

function doPost(e) {
  return respond_(function () {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    checkPasscode_(body.passcode);
    if (body.action === 'check') return {};
    if (body.action === 'appliances') return { items: getAppliances_(true) };

    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      if (body.action === 'done') return markDone_(body);
      if (body.action === 'add') return addItem_(body);
      if (body.action === 'edit') return editItem_(body);
      if (body.action === 'projectAdd') return saveProject_(body, true);
      if (body.action === 'projectEdit') return saveProject_(body, false);
      if (body.action === 'projectStatus') return setProjectStatus_(body);
      if (body.action === 'applianceAdd') return saveAppliance_(body, true);
      if (body.action === 'applianceEdit') return saveAppliance_(body, false);
      if (body.action === 'sendEmail') { weeklyEmail(); return {}; }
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

// ---- projects (Stage 3) ----------------------------------------------------

function projectList_(list) {
  const cfg = PROJECT_LISTS[list];
  if (!cfg) throw new Error('Unknown list: ' + list);
  return cfg;
}

function projectSheet_(list) {
  const cfg = projectList_(list);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(cfg.tab);
  if (sheet) return sheet;

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    sheet = ss.getSheetByName(cfg.tab); // another request may have made it
    if (sheet) return sheet;
    sheet = ss.insertSheet(cfg.tab);
    sheet.appendRow(PROJECT_HEADERS);
    sheet.getRange(1, 1, 1, PROJECT_HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
    const rows = oldProjectRows_(list, cfg.statuses[0]);
    if (rows.length) sheet.getRange(2, 1, rows.length, PROJECT_HEADERS.length).setValues(rows);
    return sheet;
  } finally {
    lock.releaseLock();
  }
}

/** Rows from the old Upgrades tab, which holds two tables stacked with repeated headers. */
function oldProjectRows_(list, status) {
  const old = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(OLD_UPGRADES_TAB);
  if (!old || old.getLastRow() < 2) return [];
  const values = old.getDataRange().getValues();
  const headers = values[0].map(function (h) { return String(h).trim().toLowerCase(); });
  const at = function (name) { return headers.indexOf(name); };
  const c = { priority: at('priority'), category: at('category'), item: at('item'), link: at('link'), price: at('price'), notes: at('notes') };
  if (c.item < 0) return [];
  const get = function (row, i) { return i >= 0 ? row[i] : ''; };

  const out = [];
  values.slice(1).forEach(function (row) {
    const item = cleanText_(get(row, c.item));
    if (!item || cleanText_(get(row, c.priority)).toLowerCase() === 'priority') return;
    const isRepair = cleanText_(get(row, c.category)).toLowerCase() === 'inspection';
    if (isRepair !== (list === 'repairs')) return;
    out.push([priorityBucket_(get(row, c.priority)), get(row, c.category), item, status,
      get(row, c.price), get(row, c.link), get(row, c.notes), '']);
  });
  return out;
}

function getProjects_(list) {
  const sheet = projectSheet_(list);
  const tz = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
  const last = sheet.getLastRow();
  if (last < 2) return [];
  const values = sheet.getRange(2, 1, last - 1, PROJECT_HEADERS.length).getValues();

  // One-time switch from numbered priorities to Top / Medium / Low.
  const prios = values.map(function (row) { return [row[P.priority - 1]]; });
  const bucketed = prios.map(function (p) { return [priorityBucket_(p[0])]; });
  if (bucketed.some(function (b, i) { return b[0] !== prios[i][0]; })) {
    sheet.getRange(2, P.priority, bucketed.length, 1).setValues(bucketed);
    bucketed.forEach(function (b, i) { values[i][P.priority - 1] = b[0]; });
  }

  const blankToNull = function (v) { return v === '' || v == null ? null : v; };
  const items = [];
  values.forEach(function (row, i) {
    const item = cleanText_(row[P.item - 1]);
    if (!item) return;
    const done = row[P.doneDate - 1];
    items.push({
      row: i + 2,
      priority: blankToNull(row[P.priority - 1]),
      category: cleanText_(row[P.category - 1]) || null,
      item: item,
      status: cleanText_(row[P.status - 1]) || PROJECT_LISTS[list].statuses[0],
      price: blankToNull(row[P.price - 1]),
      link: cleanText_(row[P.link - 1]) || null,
      notes: cleanText_(row[P.notes - 1]) || null,
      doneDate: done instanceof Date ? Utilities.formatDate(done, tz, 'yyyy-MM-dd') : null,
    });
  });
  return items;
}

function numberOrBlank_(v, label) {
  if (v === '' || v == null) return '';
  const n = Number(v);
  if (isNaN(n)) throw new Error(label + ' must be a number');
  return n;
}

function saveProject_(b, isNew) {
  const cfg = projectList_(b.list);
  const sheet = projectSheet_(b.list);
  const name = cleanText_(b.item);
  if (!name) throw new Error('Give it a name');
  const status = cleanText_(b.status) || cfg.statuses[0];
  if (cfg.statuses.indexOf(status) < 0) throw new Error('Unknown status: ' + status);
  const link = cleanText_(b.link);
  if (link && !/^https?:\/\//i.test(link)) throw new Error('Links need to start with http:// or https://');
  const priority = cleanText_(b.priority);
  if (priority && PRIORITIES.indexOf(priority) < 0) throw new Error('Priority must be Top, Medium or Low');

  let row;
  if (isNew) {
    row = Math.max(sheet.getLastRow(), 1) + 1;
    if (row > sheet.getMaxRows()) sheet.insertRowAfter(row - 1);
  } else {
    row = findRow_(sheet, { item: P.item }, Number(b.row), cleanText_(b.originalItem));
  }
  const prevStatus = isNew ? '' : cleanText_(sheet.getRange(row, P.status).getValue());

  sheet.getRange(row, 1, 1, 7).setValues([[
    priority, cleanText_(b.category), name, status,
    numberOrBlank_(b.price, 'Price'), link, cleanText_(b.notes),
  ]]);
  applyDone_(b, cfg, sheet, row, name, prevStatus, status);
  return { row: row };
}

function setProjectStatus_(b) {
  const cfg = projectList_(b.list);
  const sheet = projectSheet_(b.list);
  const name = cleanText_(b.item);
  const status = cleanText_(b.status);
  if (cfg.statuses.indexOf(status) < 0) throw new Error('Unknown status: ' + status);
  const row = findRow_(sheet, { item: P.item }, Number(b.row), name);
  const prevStatus = cleanText_(sheet.getRange(row, P.status).getValue());
  sheet.getRange(row, P.status).setValue(status);
  applyDone_(b, cfg, sheet, row, name, prevStatus, status);
  return { row: row };
}

/** Sets or clears Done Date, and logs to History when something becomes Done. */
function applyDone_(b, cfg, sheet, row, name, prevStatus, status) {
  const cell = sheet.getRange(row, P.doneDate);
  if (status === 'Done' && prevStatus !== 'Done') {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    cell.setValue(today);
    logHistory_(today, cfg.label + ': ' + name, cleanText_(b.by), cleanText_(b.note));
  } else if (status !== 'Done') {
    cell.setValue('');
  }
}

// ---- appliances and key systems --------------------------------------------
//
// The Appliances tab is created the first time the app asks for it. Columns are
// found by header text, so they can be reordered. Serial numbers are only ever
// sent after the passcode check in doPost.

const APPLIANCE_TAB = 'Appliances';
const APPLIANCE_FIELDS = [
  { key: 'item', header: 'Item', type: 'text' },
  { key: 'make', header: 'Make', type: 'text' },
  { key: 'model', header: 'Model', type: 'text' },
  { key: 'serial', header: 'Serial Number', type: 'text' },
  { key: 'bought', header: 'Bought / Installed', type: 'date' },
  { key: 'lifespanYears', header: 'Lifespan (years)', type: 'number', label: 'Lifespan' },
  { key: 'price', header: 'Price', type: 'number', label: 'Price' },
  { key: 'warrantyEnds', header: 'Warranty Ends', type: 'date' },
  { key: 'source', header: 'Bought From / Installer', type: 'text' },
  { key: 'parts', header: 'Parts & Sizes', type: 'text' },
  { key: 'link', header: 'Manual Link', type: 'text' },
  { key: 'notes', header: 'Notes', type: 'text' },
];
// Maintenance rows that track replacing the whole thing, used to fill the new tab.
const APPLIANCE_SEED = ['Water Heater', 'Furnace', 'AC Unit', 'Roof', 'Smoke Detectors'];
const APPLIANCE_BLANKS = ['Refrigerator', 'Range', 'Washer', 'Dryer'];

function applianceSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(APPLIANCE_TAB);
  if (sheet) return sheet;

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    sheet = ss.getSheetByName(APPLIANCE_TAB); // another request may have made it
    if (sheet) return sheet;
    const rows = applianceSeedRows_(); // read first, so an error can't leave an empty tab
    sheet = ss.insertSheet(APPLIANCE_TAB);
    sheet.appendRow(APPLIANCE_FIELDS.map(function (f) { return f.header; }));
    sheet.getRange(1, 1, 1, APPLIANCE_FIELDS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
    // Plain text, so Sheets doesn't turn a serial like 00123 or 12E5 into a number.
    APPLIANCE_FIELDS.forEach(function (f, i) {
      if (f.type === 'text') sheet.getRange(2, i + 1, sheet.getMaxRows() - 1, 1).setNumberFormat('@');
    });
    sheet.getRange(2, 1, rows.length, APPLIANCE_FIELDS.length).setValues(rows);
    return sheet;
  } finally {
    lock.releaseLock();
  }
}

function applianceSeedRows_() {
  const maintenance = getMaintenance_();
  const seeded = APPLIANCE_SEED.map(function (name) {
    const m = maintenance.filter(function (it) { return it.item.toLowerCase() === name.toLowerCase(); })[0];
    return {
      item: name,
      bought: m && m.lastMaintained ? parseDate_(m.lastMaintained) : '',
      lifespanYears: m && m.intervalMonths ? m.intervalMonths / 12 : '',
    };
  });
  return seeded.concat(APPLIANCE_BLANKS.map(function (name) { return { item: name }; })).map(function (it) {
    return APPLIANCE_FIELDS.map(function (f) { return it[f.key] == null ? '' : it[f.key]; });
  });
}

/** 1-based column for each field key, by header text. 0 = missing. */
function applianceColumns_(sheet) {
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
    .map(function (h) { return cleanText_(h).toLowerCase(); });
  const c = {};
  APPLIANCE_FIELDS.forEach(function (f) { c[f.key] = headers.indexOf(f.header.toLowerCase()) + 1; });
  if (!c.item) throw new Error('The Appliances tab needs an "Item" column');
  return c;
}

/** All appliances. Serial numbers are left out unless includeSerial is true. */
function getAppliances_(includeSerial) {
  const sheet = applianceSheet_();
  const c = applianceColumns_(sheet);
  const tz = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
  const values = sheet.getDataRange().getValues();
  const items = [];
  values.slice(1).forEach(function (row, i) {
    if (!cleanText_(row[c.item - 1])) return;
    const out = { row: i + 2 };
    APPLIANCE_FIELDS.forEach(function (f) {
      const v = c[f.key] ? row[c[f.key] - 1] : '';
      if (f.key === 'serial') {
        out.hasSerial = !!cleanText_(v);
        if (includeSerial) out.serial = cleanText_(v) || null;
      } else if (f.type === 'date') {
        out[f.key] = v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : null;
      } else if (f.type === 'number') {
        out[f.key] = v === '' || v == null || isNaN(Number(v)) ? null : Number(v);
      } else {
        out[f.key] = cleanText_(v) || null;
      }
    });
    items.push(out);
  });
  return items;
}

function saveAppliance_(b, isNew) {
  const sheet = applianceSheet_();
  const c = applianceColumns_(sheet);
  if (!cleanText_(b.item)) throw new Error('Give it a name');
  const link = cleanText_(b.link);
  if (link && !/^https?:\/\//i.test(link)) throw new Error('Links need to start with http:// or https://');

  // Check everything before writing anything. Fields the app didn't send stay as they are.
  const writes = [];
  APPLIANCE_FIELDS.forEach(function (f) {
    if (b[f.key] === undefined) return;
    let v = cleanText_(b[f.key]);
    if (f.type === 'date') v = v ? parseDate_(v) : '';
    if (f.type === 'number') {
      v = numberOrBlank_(v, f.label);
      if (v !== '' && v < 0) throw new Error(f.label + ' can\u2019t be negative');
    }
    if (!c[f.key]) {
      if (v === '') return;
      throw new Error('The Appliances tab is missing its "' + f.header + '" column');
    }
    writes.push({ col: c[f.key], value: v, text: f.type === 'text' });
  });

  let row;
  if (isNew) {
    row = Math.max(sheet.getLastRow(), 1) + 1;
    if (row > sheet.getMaxRows()) sheet.insertRowAfter(row - 1);
  } else {
    row = findRow_(sheet, c, Number(b.row), cleanText_(b.originalItem));
  }
  writes.forEach(function (w) {
    const cell = sheet.getRange(row, w.col);
    if (w.text) cell.setNumberFormat('@');
    cell.setValue(w.value);
  });
  return { row: row };
}

// ---- weekly email (Stage 4) ------------------------------------------------
//
// Setup, once: add a Script Property REMINDER_EMAILS (comma-separated
// addresses), then pick setupWeeklyEmail in the function menu above and click
// Run. It schedules the email for Thursdays around noon and sends a preview now.
// To send one any time: the "Email the weekly update now" button in the app,
// or run weeklyEmail from the editor.

const APP_URL = 'https://wild97gt-maker.github.io/house-app/';
const EMAIL_DAY = 'THURSDAY';
const EMAIL_HOUR = 12;
const DUE_SOON_DAYS = 30;
const EMAIL_LIST_MAX = 20;

/** Run this once from the editor to schedule the email and send a preview. */
function setupWeeklyEmail() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'weeklyEmail') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('weeklyEmail')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay[EMAIL_DAY])
    .atHour(EMAIL_HOUR)
    .nearMinute(0)
    .inTimezone(SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone())
    .create();
  weeklyEmail();
}

/** Turns the weekly email off. */
function stopWeeklyEmail() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'weeklyEmail') ScriptApp.deleteTrigger(t);
  });
}

/** Builds and sends the weekly summary. Runs on the schedule. */
function weeklyEmail() {
  const to = (PropertiesService.getScriptProperties().getProperty('REMINDER_EMAILS') || '')
    .split(',').map(function (s) { return s.trim(); }).filter(String);
  if (!to.length) throw new Error('Add a Script Property REMINDER_EMAILS with the addresses to send to.');
  const email = buildWeeklyEmail_(new Date());
  MailApp.sendEmail({ to: to.join(','), subject: email.subject, htmlBody: email.html, body: email.text, name: 'House App' });
}

function buildWeeklyEmail_(now) {
  const tz = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const DAY = 24 * 60 * 60 * 1000;
  const parse = function (s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
  };
  const nice = function (d) { return Utilities.formatDate(d, tz, 'MMM d'); };

  // Maintenance
  const overdue = [], soon = [];
  getMaintenance_().forEach(function (it) {
    const next = parse(it.nextService);
    if (!next) return;
    const days = Math.round((next - today) / DAY);
    if (days < 0) overdue.push({ name: it.item, days: days, next: next });
    else if (days <= DUE_SOON_DAYS) soon.push({ name: it.item, days: days, next: next });
  });
  overdue.sort(function (a, b) { return a.next - b.next; });
  soon.sort(function (a, b) { return a.next - b.next; });

  // Projects
  const inProgress = [], topOpen = [];
  Object.keys(PROJECT_LISTS).forEach(function (list) {
    const label = PROJECT_LISTS[list].label;
    getProjects_(list).forEach(function (p) {
      if (p.status === 'In progress') inProgress.push({ name: p.item, kind: label });
      else if (p.priority === 'Top' && p.status !== 'Done' && p.status !== 'Not doing') topOpen.push({ name: p.item, kind: label });
    });
  });

  // Done in the last 7 days, from History (by when it was logged).
  const doneThisWeek = [];
  const history = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(HISTORY_TAB);
  if (history && history.getLastRow() > 1) {
    const since = new Date(now.getTime() - 7 * DAY);
    history.getRange(2, 1, history.getLastRow() - 1, HISTORY_HEADERS.length).getValues().forEach(function (r) {
      const logged = r[4] instanceof Date ? r[4] : r[0];
      if (logged instanceof Date && logged >= since) {
        doneThisWeek.push({ name: cleanText_(r[1]), by: cleanText_(r[2]), date: r[0] instanceof Date ? r[0] : logged });
      }
    });
  }

  const overdueText = function (d) {
    const o = -d;
    return o >= 60 ? Math.round(o / 30) + ' months overdue' : o + (o === 1 ? ' day' : ' days') + ' overdue';
  };
  const sections = [
    { title: 'Past due', color: '#c2410c', rows: overdue.map(function (x) { return [x.name, overdueText(x.days)]; }),
      empty: 'Nothing past due.' },
    { title: 'Due in the next ' + DUE_SOON_DAYS + ' days', color: '#a16207',
      rows: soon.map(function (x) { return [x.name, x.days === 0 ? 'Today' : nice(x.next)]; }), empty: 'Nothing coming up.' },
    { title: 'In progress', color: '#2b4c7e', rows: inProgress.map(function (x) { return [x.name, x.kind]; }),
      empty: 'No projects in progress.' },
    { title: 'Top priority, not started', color: '#2b4c7e', rows: topOpen.map(function (x) { return [x.name, x.kind]; }),
      empty: 'No open Top-priority projects.' },
    { title: 'Done this week', color: '#15803d',
      rows: doneThisWeek.map(function (x) { return [x.name, nice(x.date) + (x.by ? ' · ' + x.by : '')]; }), empty: 'Nothing logged this week.' },
  ];

  const subjectBits = [];
  if (overdue.length) subjectBits.push(overdue.length + ' past due');
  if (soon.length) subjectBits.push(soon.length + ' due soon');
  if (doneThisWeek.length) subjectBits.push(doneThisWeek.length + ' done this week');
  const subject = 'House update: ' + (subjectBits.length ? subjectBits.join(', ') : 'all caught up');

  return { subject: subject, html: emailHtml_(sections), text: emailText_(sections) };
}

function htmlEsc_(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function emailHtml_(sections) {
  const body = sections.map(function (s) {
    const shown = s.rows.slice(0, EMAIL_LIST_MAX);
    const more = s.rows.length - shown.length;
    const rows = shown.length
      ? shown.map(function (r) {
        return '<tr><td style="padding:6px 0;border-bottom:1px solid #eee;">' + htmlEsc_(r[0]) + '</td>' +
          '<td style="padding:6px 0 6px 12px;border-bottom:1px solid #eee;color:#6b6f76;text-align:right;white-space:nowrap;">' + htmlEsc_(r[1]) + '</td></tr>';
      }).join('') + (more > 0 ? '<tr><td colspan="2" style="padding:6px 0;color:#6b6f76;">and ' + more + ' more</td></tr>' : '')
      : '<tr><td style="padding:6px 0;color:#6b6f76;">' + htmlEsc_(s.empty) + '</td></tr>';
    return '<h3 style="margin:22px 0 6px;font-size:15px;color:' + s.color + ';">' + htmlEsc_(s.title) +
      (s.rows.length ? ' (' + s.rows.length + ')' : '') + '</h3>' +
      '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-size:14px;">' + rows + '</table>';
  }).join('');
  return '<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1f2328;max-width:560px;margin:0 auto;padding:8px;">' +
    '<h2 style="margin:0 0 4px;font-size:20px;">This week at the house</h2>' +
    '<p style="margin:0;color:#6b6f76;font-size:14px;">Anything you can fit in this weekend?</p>' +
    body +
    '<p style="margin:26px 0 8px;"><a href="' + APP_URL + '" style="background:#2b4c7e;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-size:14px;display:inline-block;">Open the House app</a></p>' +
    '</div>';
}

function emailText_(sections) {
  return 'This week at the house\n\n' + sections.map(function (s) {
    const lines = s.rows.slice(0, EMAIL_LIST_MAX).map(function (r) { return '- ' + r[0] + ' (' + r[1] + ')'; });
    if (s.rows.length > EMAIL_LIST_MAX) lines.push('- and ' + (s.rows.length - EMAIL_LIST_MAX) + ' more');
    return s.title.toUpperCase() + '\n' + (lines.length ? lines.join('\n') : s.empty);
  }).join('\n\n') + '\n\nOpen the app: ' + APP_URL + '\n';
}
