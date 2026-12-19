/**
 * House App - Google Apps Script backend.
 *
 * Paste this whole file into your Google Sheet: Extensions > Apps Script.
 * Then deploy it as a web app (see SETUP.md).
 *
 * Stage 1: read-only. The app asks for ?action=maintenance and gets back
 * the rows of the "Maintenance" tab as JSON.
 */

const MAINTENANCE_TAB = 'Maintenance';

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || 'maintenance';
  let result;
  try {
    if (action === 'maintenance') {
      result = { ok: true, items: getMaintenance_() };
    } else {
      result = { ok: false, error: 'Unknown action: ' + action };
    }
  } catch (err) {
    result = { ok: false, error: String(err) };
  }
  return ContentService
    .createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

function getMaintenance_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(MAINTENANCE_TAB);
  if (!sheet) throw new Error('No tab named "' + MAINTENANCE_TAB + '"');

  const values = sheet.getDataRange().getValues();
  const headers = values.shift().map(function (h) { return String(h).trim().toLowerCase(); });
  const col = function (prefix) {
    return headers.findIndex(function (h) { return h.indexOf(prefix) === 0; });
  };
  const c = {
    item: col('item'),
    interval: col('maintenance interval'),
    last: col('last maintained'),
    next: col('next service'),
    cost: col('estimated cost'),
    diy: col('diy'),
  };
  const tz = ss.getSpreadsheetTimeZone();
  const fmt = function (v) {
    return v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : (v || null);
  };
  const get = function (row, i) { return i >= 0 ? row[i] : null; };

  const items = [];
  values.forEach(function (row, i) {
    const name = String(get(row, c.item) || '').trim();
    if (!name) return;
    items.push({
      row: i + 2, // sheet row number, used for write-back in Stage 2
      item: name,
      intervalMonths: Number(get(row, c.interval)) || null,
      lastMaintained: fmt(get(row, c.last)),
      nextService: fmt(get(row, c.next)),
      estimatedCost: get(row, c.cost) === '' ? null : get(row, c.cost),
      diyInstructions: get(row, c.diy) || null,
    });
  });
  return items;
}
