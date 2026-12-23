import { getCrmStatusDisplay } from './crm-status-display';

export const SHEET_HEADERS = ['ma_don', 'ngay_tao', 'san_pham', 'trang_thai_crm', 'dong_bo', 'tong_tien', 'don_test', 'ngay_cap_nhat'];
export interface OrderForExport {
  id: number; external_id: string; customer_name: string; total_price: string | number;
  landing_slug: string | null; crm_status?: string | null; crm_status_updated_at?: Date | string | null; sync_status?: string;
  items_json?: string; created_at: Date | string; updated_at?: Date | string | null; report_product_name?: string;
}
export interface SheetDestination {
  year: number; sheetName: string; spreadsheetUrl: string; totalRows: number;
}
export interface SheetExportResult {
  success: boolean; sheetName: string; totalRows: number; spreadsheetUrl: string;
  destinations?: SheetDestination[]; error?: string;
}
type Cell = string | number;
function config() {
  const url = process.env.GOOGLE_APPS_SCRIPT_URL;
  const secret = process.env.GOOGLE_APPS_SCRIPT_SECRET;
  if (!url || !secret) throw new Error('Thiếu GOOGLE_APPS_SCRIPT_URL hoặc GOOGLE_APPS_SCRIPT_SECRET');
  return { url, secret };
}
/** Fixed Vietnam calendar, independent of the host timezone. */
export function reportDay(now = new Date()) {
  const today = new Date(now.getTime() + 7 * 3600000).toISOString().slice(0, 10);
  const end = new Date(today + 'T00:00:00+07:00');
  const start = new Date(end.getTime() - 86400000);
  return { day: new Date(start.getTime() + 7 * 3600000).toISOString().slice(0, 10), start, end };
}
export function groupSheetOrders(orders: OrderForExport[]) {
  const groups = new Map<string, { year: number; day: string; data: Cell[][] }>();
  for (const order of orders) {
    const created = new Date(order.created_at);
    if (!Number.isFinite(created.getTime())) throw new Error('Ngày tạo đơn không hợp lệ: ' + order.external_id);
    // A status change on an old order belongs to the update day's tab, not its creation day.
    const changed = order.crm_status_updated_at == null ? created : new Date(order.crm_status_updated_at);
    if (!Number.isFinite(changed.getTime())) throw new Error('Ngày cập nhật trạng thái không hợp lệ: ' + order.external_id);
    const day = new Date(changed.getTime() + 7 * 3600000).toISOString().slice(0, 10);
    let tone = '';
    try {
      const items = JSON.parse(order.items_json || '[]');
      if (typeof items?.[0]?.tone === 'string') tone = items[0].tone.trim();
    } catch { /* Failed orders may retain an invalid/raw webhook payload. Still include the order. */ }
    const product = order.landing_slug ? (order.report_product_name || order.landing_slug) + (tone ? ' · ' + tone : '') : '—';
    const amount = Number(order.total_price);
    if (!Number.isFinite(amount)) throw new Error('Tổng tiền không hợp lệ: ' + order.external_id);
    const updated = order.updated_at == null ? null : new Date(order.updated_at);
    if (updated && !Number.isFinite(updated.getTime())) throw new Error('Ngày cập nhật đơn không hợp lệ: ' + order.external_id);
    const row: Cell[] = [order.external_id, created.toISOString().replace('.000Z', 'Z'), product,
      getCrmStatusDisplay(order.crm_status).label,
      order.sync_status === 'SUCCESS' ? 'Thành công' : order.sync_status === 'PENDING' ? 'Chờ xử lý' : 'Thất bại',
      amount, order.crm_status === 'testy' || order.customer_name.trim().toLowerCase() === 'test' ? 1 : 0,
      updated ? updated.toISOString().replace('.000Z', 'Z') : ''];
    if (!groups.has(day)) groups.set(day, { year: Number(day.slice(0, 4)), day, data: [] });
    groups.get(day)!.data.push(row);
  }
  return [...groups.values()];
}
/** One row per order. No database updates or export markers. */
export async function exportOrdersToGoogleSheets(orders: OrderForExport[], options?: { summaryYear: number }): Promise<SheetExportResult> {
  try {
    const { url, secret } = config();
    const destinations: SheetDestination[] = [];
    const daily = groupSheetOrders(orders);
    const groups = options ? [{ year: options.summaryYear, day: null,
      data: daily.flatMap(group => group.data) }] : daily;
    for (const group of groups) {
      let destination: SheetDestination | undefined;
      for (let offset = 0; offset < group.data.length; offset += 1000) {
        const data = group.data.slice(offset, offset + 1000);
        const response = await fetch(url, {
          method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ protocolVersion: 3, action: options ? 'bootstrap' : 'export', secret, year: group.year,
            day: group.day, headers: SHEET_HEADERS, data }), signal: AbortSignal.timeout(300000),
        });
        if (!response.ok) throw new Error('Apps Script HTTP ' + response.status);
        const result = await response.json();
        if (result.success !== true || result.protocolVersion !== 3 || result.year !== group.year ||
            result.day !== group.day || result.acceptedRows !== data.length || !result.spreadsheetUrl || result.sheetName !== (options ? 'Tổng hợp' : group.day)) {
          throw new Error(result.error || 'Apps Script chưa cập nhật v3 hoặc xác nhận dữ liệu không khớp');
        }
        destination = { year: group.year, sheetName: result.sheetName, spreadsheetUrl: result.spreadsheetUrl,
          totalRows: (destination?.totalRows || 0) + data.length };
      }
      if (destination) destinations.push(destination);
    }
    return { success: true, sheetName: destinations.map(d => d.sheetName).join(', '),
      totalRows: destinations.reduce((sum, d) => sum + d.totalRows, 0),
      spreadsheetUrl: destinations[0]?.spreadsheetUrl || '', destinations };
  } catch (error) {
    return { success: false, sheetName: '', totalRows: 0, spreadsheetUrl: '', error: error instanceof Error ? error.message : String(error) };
  }
}
export async function testGoogleSheetsConnection(): Promise<{ connected: boolean; title?: string; error?: string }> {
  try {
    const { url, secret } = config();
    const response = await fetch(url, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'ping', protocolVersion: 3, secret }), signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const data = await response.json();
    if (!data.success || data.protocolVersion !== 3) throw new Error(data.error || 'Apps Script chưa cập nhật v3');
    return { connected: true, title: data.spreadsheetTitle };
  } catch (error) { return { connected: false, error: error instanceof Error ? error.message : String(error) }; }
}
