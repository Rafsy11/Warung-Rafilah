/**
 * Optional CLI/cron entrypoint to generate weekly & monthly trending-stock notifications
 * across all active tenants and outlets (idempotent via dedupe_key).
 * Usage: node --env-file-if-exists=.env scripts/generate-stock-trend-notifications.mjs
 */
import pg from 'pg';

const MS_PER_DAY = 86_400_000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const END_OF_PERIOD_HOUR_WIB = 18;

function shiftIso(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * MS_PER_DAY).toISOString().slice(0, 10);
}

function getPeriods(now = new Date()) {
  const wib = new Date(now.getTime() + WIB_OFFSET_MS);
  const today = wib.toISOString().slice(0, 10);
  const hour = wib.getUTCHours();
  const dow = wib.getUTCDay();
  const [y, m, d] = today.split('-').map(Number);

  let weekStart;
  let weekEnd;
  if (dow === 0 && hour >= END_OF_PERIOD_HOUR_WIB) {
    weekEnd = today;
    weekStart = shiftIso(today, -6);
  } else {
    const daysSinceMon = dow === 0 ? 6 : dow - 1;
    const curMon = shiftIso(today, -daysSinceMon);
    weekEnd = shiftIso(curMon, -1);
    weekStart = shiftIso(weekEnd, -6);
  }

  let monthStart;
  let monthEnd;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d === lastDay && hour >= END_OF_PERIOD_HOUR_WIB) {
    monthStart = `${today.slice(0, 7)}-01`;
    monthEnd = today;
  } else {
    const prevEnd = new Date(Date.UTC(y, m - 1, 0));
    monthEnd = prevEnd.toISOString().slice(0, 10);
    monthStart = `${monthEnd.slice(0, 7)}-01`;
  }

  return [
    {
      category: 'stock_trend_weekly',
      dedupeKey: `stock_trend_weekly:${weekStart}..${weekEnd}`,
      startDate: weekStart,
      endDate: weekEnd,
      title: `Laporan Trending Stock Mingguan (${weekStart} s/d ${weekEnd})`,
    },
    {
      category: 'stock_trend_monthly',
      dedupeKey: `stock_trend_monthly:${monthStart.slice(0, 7)}`,
      startDate: monthStart,
      endDate: monthEnd,
      title: `Laporan Trending Stock Bulanan (${monthStart.slice(0, 7)})`,
    },
  ];
}

async function main() {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  let inserted = 0;
  try {
    const outletsRes = await client.query(
      `SELECT o.id AS outlet_id, o.tenant_id
       FROM core.outlets o
       JOIN core.tenants t ON t.id = o.tenant_id
       WHERE o.is_active = true AND t.status IN ('active', 'trial')`
    );
    const periods = getPeriods();

    for (const row of outletsRes.rows) {
      for (const period of periods) {
        const exists = await client.query(
          `SELECT 1 FROM warung.owner_notifications
           WHERE tenant_id = $1 AND outlet_id = $2 AND dedupe_key = $3 LIMIT 1`,
          [row.tenant_id, row.outlet_id, period.dedupeKey]
        );
        if (exists.rows.length > 0) continue;

        const topRes = await client.query(
          `SELECT p.name, p.unit, SUM(si.qty)::float AS qty, SUM(si.subtotal)::float AS revenue
           FROM warung.sales s
           JOIN warung.sale_items si ON si.sale_id = s.id
           JOIN warung.products p ON p.id = si.product_id
           WHERE s.tenant_id = $1 AND s.outlet_id = $2 AND s.status = 'completed'
             AND (s.created_at AT TIME ZONE 'Asia/Jakarta')::date >= $3::date
             AND (s.created_at AT TIME ZONE 'Asia/Jakarta')::date <= $4::date
           GROUP BY p.id, p.name, p.unit
           ORDER BY qty DESC, revenue DESC
           LIMIT 3`,
          [row.tenant_id, row.outlet_id, period.startDate, period.endDate]
        );
        if (topRes.rows.length === 0) continue;

        const zeroRes = await client.query(
          `SELECT COUNT(*)::int AS cnt
           FROM warung.products p
           WHERE p.tenant_id = $1 AND p.outlet_id = $2 AND p.is_active = true
             AND NOT EXISTS (
               SELECT 1 FROM warung.sale_items si
               JOIN warung.sales s ON s.id = si.sale_id
               WHERE si.product_id = p.id AND s.status = 'completed'
                 AND (s.created_at AT TIME ZONE 'Asia/Jakarta')::date >= $3::date
                 AND (s.created_at AT TIME ZONE 'Asia/Jakarta')::date <= $4::date
             )`,
          [row.tenant_id, row.outlet_id, period.startDate, period.endDate]
        );
        const topSummary = topRes.rows
          .map((r, i) => `${i + 1}. ${r.name} (${r.qty} ${r.unit || 'pcs'})`)
          .join(', ');
        const message = `Produk terlaris: ${topSummary}. ${zeroRes.rows[0]?.cnt ?? 0} SKU belum terjual pada periode ini.`;

        const ins = await client.query(
          `INSERT INTO warung.owner_notifications (
             tenant_id, outlet_id, actor_user_id, actor_name, category,
             title, message, metadata, approval_status, dedupe_key
           ) VALUES ($1, $2, NULL, 'Sistem', $3, $4, $5, $6::jsonb, 'info', $7)
           ON CONFLICT (tenant_id, outlet_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
          [
            row.tenant_id,
            row.outlet_id,
            period.category,
            period.title,
            message,
            JSON.stringify({
              period_preset: period.category === 'stock_trend_weekly' ? 'weekly' : 'monthly',
              start_date: period.startDate,
              end_date: period.endDate,
              zero_sales_skus: zeroRes.rows[0]?.cnt ?? 0,
              top_products: topRes.rows,
            }),
            period.dedupeKey,
          ]
        );
        inserted += ins.rowCount ?? 0;
      }
    }
    console.log(`Stock trend notifications generated: ${inserted}`);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(err => {
  console.error('generate-stock-trend-notifications error:', err);
  process.exit(1);
});
