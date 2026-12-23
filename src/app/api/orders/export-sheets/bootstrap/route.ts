/** Explicit ADMIN-only seed. Cursor batches bound memory/time; never scheduled at startup. */
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAdmin } from '@/lib/require-auth';
import { exportOrdersToGoogleSheets } from '@/lib/google-sheets';

export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'JSON không hợp lệ' }, { status: 400 }); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'Body phải là object' }, { status: 400 });
  const cursor = (body as { cursor?: unknown }).cursor;
  let afterId = 0;
  let upToId: number;
  let year = Number(new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 4));
  try {
    if (cursor !== undefined && cursor !== null) {
      if (typeof cursor !== 'object' || Array.isArray(cursor)) return NextResponse.json({ error: 'Cursor không hợp lệ' }, { status: 400 });
      const c = cursor as Record<string, unknown>;
      if (typeof c.afterId !== 'number' || !Number.isSafeInteger(c.afterId) || c.afterId < 0 ||
          typeof c.upToId !== 'number' || !Number.isSafeInteger(c.upToId) || c.upToId < c.afterId ||
          typeof c.year !== 'number' || !Number.isInteger(c.year) || c.year < 1900 || c.year > 9999) {
        return NextResponse.json({ error: 'Cursor không hợp lệ' }, { status: 400 });
      }
      afterId = c.afterId; upToId = c.upToId; year = c.year;
    } else {
      const latest = await prisma.order.findFirst({ orderBy: { id: 'desc' }, select: { id: true } });
      upToId = latest?.id ?? 0;
    }
    const orders = await prisma.order.findMany({ where: { id: { gt: afterId, lte: upToId } },
      orderBy: { id: 'asc' }, take: 500,
      select: { id: true, external_id: true, created_at: true, updated_at: true, landing_slug: true, items_json: true,
        crm_status: true, crm_status_updated_at: true, sync_status: true, total_price: true, customer_name: true },
    });
    if (!orders.length) return NextResponse.json({ success: true, done: true, year, totalRows: 0, nextCursor: null });
    const pages = await prisma.landingPage.findMany({
      where: { product: { slug: { in: [...new Set(orders.flatMap(o => o.landing_slug ? [o.landing_slug] : []))] } } },
      select: { name: true, product: { select: { slug: true } } },
    });
    const names = new Map(pages.map(p => [p.product.slug, p.name]));
    const result = await exportOrdersToGoogleSheets(orders.map(o => ({ ...o, total_price: String(o.total_price),
      report_product_name: names.get(o.landing_slug || '') })), { summaryYear: year });
    if (!result.success) return NextResponse.json({ ...result, year, done: false }, { status: 500 });
    const lastId = orders[orders.length - 1].id;
    const done = orders.length < 500 || lastId >= upToId;
    await prisma.activityLog.create({ data: { action: 'EXPORT', count: orders.length,
      note: '[Google Sheets bootstrap] Tổng hợp ' + year + ': ID ' + afterId + ' → ' + lastId } });
    return NextResponse.json({ ...result, year, done, nextCursor: done ? null : { afterId: lastId, upToId, year } });
  } catch (error) {
    console.error('[Sheets bootstrap]', error instanceof Error ? error.message : error);
    return NextResponse.json({ success: false, error: 'Không nạp được dữ liệu ban đầu lên Google Sheets' }, { status: 500 });
  }
}
