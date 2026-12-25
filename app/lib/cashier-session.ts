import type { PoolClient } from 'pg';

export interface ShiftExpectedCashInput {
  startingCash: number;
  cashSales: number;
  qrisCashChange: number;
  totalCashIn: number;
  totalCashOut: number;
  totalCashOpex: number;
}

export interface ShiftCashSummary {
  startingCash: number;
  cashSales: number;
  qrisSales: number;
  qrisCashChange: number;
  transferSales: number;
  totalCashIn: number;
  totalCashOut: number;
  totalCashOpex: number;
  voidedSalesTotal: number;
  expectedCash: number;
}

function roundMoney(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

/**
 * Computes the expected physical cash balance in a cashier drawer using the single canonical
 * formula shared across live cash status, cash-out validation, and shift closing.
 *
 * @param input - Shift cash components in IDR.
 * @returns Rounded expected cash balance.
 * @example
 * calculateShiftExpectedCash({
 *   startingCash: 100000,
 *   cashSales: 250000,
 *   qrisCashChange: 5000,
 *   totalCashIn: 50000,
 *   totalCashOut: 100000,
 *   totalCashOpex: 20000,
 * }); // 275000
 */
export function calculateShiftExpectedCash(input: ShiftExpectedCashInput): number {
  return roundMoney(
    input.startingCash +
      input.cashSales -
      input.qrisCashChange +
      input.totalCashIn -
      input.totalCashOut -
      input.totalCashOpex
  );
}

/**
 * Aggregates sales (by payment method + voided total), drawer cash movements (`cash_in` / `cash_out`),
 * and cash operational expenses linked to `sessionId` inside an active tenant-scoped transaction.
 *
 * @param client - Tenant-scoped PostgreSQL PoolClient.
 * @param sessionId - Target cashier session UUID.
 * @param startingCash - Shift starting float cash amount.
 * @returns Complete shift cash & non-cash reconciliation summary.
 * @example
 * const summary = await queryShiftCashSummary(client, sessionId, startingCash);
 */
export async function queryShiftCashSummary(
  client: PoolClient,
  sessionId: string,
  startingCash: number
): Promise<ShiftCashSummary> {
  const [salesRes, voidedRes, movementsRes, opexRes] = await Promise.all([
    client.query<{
      payment_method: string;
      total: string | number | null;
      payment_received: string | number | null;
      change_given: string | number | null;
      split_cash: string | number | null;
      split_qris: string | number | null;
    }>(
      `SELECT payment_method,
              SUM(total_amount) AS total,
              SUM(payment_received) AS payment_received,
              SUM(change_given) AS change_given,
              SUM(split_cash_amount) AS split_cash,
              SUM(split_qris_amount) AS split_qris
       FROM warung.sales
       WHERE session_id = $1 AND status = 'completed'
       GROUP BY payment_method`,
      [sessionId]
    ),
    client.query<{ total: string | number | null }>(
      `SELECT COALESCE(SUM(total_amount), 0) AS total
       FROM warung.sales
       WHERE session_id = $1 AND status = 'voided'`,
      [sessionId]
    ),
    client.query<{
      movement_type: string;
      total: string | number | null;
    }>(
      `SELECT movement_type, COALESCE(SUM(amount), 0) AS total
       FROM warung.cashier_cash_movements
       WHERE session_id = $1
       GROUP BY movement_type`,
      [sessionId]
    ),
    client.query<{ total: string | number | null }>(
      `SELECT COALESCE(SUM(amount), 0) AS total
       FROM warung.operational_expenses
       WHERE session_id = $1 AND payment_source = 'cash'`,
      [sessionId]
    ),
  ]);

  let cashSales = 0;
  let qrisSales = 0;
  let qrisCashChange = 0;
  let transferSales = 0;

  for (const row of salesRes.rows) {
    const method = String(row.payment_method || '').toLowerCase();
    const total = Number(row.total || 0);
    const paymentReceived = Number(row.payment_received || 0);
    const changeGiven = Number(row.change_given || 0);
    const splitCash = Number(row.split_cash || 0);
    const splitQris = Number(row.split_qris || 0);

    if (method === 'cash') {
      cashSales += total;
    } else if (method === 'qris') {
      qrisSales += paymentReceived > 0 ? paymentReceived : total;
      qrisCashChange += changeGiven;
    } else if (method === 'split') {
      cashSales += splitCash;
      qrisSales += splitQris;
    } else if (method === 'transfer') {
      transferSales += total;
    }
  }

  let totalCashIn = 0;
  let totalCashOut = 0;
  for (const row of movementsRes.rows) {
    if (row.movement_type === 'cash_in') {
      totalCashIn += Number(row.total || 0);
    } else if (row.movement_type === 'cash_out') {
      totalCashOut += Number(row.total || 0);
    }
  }

  const totalCashOpex = Number(opexRes.rows[0]?.total || 0);
  const voidedSalesTotal = Number(voidedRes.rows[0]?.total || 0);
  const safeStartingCash = roundMoney(startingCash);
  const safeCashSales = roundMoney(cashSales);
  const safeQrisSales = roundMoney(qrisSales);
  const safeQrisCashChange = roundMoney(qrisCashChange);
  const safeTransferSales = roundMoney(transferSales);
  const safeCashIn = roundMoney(totalCashIn);
  const safeCashOut = roundMoney(totalCashOut);
  const safeCashOpex = roundMoney(totalCashOpex);
  const safeVoidedSales = roundMoney(voidedSalesTotal);

  const expectedCash = calculateShiftExpectedCash({
    startingCash: safeStartingCash,
    cashSales: safeCashSales,
    qrisCashChange: safeQrisCashChange,
    totalCashIn: safeCashIn,
    totalCashOut: safeCashOut,
    totalCashOpex: safeCashOpex,
  });

  return {
    startingCash: safeStartingCash,
    cashSales: safeCashSales,
    qrisSales: safeQrisSales,
    qrisCashChange: safeQrisCashChange,
    transferSales: safeTransferSales,
    totalCashIn: safeCashIn,
    totalCashOut: safeCashOut,
    totalCashOpex: safeCashOpex,
    voidedSalesTotal: safeVoidedSales,
    expectedCash,
  };
}
