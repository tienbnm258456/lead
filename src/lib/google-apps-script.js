/* Google Apps Script V8 — daily reporting v3. Deploy a NEW web app version after updating. */
var REPORT_HEADERS = ['ma_don', 'ngay_tao', 'san_pham', 'trang_thai_crm', 'dong_bo', 'tong_tien', 'don_test', 'ngay_cap_nhat'];
function jsonResponse(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}
function settings() {
  var props = PropertiesService.getScriptProperties();
  var folderId = props.getProperty('EXPORT_FOLDER_ID');
  var secret = props.getProperty('EXPORT_SECRET');
  if (!folderId || !secret) throw new Error('Set EXPORT_FOLDER_ID and EXPORT_SECRET in Script Properties');
  return { props: props, folder: DriveApp.getFolderById(folderId), secret: secret,
    prefix: props.getProperty('EXPORT_FILE_PREFIX') || 'Lead Admin' };
}
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- Apps Script editor entry point
function checkSetup() {
  var cfg = settings();
  SpreadsheetApp.getActiveSpreadsheet();
  Logger.log('Setup OK: ' + cfg.folder.getName() + ' | ' + cfg.prefix);
}
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- Apps Script web entry point
function doPost(e) {
  var lock;
  try {
    var payload = JSON.parse(e.postData.contents);
    var secret = PropertiesService.getScriptProperties().getProperty('EXPORT_SECRET');
    if (!secret || payload.secret !== secret) throw new Error('Unauthorized');
    if (payload.protocolVersion !== 3) throw new Error('Expected export protocolVersion 3');
    var cfg = settings();
    if (payload.action === 'ping') return jsonResponse({ success: true, protocolVersion: 3, spreadsheetTitle: cfg.prefix });
    if (payload.action !== 'export' && payload.action !== 'bootstrap') throw new Error('Unknown action');
    lock = LockService.getScriptLock();
    if (!lock.tryLock(30000)) throw new Error('Export busy; retry later');
    return jsonResponse(handleExport(payload, cfg));
  } catch (error) {
    return jsonResponse({ success: false, protocolVersion: 3, error: String(error.message || error) });
  } finally {
    if (lock && lock.hasLock()) lock.releaseLock();
  }
}
function annualSpreadsheet(year, cfg) {
  var key = 'YEAR_SPREADSHEET_' + year;
  var id = cfg.props.getProperty(key);
  var ss;
  if (id) {
    // Do not silently replace an inaccessible/deleted archive with an empty file.
    ss = SpreadsheetApp.openById(id);
  } else {
    ss = SpreadsheetApp.create(cfg.prefix + ' - ' + year);
    cfg.props.setProperty(key, ss.getId());
  }
  DriveApp.getFileById(ss.getId()).moveTo(cfg.folder);
  return ss;
}

function handleExport(payload, cfg) {
  var bootstrap = payload.action === 'bootstrap';
  if (!Number.isInteger(payload.year) || payload.year < 1900 || payload.year > 9999 ||
      (!bootstrap && (typeof payload.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(payload.day) ||
      Number(payload.day.slice(0, 4)) !== payload.year ||
      !Number.isFinite(Date.parse(payload.day + 'T00:00:00Z')) ||
      new Date(payload.day + 'T00:00:00Z').toISOString().slice(0, 10) !== payload.day)) ||
      JSON.stringify(payload.headers) !== JSON.stringify(REPORT_HEADERS) ||
      !Array.isArray(payload.data) || !payload.data.length || payload.data.length > 1000) throw new Error('Invalid report payload');
  var incoming = new Set();
  payload.data.forEach(function(row) {
    if (!Array.isArray(row) || row.length !== 8 || typeof row[0] !== 'string' || !row[0] || incoming.has(row[0]) ||
        row.slice(0, 5).some(function(v) { return typeof v !== 'string'; }) ||
        typeof row[5] !== 'number' || !Number.isFinite(row[5]) || (row[6] !== 0 && row[6] !== 1) || typeof row[7] !== 'string') throw new Error('Invalid report row');
    incoming.add(row[0]);
  });
  var ss = annualSpreadsheet(payload.year, cfg);
  // Backfill old day tabs before loading current DB state, so old snapshots cannot replace the seed.
  if (bootstrap) ensureSummary(ss, payload.year, cfg, false);
  var tabName = bootstrap ? 'Tổng hợp' : payload.day;
  var sheet = ss.getSheetByName(tabName) || ss.insertSheet(tabName);
  var result = upsertReportRows(sheet, payload.data);
  if (!bootstrap) {
    ensureSummary(ss, payload.year, cfg, false);
    upsertReportRows(ss.getSheetByName('Tổng hợp'), payload.data);
  }
  var timestampsUpdated = updateDailyTimestamps(ss, payload.year, payload.data);
  SpreadsheetApp.flush();
  return { success: true, protocolVersion: 3, year: payload.year, day: bootstrap ? null : payload.day,
    sheetName: sheet.getName(), acceptedRows: payload.data.length,
    rowsInserted: result.rowsInserted, rowsUpdated: result.rowsUpdated, dailyTimestampsUpdated: timestampsUpdated,
    spreadsheetUrl: ss.getUrl() + '#gid=' + sheet.getSheetId() };
}
/** Refresh only column H on existing daily rows. Keep historical statuses and all other cells. */
function updateDailyTimestamps(ss, year, data) {
  var timestamps = new Map();
  data.forEach(function(row) { if (row[7]) timestamps.set(row[0], row[7]); });
  if (!timestamps.size) return 0;
  var count = 0;
  ss.getSheets().filter(function(sheet) {
    return /^\d{4}-\d{2}-\d{2}$/.test(sheet.getName()) && Number(sheet.getName().slice(0, 4)) === year;
  }).forEach(function(sheet) {
    prepareReportSheet(sheet);
    var last = sheet.getLastRow();
    if (last < 2) return;
    var updates = [];
    sheet.getRange(2, 1, last - 1, 1).getValues().forEach(function(row, i) {
      var value = timestamps.get(String(row[0]));
      if (value !== undefined) updates.push({ at: i + 2, value: /^[=+@-]/.test(value) ? "'" + value : value });
    });
    for (var i = 0; i < updates.length;) {
      var start = updates[i].at;
      var values = [[updates[i++].value]];
      while (i < updates.length && updates[i].at === start + values.length) values.push([updates[i++].value]);
      sheet.getRange(start, 8, values.length, 1).setNumberFormat('@').setValues(values);
      count += values.length;
    }
  });
  return count;
}
/** Append the new timestamp column to the old layout without changing archived rows. */
function prepareReportSheet(sheet) {
  if (!sheet.getLastRow()) {
    sheet.getRange(1, 1, 1, 8).setValues([REPORT_HEADERS]).setFontWeight('bold').setBackground('#334488').setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);
    [150, 210, 320, 280, 150, 160, 100, 210].forEach(function(width, i) { sheet.setColumnWidth(i + 1, width); });
  } else {
    var headers = sheet.getRange(1, 1, 1, 8).getValues()[0];
    if (JSON.stringify(headers.slice(0, 7)) === JSON.stringify(REPORT_HEADERS.slice(0, 7)) && headers[7] === '') {
      sheet.getRange(1, 8, 1, 1).setValues([['ngay_cap_nhat']]).setFontWeight('bold').setBackground('#334488').setFontColor('#FFFFFF');
      sheet.setColumnWidth(8, 210);
    } else if (JSON.stringify(headers) !== JSON.stringify(REPORT_HEADERS)) {
      throw new Error('Header mismatch: ' + sheet.getName());
    }
  }
}
/** Same key and formatting for both daily tabs and the annual summary. */
function upsertReportRows(sheet, data) {
  prepareReportSheet(sheet);
  var last = sheet.getLastRow();
  var known = new Map();
  if (last > 1) sheet.getRange(2, 1, last - 1, 1).getValues().forEach(function(row, i) {
    var key = String(row[0]);
    if (known.has(key)) throw new Error('Duplicate ma_don in existing tab: ' + key);
    known.set(key, i + 2);
  });
  var appendAt = last + 1;
  var updates = data.map(function(row) {
    var at = known.get(row[0]);
    return { at: at || appendAt++, row: row.map(function(value) {
      return typeof value === 'string' && /^[=+@-]/.test(value) ? "'" + value : value;
    }) };
  }).sort(function(a, b) { return a.at - b.at; });
  if (appendAt - 1 > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), appendAt - 1 - sheet.getMaxRows());
  // Write adjacent rows together, including when a complete day is rerun.
  for (var i = 0; i < updates.length;) {
    var start = updates[i].at;
    var rows = [updates[i++].row];
    while (i < updates.length && updates[i].at === start + rows.length) rows.push(updates[i++].row);
    sheet.getRange(start, 1, rows.length, 8).setNumberFormat('@');
    sheet.getRange(start, 6, rows.length, 2).setNumberFormat('0');
    sheet.getRange(start, 1, rows.length, 8).setValues(rows).setVerticalAlignment('top').setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP);
  }
  return { rowsInserted: appendAt - last - 1, rowsUpdated: data.length - (appendAt - last - 1) };
}
/** Backfill daily tabs once per year; mark ready only after all writes succeed. */
function ensureSummary(ss, year, cfg, force) {
  var key = 'REPORT_SUMMARY_READY_' + year;
  if (!force && cfg.props.getProperty(key) === '1' && ss.getSheetByName('Tổng hợp')) return;
  var summary = ss.getSheetByName('Tổng hợp') || ss.insertSheet('Tổng hợp');
  upsertReportRows(summary, []);
  var daily = ss.getSheets().filter(function(sheet) {
    return /^\d{4}-\d{2}-\d{2}$/.test(sheet.getName()) && Number(sheet.getName().slice(0, 4)) === year;
  }).sort(function(a, b) { return a.getName().localeCompare(b.getName()); });
  daily.forEach(function(sheet) {
    prepareReportSheet(sheet);
    var count = sheet.getLastRow() - 1;
    if (count > 0) upsertReportRows(summary, sheet.getRange(2, 1, count, 8).getValues());
  });
  SpreadsheetApp.flush();
  cfg.props.setProperty(key, '1');
}
/** Optional editor action: merge all existing daily tabs into yearly summaries again. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- Apps Script editor entry point
function mergeAllDailyReports() {
  var cfg = settings();
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var props = cfg.props.getProperties();
    Object.keys(props).filter(function(key) { return /^YEAR_SPREADSHEET_\d{4}$/.test(key); }).sort().forEach(function(key) {
      var year = Number(key.slice(-4));
      var ss = SpreadsheetApp.openById(props[key]);
      ensureSummary(ss, year, cfg, true);
      Logger.log('Merged daily reports: ' + year);
    });
  } finally { lock.releaseLock(); }
}
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- Apps Script web entry point
function doGet() { return jsonResponse({ status: 'ok', protocolVersion: 3, message: 'Lead Admin daily reports' }); }
