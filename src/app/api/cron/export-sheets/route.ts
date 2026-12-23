/** Daily report only: yesterday's CRM status changes in Vietnam time, never mark or delete orders. */
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { exportOrdersToGoogleSheets, reportDay } from '@/lib/google-sheets';

export async function GET(request: Request) {
  const expectedSecret = process.env.CRON_SECRET;
  if (!expectedSecret || request.headers.get('x-cron-secret') !== expectedSecret) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    if (!process.env.GOOGLE_APPS_SCRIPT_URL || !process.env.GOOGLE_APPS_SCRIPT_SECRET) {
      return NextResponse.json({ skipped: true, message: 'Thiếu cấu hình Google Apps Script' });
    }
    const { day, start, end } = reportDay();
    const orders = await prisma.order.findMany({
      where: { OR: [
        { crm_status_updated_at: { gte: start, lt: end } },
        { crm_status_updated_at: null, created_at: { gte: start, lt: end } },
      ] }, orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
      select: { id: true, external_id: true, created_at: true, updated_at: true, landing_slug: true, items_json: true,
        crm_status: true, crm_status_updated_at: true, sync_status: true, total_price: true, customer_name: true },
    });
    if (!orders.length) return NextResponse.json({ skipped: true, day, totalOrders: 0, message: 'Không có đơn cập nhật trạng thái hoặc đơn mới chưa có thời gian CRM ngày ' + day });
    const pages = await prisma.landingPage.findMany({
      where: { product: { slug: { in: [...new Set(orders.flatMap(o => o.landing_slug ? [o.landing_slug] : []))] } } },
      select: { name: true, product: { select: { slug: true } } },
    });
    const names = new Map(pages.map(page => [page.product.slug, page.name]));
    const result = await exportOrdersToGoogleSheets(orders.map(order => ({ ...order,
      total_price: String(order.total_price), report_product_name: names.get(order.landing_slug || '') })));
    await prisma.activityLog.create({ data: { action: 'EXPORT', count: orders.length,
      note: ('[Google Sheets report] ' + day + ': ' + (result.success ? result.totalRows + ' đơn' : result.error)).slice(0, 500) } });
    if (!result.success) return NextResponse.json({ success: false, day, error: result.error }, { status: 500 });
    console.log('[Cron/ExportSheets] ' + day + ': ' + result.totalRows + ' đơn → ' + result.sheetName);
    return NextResponse.json({ ...result, day, totalOrders: orders.length, message: 'Đã cập nhật báo cáo ngày ' + day });
  } catch (error) {
    console.error('[Cron/ExportSheets]', error instanceof Error ? error.message : error);
    return NextResponse.json({ success: false, error: 'Không xuất được báo cáo Google Sheets' }, { status: 500 });
  }
}
