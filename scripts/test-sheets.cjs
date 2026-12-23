const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const ts = require('typescript');
const crmStatus = { exports: {} };
const crmCode = ts.transpileModule(fs.readFileSync('src/lib/crm-status-display.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
new Function('module', 'exports', crmCode)(crmStatus, crmStatus.exports);
function loadExporter(fetch) {
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync('src/lib/google-sheets.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function('require', 'module', 'exports', 'fetch', code)(() => crmStatus.exports, module, module.exports, fetch);
  return module.exports;
}
function order(id, date = '2026-11-15T00:00:00Z', productName = 'Đai lưng', slug = 'dai-lung') {
  return { id, external_id: 'SAMPLE-' + id, customer_name: 'Nguyễn Văn A', customer_phone: '0977700000', delivery_address: 'Địa chỉ thử nghiệm',
    created_at: date, total_price: 878000, selected_package: '1+1 | 2+2', selected_size: 'S | L', landing_slug: slug,
    sync_status: 'SUCCESS', report_product_name: productName, crm_status: 'complete', retailcrm_id: null, url_page: 'https://example.test/vc-cream.store',
    items_json: JSON.stringify([{ xmlId: '3B5ggmZQg35w2QgJWnoZ21', productName, variantLabel: 'Gói 1+1', quantity: 1, initialPrice: 299000, deliveryFee: 50000 },
      { xmlId: '3B5ggmZQg35w2QgJWnoZ21', productName, variantLabel: 'Gói 2+2', quantity: 1, initialPrice: 529000, deliveryFee: 0 }]) };
}
function mockGoogle() {
  const props = new Map([['EXPORT_FOLDER_ID', 'folder'], ['EXPORT_SECRET', 'test-secret']]);
  const files = new Map(); let locks = 0;
  class Range {
    constructor(sheet, r, c, h, w) { Object.assign(this, { sheet, r, c, h, w }); }
    setValues(data) {
      if (this.sheet.failWrites > 0) { this.sheet.failWrites--; throw Error('temporary write failure'); }
      data.forEach((row, i) => row.forEach((v, j) => { const r = this.r + i - 1; this.sheet.rows[r] ||= []; this.sheet.rows[r][this.c + j - 1] = v; })); return this;
    }
    getValues() { return Array.from({ length: this.h }, (_, i) => Array.from({ length: this.w }, (_, j) => this.sheet.rows[this.r + i - 1]?.[this.c + j - 1] ?? '')); }
    setFontSize() { return this; } setHorizontalAlignment() { return this; } setBorder() { return this; }
    setBackgrounds(values) { this.sheet.styles.push({ r: this.r, c: this.c, backgrounds: values }); return this; }
    setFontColors(values) { this.sheet.styles.push({ r: this.r, c: this.c, colors: values }); return this; }
    setFontWeight() { return this; } setBackground() { return this; } setFontColor() { return this; }
    setNumberFormat() { return this; } setVerticalAlignment() { return this; } setWrapStrategy() { return this; }
  }
  class Sheet {
    constructor(name, id) { this.name = name; this.id = id; this.rows = []; this.maxRows = 1000; this.styles = []; }
    getRange(...args) { return new Range(this, ...args); }
    getName() { return this.name; } getSheetId() { return this.id; } getLastRow() { return this.rows.length; }
    getMaxRows() { return this.maxRows; } insertRowsAfter(_, n) { this.maxRows += n; }
    insertColumnBefore(c) { this.rows.forEach(row => row.splice(c - 1, 0, "")); }
    showColumns() {}
    setRowHeight() {} setFrozenRows() {} setColumnWidth() {} hideColumns() {}
  }
  const context = {
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props.get(k) || null, setProperty: (k, v) => props.set(k, v), getProperties: () => Object.fromEntries(props) }) },
    DriveApp: { getFolderById: id => { if (id !== 'folder') throw Error('bad folder'); return { getName: () => 'Archive' }; }, getFileById: () => ({ moveTo() {} }) },
    SpreadsheetApp: {
      create(name) { const id = 'file-' + (files.size + 1); const sheets = new Map();
        const file = { id, name, sheets, getId: () => id, getUrl: () => 'https://example.test/' + id,
          getSheets: () => [...sheets.values()], getSheetByName: name => sheets.get(name), insertSheet(name) { const sheet = new Sheet(name, sheets.size + 1); sheets.set(name, sheet); return sheet; } };
        files.set(id, file); return file; },
      openById(id) { if (!files.has(id)) throw Error('missing archive'); return files.get(id); },
      getActiveSpreadsheet: () => null, flush() {}, WrapStrategy: { WRAP: 'WRAP' }, BorderStyle: { SOLID: 'SOLID' },
    },
    Utilities: { DigestAlgorithm: { SHA_256: 'sha256' }, computeDigest: (_, value) => Array.from(crypto.createHash('sha256').update(value).digest()) },
    LockService: { getScriptLock: () => ({ tryLock: () => { locks++; return true; }, waitLock: () => { locks++; }, hasLock: () => true, releaseLock: () => { locks--; } }) },
    ContentService: { createTextOutput: text => ({ text, setMimeType() { return this; } }), MimeType: { JSON: 'json' } }, Logger: { log() {} },
  };
  vm.createContext(context); vm.runInContext(fs.readFileSync('src/lib/google-apps-script.js', 'utf8'), context);
  const send = payload => JSON.parse(context.doPost({ postData: { contents: JSON.stringify(payload) } }).text);
  return { files, props, send, context, locks: () => locks };
}
const settings = () => { process.env.GOOGLE_APPS_SCRIPT_URL = 'https://example.test/exec'; process.env.GOOGLE_APPS_SCRIPT_SECRET = 'test-secret'; };
test('Vietnam midnight/year boundary, yesterday selection and one row per order', () => {
  const { reportDay, groupSheetOrders, SHEET_HEADERS } = loadExporter();
  const day = reportDay(new Date('2027-01-01T00:00:00Z'));
  assert.equal(day.day, '2026-12-31');
  assert.equal(day.start.toISOString(), '2026-12-30T17:00:00.000Z');
  assert.equal(day.end.toISOString(), '2026-12-31T17:00:00.000Z');
  const groups = groupSheetOrders([order(1, '2026-12-31T16:59:59Z'), order(2, '2026-12-31T17:00:00Z')]);
  assert.deepEqual(groups.map(g => [g.year, g.day]), [[2026, '2026-12-31'], [2027, '2027-01-01']]);
  assert.equal(groups[0].data.length, 1);
  assert.deepEqual(SHEET_HEADERS, ['ma_don','ngay_tao','san_pham','trang_thai_crm','dong_bo','tong_tien','don_test','ngay_cap_nhat']);
});
test('eight columns, no customer PII, full UZS, UI labels, test flags and malformed failed orders', () => {
  const { groupSheetOrders } = loadExporter();
  const a = order(1); const items = JSON.parse(a.items_json); items[0].tone='Ivory White'; a.items_json=JSON.stringify(items);
  const b = {...order(2), crm_status:'testy', sync_status:'FAILED'};
  const c = {...order(3), customer_name:' Test ', crm_status:'unknown', sync_status:'TIMEOUT', items_json:'bad'};
  const d = {...order(4), crm_status:null, sync_status:'PENDING'};
  const rows=groupSheetOrders([a,b,c,d])[0].data;
  assert.deepEqual(rows[0], ['SAMPLE-1','2026-11-15T00:00:00Z','Đai lưng · Ivory White','Đã giao hàng','Thành công',878000,0,'']);
  assert.equal(rows[1][6],1); assert.equal(rows[2][6],1); assert.equal(rows[2][3],'unknown');
  assert.equal(rows[2][4],'Thất bại'); assert.equal(rows[3][3],'Chờ xác nhận'); assert.equal(rows[3][4],'Chờ xử lý');
  assert.ok(rows.every(r=>r.length===8));
  assert.ok(!JSON.stringify(rows).includes('0977700000')); assert.ok(!JSON.stringify(rows).includes('Nguyễn Văn A'));
});
test('real Apps Script: daily tab for all products, rerun updates status/total and inserts without duplicates', async () => {
  settings(); const google=mockGoogle();
  const exporter=loadExporter(async(_,req)=>({ok:true,json:async()=>google.send(JSON.parse(req.body))}));
  const rows=[order(1),order(2,undefined,'Kem','kem')];
  assert.equal((await exporter.exportOrdersToGoogleSheets(rows)).totalRows,2);
  const sheet=[...google.files.values()][0].sheets.get('2026-11-15');
  assert.equal(sheet.rows.length,3); assert.equal(sheet.rows[0].length,8);
  const changed={...rows[0],crm_status:'testy',total_price:999000};
  assert.equal((await exporter.exportOrdersToGoogleSheets([changed,rows[1],order(3)])).success,true);
  assert.equal(sheet.rows.length,4); assert.equal(sheet.rows[1][3],'Đơn thử nghiệm');
  assert.equal(sheet.rows[1][5],999000); assert.equal(sheet.rows[1][6],1);
  assert.equal(new Set(sheet.rows.slice(1).map(r=>r[0])).size,3); assert.equal(google.locks(),0);
});
test('year rollover, failed ACK, invalid secret/layout, formula protection and inaccessible archive', async () => {
  settings(); const google=mockGoogle();
  const exporter=loadExporter(async(_,req)=>({ok:true,json:async()=>google.send(JSON.parse(req.body))}));
  const formula={...order(1),report_product_name:'=HYPERLINK("bad")'};
  assert.equal((await exporter.exportOrdersToGoogleSheets([formula,order(2,'2027-01-01T00:00:00Z')])).success,true);
  assert.equal(google.files.size,2);
  const sheet=[...google.files.values()][0].sheets.get('2026-11-15');
  assert.ok(sheet.rows[1][2].startsWith("'="));
  assert.equal(google.send({secret:'wrong',protocolVersion:3}).success,false);
  sheet.rows[0][0]='STT';
  assert.equal((await exporter.exportOrdersToGoogleSheets([order(1)])).success,false);
  google.props.set('YEAR_SPREADSHEET_2028','missing');
  assert.equal((await exporter.exportOrdersToGoogleSheets([order(1,'2028-01-01T00:00:00Z')])).success,false);
  assert.equal((await loadExporter(async()=>({ok:true,json:async()=>({success:true,protocolVersion:2})})).exportOrdersToGoogleSheets([order(1)])).success,false);
  assert.equal((await exporter.exportOrdersToGoogleSheets([])).totalRows,0);
});
test('batches over 1000 rows and replay safely updates all rows', async () => {
  settings();const google=mockGoogle();let calls=0;
  const exporter=loadExporter(async(_,req)=>{calls++;return {ok:true,json:async()=>google.send(JSON.parse(req.body))};});
  const input=Array.from({length:1001},(_,i)=>order(i+1));
  assert.equal((await exporter.exportOrdersToGoogleSheets(input)).totalRows,1001);assert.equal(calls,2);
  assert.equal((await exporter.exportOrdersToGoogleSheets(input)).success,true);
  assert.equal([...google.files.values()][0].sheets.get('2026-11-15').rows.length,1002);
});

test('annual summary appends multiple days, updates repeated IDs and stays separate across years', async () => {
  settings(); const google=mockGoogle();
  const exporter=loadExporter(async(_,req)=>({ok:true,json:async()=>google.send(JSON.parse(req.body))}));
  const input=[order(1),order(2,'2026-11-16T00:00:00Z'),order(3,'2027-01-01T00:00:00Z')];
  assert.equal((await exporter.exportOrdersToGoogleSheets(input)).success,true);
  const file=[...google.files.values()][0];const summary=file.sheets.get('Tổng hợp');
  assert.equal(summary.rows.length,3);assert.deepEqual(summary.rows.slice(1).map(r=>r[0]),['SAMPLE-1','SAMPLE-2']);
  assert.equal([...google.files.values()][1].sheets.get('Tổng hợp').rows.length,2);
  const changed={...input[0],crm_status:'testy',total_price:123000};
  assert.equal((await exporter.exportOrdersToGoogleSheets([changed])).success,true);
  assert.equal(summary.rows.length,3);assert.equal(summary.rows[1][3],'Đơn thử nghiệm');
  assert.equal(summary.rows[1][5],123000);assert.equal(summary.rows[1][6],1);
  assert.deepEqual(summary.rows[1],file.sheets.get('2026-11-15').rows[1]);
});
test('upgrade backfills existing daily tabs; manual merge is idempotent and ignores old monthly layouts',async()=>{
  settings();const google=mockGoogle();
  const exporter=loadExporter(async(_,req)=>({ok:true,json:async()=>google.send(JSON.parse(req.body))}));
  assert.equal((await exporter.exportOrdersToGoogleSheets([order(1),order(2,'2026-11-16T00:00:00Z')])).success,true);
  const file=[...google.files.values()][0];file.sheets.delete('Tổng hợp');google.props.delete('REPORT_SUMMARY_READY_2026');
  file.insertSheet('2026-10_Old-product').rows=[['old schema'],['must not import']];
  assert.equal((await exporter.exportOrdersToGoogleSheets([order(3,'2026-11-17T00:00:00Z')])).success,true);
  const summary=file.sheets.get('Tổng hợp');assert.equal(summary.rows.length,4);
  assert.deepEqual(summary.rows.slice(1).map(r=>r[0]),['SAMPLE-1','SAMPLE-2','SAMPLE-3']);
  file.sheets.get('2026-11-15').rows[1][3]='Đã hủy — lý do khác';
  google.context.mergeAllDailyReports();google.context.mergeAllDailyReports();
  assert.equal(summary.rows.length,4);assert.equal(summary.rows[1][3],'Đã hủy — lý do khác');assert.equal(google.locks(),0);
});
test('summary write failure is returned and replay repairs both tabs without duplicates',async()=>{
  settings();const google=mockGoogle();
  const exporter=loadExporter(async(_,req)=>({ok:true,json:async()=>google.send(JSON.parse(req.body))}));
  assert.equal((await exporter.exportOrdersToGoogleSheets([order(1)])).success,true);
  const file=[...google.files.values()][0];const summary=file.sheets.get('Tổng hợp');summary.failWrites=1;
  const next=order(2,'2026-11-16T00:00:00Z');
  assert.equal((await exporter.exportOrdersToGoogleSheets([next])).success,false);
  assert.equal(file.sheets.get('2026-11-16').rows.length,2);assert.equal(summary.rows.length,2);
  assert.equal((await exporter.exportOrdersToGoogleSheets([next])).success,true);
  assert.equal(file.sheets.get('2026-11-16').rows.length,2);assert.equal(summary.rows.length,3);assert.equal(google.locks(),0);
});

test('old order appears on each status update day and summary updates its existing row',async()=>{
  settings();const google=mockGoogle();
  const exporter=loadExporter(async(_,req)=>({ok:true,json:async()=>google.send(JSON.parse(req.body))}));
  const first={...order(1,'2026-10-01T00:00:00Z'),crm_status:'delivering',crm_status_updated_at:'2026-12-20T02:00:00Z'};
  assert.equal((await exporter.exportOrdersToGoogleSheets([first])).success,true);
  const next={...first,crm_status:'complete',crm_status_updated_at:'2026-12-21T02:00:00Z'};
  assert.equal((await exporter.exportOrdersToGoogleSheets([next])).success,true);
  const file=[...google.files.values()][0];
  assert.equal(file.sheets.get('2026-12-20').rows[1][3],'Đang giao hàng');
  assert.equal(file.sheets.get('2026-12-21').rows[1][3],'Đã giao hàng');
  assert.equal(file.sheets.get('Tổng hợp').rows.length,2);
  assert.equal(file.sheets.get('Tổng hợp').rows[1][3],'Đã giao hàng');
  assert.equal(file.sheets.get('Tổng hợp').rows[1][1],'2026-10-01T00:00:00Z');
  assert.equal((await exporter.exportOrdersToGoogleSheets([next])).success,true);
  assert.equal(file.sheets.get('2026-12-21').rows.length,2);assert.equal(file.sheets.get('Tổng hợp').rows.length,2);
});
test('status date routes by UTC+7 and update year; null timestamp keeps new-order fallback',()=>{
  const {groupSheetOrders}=loadExporter();
  const first={...order(1,'2025-10-01T00:00:00Z'),crm_status_updated_at:'2026-12-31T16:59:59Z'};
  const next={...order(2,'2025-10-01T00:00:00Z'),crm_status_updated_at:'2026-12-31T17:00:00Z'};
  const groups=groupSheetOrders([first,next]);
  assert.deepEqual(groups.map(g=>[g.year,g.day]),[[2026,'2026-12-31'],[2027,'2027-01-01']]);
  assert.equal(groupSheetOrders([{...order(3),crm_status_updated_at:null}])[0].day,'2026-11-15');
  assert.throws(()=>groupSheetOrders([{...order(4),crm_status_updated_at:'invalid'}]));
});

test('bootstrap imports all historical dates only into current-year summary; daily job continues upserting',async()=>{
  settings();const google=mockGoogle();
  const exporter=loadExporter(async(_,req)=>({ok:true,json:async()=>google.send(JSON.parse(req.body))}));
  const data=[order(1,'2024-01-01T00:00:00Z'),order(2,'2025-06-01T00:00:00Z')];
  const result=await exporter.exportOrdersToGoogleSheets(data,{summaryYear:2026});
  assert.equal(result.success,true);assert.equal(result.totalRows,2);assert.equal(result.sheetName,'Tổng hợp');
  assert.equal(google.files.size,1);const file=[...google.files.values()][0];
  assert.deepEqual([...file.sheets.keys()],['Tổng hợp']);assert.equal(file.sheets.get('Tổng hợp').rows.length,3);
  assert.equal((await exporter.exportOrdersToGoogleSheets(data,{summaryYear:2026})).success,true);
  assert.equal(file.sheets.get('Tổng hợp').rows.length,3);
  const change={...data[0],crm_status:'complete',crm_status_updated_at:'2026-12-20T00:00:00Z'};
  assert.equal((await exporter.exportOrdersToGoogleSheets([change])).success,true);
  assert.equal(file.sheets.get('Tổng hợp').rows.length,3);
  assert.equal(file.sheets.get('Tổng hợp').rows[1][3],'Đã giao hàng');
  assert.equal(file.sheets.get('2026-12-20').rows.length,2);
});
test('bootstrap current DB state wins over existing old daily snapshots',async()=>{
  settings();const google=mockGoogle();
  const exporter=loadExporter(async(_,req)=>({ok:true,json:async()=>google.send(JSON.parse(req.body))}));
  await exporter.exportOrdersToGoogleSheets([{...order(1),crm_status:'delivering'}]);
  const file=[...google.files.values()][0];google.props.delete('REPORT_SUMMARY_READY_2026');
  const before=[...file.sheets.keys()];
  assert.equal((await exporter.exportOrdersToGoogleSheets([{...order(1),crm_status:'complete'}],{summaryYear:2026})).success,true);
  assert.deepEqual([...file.sheets.keys()],before);
  assert.equal(file.sheets.get('Tổng hợp').rows[1][3],'Đã giao hàng');
  assert.equal(file.sheets.get('2026-11-15').rows[1][3],'Đang giao hàng');
});

test('ngay_cap_nhat uses local updated_at independently of CRM timestamp in daily and bootstrap',async()=>{
  settings(); const google=mockGoogle();
  const exporter=loadExporter(async(_,req)=>({ok:true,json:async()=>google.send(JSON.parse(req.body))}));
  const updated={...order(1),crm_status_updated_at:'2026-12-20T00:00:00Z',updated_at:'2026-12-20T10:30:00+05:00'};
  assert.equal((await exporter.exportOrdersToGoogleSheets([updated])).success,true);
  const file=[...google.files.values()][0];
  assert.equal(file.sheets.get('2026-12-20').rows[1][7],'2026-12-20T05:30:00Z');
  assert.equal(file.sheets.get('Tổng hợp').rows[1][7],'2026-12-20T05:30:00Z');
  assert.equal((await exporter.exportOrdersToGoogleSheets([updated,{...order(2),crm_status_updated_at:null,updated_at:'2026-12-21T03:00:00Z'}],{summaryYear:2026})).success,true);
  assert.equal(file.sheets.get('Tổng hợp').rows[2][7],'2026-12-21T03:00:00Z');
});
test('old seven-column daily and summary tabs upgrade without losing data or creating duplicates',async()=>{
  settings();const google=mockGoogle();
  const exporter=loadExporter(async(_,req)=>({ok:true,json:async()=>google.send(JSON.parse(req.body))}));
  await exporter.exportOrdersToGoogleSheets([order(1),order(2)]);
  const file=[...google.files.values()][0];
  for(const sheet of file.sheets.values())sheet.rows.forEach(row=>row.splice(7));
  const before=JSON.stringify(file.sheets.get('2026-11-15').rows);
  google.context.mergeAllDailyReports();
  const day=file.sheets.get('2026-11-15');const summary=file.sheets.get('Tổng hợp');
  assert.equal(day.rows[0][7],'ngay_cap_nhat');assert.equal(summary.rows[0][7],'ngay_cap_nhat');
  assert.equal(JSON.stringify(day.rows.map(row=>row.slice(0,7))),before);
  const updated={...order(1),crm_status_updated_at:'2026-11-15T02:00:00Z',updated_at:'2026-11-15T04:00:00Z'};
  assert.equal((await exporter.exportOrdersToGoogleSheets([updated])).success,true);
  assert.equal(day.rows.length,3);assert.equal(summary.rows.length,3);
  assert.equal(day.rows[1][7],'2026-11-15T04:00:00Z');assert.equal(summary.rows[1][7],'2026-11-15T04:00:00Z');
});

test('bootstrap refreshes only updated_at on every existing daily occurrence and keeps historical data',async()=>{
  settings();const google=mockGoogle();
  const exporter=loadExporter(async(_,req)=>({ok:true,json:async()=>google.send(JSON.parse(req.body))}));
  const first={...order(1),crm_status:'delivering',crm_status_updated_at:'2026-12-20T01:00:00Z'};
  const second={...first,crm_status:'complete',crm_status_updated_at:'2026-12-21T01:00:00Z'};
  await exporter.exportOrdersToGoogleSheets([first,order(2,'2026-12-20T00:00:00Z')]);
  await exporter.exportOrdersToGoogleSheets([second]);
  const file=[...google.files.values()][0];const day20=file.sheets.get('2026-12-20');const day21=file.sheets.get('2026-12-21');
  day20.rows.forEach(row=>row.splice(7)); // Original seven-column tab.
  const snapshot20=JSON.stringify(day20.rows.map(row=>row.slice(0,7)));
  const snapshot21=JSON.stringify(day21.rows.map(row=>row.slice(0,7)));
  const input={...second,updated_at:'2026-12-23T05:45:42.103Z'};
  assert.equal((await exporter.exportOrdersToGoogleSheets([input],{summaryYear:2026})).success,true);
  assert.equal(day20.rows[0][7],'ngay_cap_nhat');
  assert.equal(day20.rows[1][7],input.updated_at);assert.equal(day21.rows[1][7],input.updated_at);
  assert.equal(JSON.stringify(day20.rows.map(row=>row.slice(0,7))),snapshot20);
  assert.equal(JSON.stringify(day21.rows.map(row=>row.slice(0,7))),snapshot21);
  assert.ok(!day20.rows[2][7]); // Unmatched order is untouched.
  assert.equal(file.sheets.get('Tổng hợp').rows[1][7],input.updated_at);
  assert.equal(file.sheets.has('2026-12-23'),false); // No historical tab created by bootstrap.
  assert.equal((await exporter.exportOrdersToGoogleSheets([input],{summaryYear:2026})).success,true);
  assert.equal(day20.rows.length,3);assert.equal(day21.rows.length,2);
});
test('daily export keeps timestamps synchronized on old tabs while preserving old status',async()=>{
  settings();const google=mockGoogle();
  const exporter=loadExporter(async(_,req)=>({ok:true,json:async()=>google.send(JSON.parse(req.body))}));
  const first={...order(1),crm_status:'delivering',crm_status_updated_at:'2026-12-20T01:00:00Z',updated_at:'2026-12-20T02:00:00Z'};
  await exporter.exportOrdersToGoogleSheets([first]);
  const next={...first,crm_status:'complete',crm_status_updated_at:'2026-12-21T01:00:00Z',updated_at:'2026-12-21T02:00:00Z'};
  assert.equal((await exporter.exportOrdersToGoogleSheets([next])).success,true);
  const file=[...google.files.values()][0];
  assert.equal(file.sheets.get('2026-12-20').rows[1][3],'Đang giao hàng');
  assert.equal(file.sheets.get('2026-12-20').rows[1][7],next.updated_at);
  assert.equal(file.sheets.get('2026-12-21').rows[1][7],next.updated_at);
});
