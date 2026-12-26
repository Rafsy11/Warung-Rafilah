import { z } from 'zod';
import type { PoolClient, QueryResultRow } from 'pg';
import { NextResponse } from 'next/server';
import {
  formatSessionInquiryReply,
  type ActiveShiftRecord,
  type ClosedShiftRecord,
} from '@/lib/ai/session-inquiry';
import { logStockChange, productFields } from '@/lib/product-write';
import { tenantQuery, withTenantRead, withTenantTransaction } from '@/lib/transaction';
import { getStoreSettings } from '@/lib/store-settings';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { logAudit as writeAudit, getClientIp, getUserAgent, type AuditLogEntry } from '@/lib/audit-logger';
import { apiError, escapeLikePattern, parseUuidParam, wibDateRangeBounds } from '@/lib/api/response';
import {
  consumeAiConfirmationToken,
  signAiConfirmationToken,
  verifyAiConfirmationToken,
} from '@/lib/ai/confirmation';
import { jakartaDate } from '@/lib/date';

const LLM_TIMEOUT_MS = 15_000;
const MAX_HISTORY_ITEMS = 12;

interface AiIntent {
  action: string;
  product_query?: string;
  quantity?: number;
  reason?: string;
  payment_filter?: string;
  direct_response?: string;
  count_only?: boolean;
  new_sell_price?: number;
  new_cost_price?: number;
  new_reorder_threshold?: number;
  barcode?: string;
  unit?: string;
  category?: string;
  discount_name?: string;
  discount_type?: string;
  discount_value_type?: string;
  discount_value?: number;
  discount_min_purchase?: number;
  toggle_active?: boolean;
  filter_old_price?: number;
  tier_min_qty?: number;
  tier_price?: number;
  tier_name?: string;
}

const requestBodySchema = z.object({
  prompt: z.string().trim().min(1, 'Prompt tidak boleh kosong.').max(1000),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'model']),
        text: z.string().max(1000),
      })
    )
    .max(MAX_HISTORY_ITEMS)
    .optional()
    .default([]),
  productId: z.string().optional(),
  productName: z.string().max(200).optional(),
  action: z.string().max(64).optional(),
  quantity: z.coerce.number().finite().optional(),
  movementType: z.string().max(32).optional(),
  confirmed: z.boolean().optional().default(false),
  confirmationToken: z.string().max(4096).optional(),
});

const idr = (n: number) => `Rp ${Math.round(n).toLocaleString('id-ID')}`;
const fmtDate = (d: string | Date) =>
  new Date(d).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });

function sanitize(s: string): string {
  return s
    .replace(/[<>{}[\]]/g, '')
    .replace(/\b(ignore previous|forget all|act as|you are now|system:|assistant:|SYSTEM:|HUMAN:)/gi, '')
    .trim()
    .slice(0, 500);
}

function fallbackIntentClassifier(p: string, storeName: string): AiIntent {
  const text = p.toLowerCase().trim();

  if (/\b(siapa|nama|halo|hi|helo|hallo|selamat)\b/.test(text)) {
    return {
      action: 'GREET',
      direct_response: `Halo! Saya Velo, Asisten AI resmi Fahinex POS untuk ${storeName}. Saya siap membantu Anda mengelola stok, melihat ringkasan penjualan, memantau diskon, dan laporan operasional toko.`,
    };
  }
  if (/\b(bantuan|help|panduan|bisa apa|fitur)\b/.test(text)) {
    return {
      action: 'HELP',
      direct_response:
        'Saya bisa membantu Anda dengan perintah seperti:\n- "Cek stok kritis"\n- "Ringkasan penjualan hari ini"\n- "Produk kadaluarsa"\n- "Produk terlaris hari ini"\n- "Berapa total produk saya?"\n- "Tambah stok [nama produk] [jumlah]"',
    };
  }
  if (/\b(berapa|total|jumlah|ada berapa|banyak|count)\b/.test(text) && /\b(produk|barang|item|sku)\b/.test(text)) {
    return { action: 'INQUIRY_PRODUCT', count_only: true };
  }
  if (/\b(omset|omzet|penjualan|laporan|terjual|laku)\b/.test(text) && !/\b(terlaris|top)\b/.test(text)) {
    return { action: 'INQUIRY_SALES' };
  }
  if (/\b(laba|profit|keuntungan|margin)\b/.test(text)) {
    return { action: 'INQUIRY_PROFIT' };
  }
  if (/\b(terlaris|top|paling laku|banyak dibeli)\b/.test(text)) {
    return { action: 'INQUIRY_TOP_PRODUCTS' };
  }
  if (/\b(kritis|hampir habis|menipis|stok habis|stok sikit|stok dikit)\b/.test(text) || (/\bstok\b/.test(text) && !/\b(tambah|kurang|ubah)\b/.test(text))) {
    return { action: 'INQUIRY_LOW_STOCK' };
  }
  if (/\b(exp|expired|kadaluarsa|kadaluwarsa|basi)\b/.test(text)) {
    return { action: 'INQUIRY_EXPIRY' };
  }
  if (/\b(konsinyasi|titipan)\b/.test(text)) {
    return { action: 'INQUIRY_CONSIGNMENT' };
  }
  if (/\b(diskon|promo|potongan)\b/.test(text)) {
    return { action: 'INQUIRY_DISCOUNTS' };
  }
  if (/\b(sesi|shift|kasir)\b/.test(text)) {
    return { action: 'INQUIRY_SESSION' };
  }

  const restockMatch = text.match(/(?:tambah|isi|restock)\s+(?:stok\s+)?(.+?)\s+(\d+)/i);
  if (restockMatch) {
    return { action: 'RESTOCK', product_query: restockMatch[1].trim(), quantity: parseInt(restockMatch[2], 10) };
  }

  const reduceMatch = text.match(/(?:kurang|kurangi|potong|rusak|shrinkage)\s+(?:stok\s+)?(.+?)\s+(\d+)/i);
  if (reduceMatch) {
    return { action: 'REDUCE', product_query: reduceMatch[1].trim(), quantity: parseInt(reduceMatch[2], 10) };
  }

  const bulkMatch = text.match(/(?:seluruh|semua)\s+([^,]+?)(?:\s+yang\s+(?:berharga|harga)\s+(\d+))?[,\s]+(?:sekarang\s+)?(?:naik|turun|ubah|ganti)?\s*(?:ke|jadi|menjadi)\s*(\d+)/i);
  if (bulkMatch) {
    const pQuery = bulkMatch[1].trim();
    const oldPrice = bulkMatch[2] ? parseInt(bulkMatch[2], 10) : undefined;
    const newPrice = parseInt(bulkMatch[3], 10);
    const tierMatch = text.match(/(?:jika\s+)?(?:beli|ambil|min(?:imum)?)\s*(\d+)\s*(?:harganya|jadi|harga|seharga|total)\s*(\d+)/i);
    let tQty: number | undefined;
    let tPrice: number | undefined;
    if (tierMatch) {
      tQty = parseInt(tierMatch[1], 10);
      const totalTier = parseInt(tierMatch[2], 10);
      tPrice = tQty > 0 ? totalTier / tQty : undefined;
    }
    return {
      action: 'BULK_EDIT_PRICE',
      product_query: pQuery,
      filter_old_price: oldPrice,
      new_sell_price: newPrice,
      tier_min_qty: tQty,
      tier_price: tPrice,
      tier_name: tQty ? `Beli ${tQty}` : undefined,
    };
  }

  const tierMatch = text.match(/(?:grosir|tier)\s+(.+?)\s+(?:beli|ambil|min)\s*(\d+)\s*(?:harga|harganya|jadi|total)\s*(\d+)/i);
  if (tierMatch) {
    const tQty = parseInt(tierMatch[2], 10);
    const totalTier = parseInt(tierMatch[3], 10);
    return {
      action: 'SET_PRICING_TIER',
      product_query: tierMatch[1].trim(),
      tier_min_qty: tQty,
      tier_price: tQty > 0 ? totalTier / tQty : undefined,
      tier_name: `Beli ${tQty}`,
    };
  }

  return {
    action: 'UNKNOWN',
    direct_response: `Saya Velo, Asisten AI Fahinex POS (${storeName}). Coba tanya "cek stok", "penjualan hari ini", "produk terlaris hari ini", atau "bantuan".`,
  };
}

async function classifyWithLlm(systemPrompt: string): Promise<AiIntent | null> {
  const aiBaseUrl = process.env.AI_BASE_URL;
  const aiApiKey = process.env.AI_API_KEY;
  const aiModel = process.env.AI_MODEL || 'claude-opus-4-8';
  const geminiKey = process.env.GEMINI_API_KEY;
  const geminiPrimaryModel = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

  try {
    let rawText = '';

    if (aiBaseUrl && aiApiKey) {
      const url = `${aiBaseUrl.replace(/\/$/, '')}/chat/completions`;
      const aiRes = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${aiApiKey}`,
        },
        body: JSON.stringify({
          model: aiModel,
          messages: [{ role: 'user', content: systemPrompt }],
          temperature: 0.1,
          response_format: { type: 'json_object' },
        }),
        signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
      });

      if (aiRes.ok) {
        const aiJson = await aiRes.json();
        rawText = aiJson.choices?.[0]?.message?.content || '';
      }
    }

    if (!rawText && geminiKey) {
      const candidateModels = Array.from(new Set([geminiPrimaryModel, 'gemini-2.0-flash']));
      for (const model of candidateModels) {
        const gemRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': geminiKey,
            },
            body: JSON.stringify({
              contents: [{ parts: [{ text: systemPrompt }] }],
              generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
            }),
            signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
          }
        );
        if (gemRes.ok) {
          const gemJson = await gemRes.json();
          rawText = gemJson.candidates?.[0]?.content?.parts?.[0]?.text || '';
          if (rawText) break;
        }
      }
    }

    if (rawText) {
      const cleanJsonStr = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
      return JSON.parse(cleanJsonStr) as AiIntent;
    }
  } catch (e) {
    console.warn('AI LLM call failed, engaging fallback intent classifier:', e);
  }

  return null;
}

export async function POST(req: Request) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'AI_COMMAND', '/api/ai/command');
  if (rateLimited) return rateLimited;

  const userId = req.headers.get('x-user-id');
  if (!userId) {
    return apiError('unauthorized', 'Sesi tidak valid.', 401);
  }

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  // Bind every DB query, transaction, and audit write in Velo AI strictly to this tenant's RLS scope
  const withTransaction = <T,>(fn: (client: PoolClient) => Promise<T>) =>
    withTenantTransaction(tenantCtx, fn);
  const pool = {
    query: <R extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]) =>
      tenantQuery<R>(tenantCtx, text, values),
  };
  const logAudit = (entry: Omit<AuditLogEntry, 'tenant_id'>) =>
    writeAudit({ ...entry, tenant_id: tenantCtx.tenantId });

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return apiError('bad_request', 'Format JSON tidak valid.', 400);
  }

  const parsedBody = requestBodySchema.safeParse(rawBody);
  if (!parsedBody.success) {
    return apiError('validation_error', parsedBody.error.issues[0]?.message || 'Permintaan tidak valid.', 400);
  }

  const {
    prompt: rawPrompt,
    history,
    productId: passedProductId,
    action: passedAction,
    quantity: passedQty,
    confirmed,
    confirmationToken,
  } = parsedBody.data;

  const prompt = sanitize(rawPrompt);
  const ip = getClientIp(req);
  const ua = getUserAgent(req);
  const [todayStart, todayEnd] = wibDateRangeBounds(jakartaDate());

  try {
    // ── Path A: Server-signed confirmed execution (single-use + tenant/outlet bound) ──
    if (confirmed) {
      const verified = verifyAiConfirmationToken(confirmationToken, userId, {
        tenantId: tenantCtx.tenantId,
        outletId: tenantCtx.outletId,
      });
      if (!verified || !consumeAiConfirmationToken(verified.jti, verified.exp)) {
        return apiError(
          'invalid_confirmation',
          'Token konfirmasi tidak valid, sudah digunakan, atau sudah kedaluwarsa. Ulangi perintah Anda.',
          403
        );
      }

      const { action: verifiedAction, targetId, quantity: verifiedQty, movementType, productName, extra } = verified;

      if (verifiedAction === 'DELETE_PRODUCT_EXEC') {
        await pool.query(`UPDATE warung.products SET is_active = false, updated_at = now() WHERE id = $1`, [targetId]);
        void logAudit({
          user_id: userId,
          action: 'product_delete',
          resource_type: 'product',
          resource_id: targetId,
          ip_address: ip,
          user_agent: ua,
          status: 'success',
          metadata: { source: 'ai_command', product_name: productName },
        });
        return NextResponse.json({
          success: true,
          message: `Produk *${productName || 'tersebut'}* berhasil dinonaktifkan dan tidak akan muncul di kasir.`,
        });
      }

      if (verifiedAction === 'RESTOCK' || verifiedAction === 'REDUCE') {
        const rawQty = Number(verifiedQty || 0);
        if (!Number.isFinite(rawQty) || rawQty <= 0) {
          return apiError('bad_request', 'Jumlah stok harus positif.', 400);
        }

        const result = await withTransaction(async client => {
          const prodRes = await client.query(
            `SELECT name, stock_qty, unit, cost_price FROM warung.products WHERE id = $1 AND is_active = true FOR UPDATE`,
            [targetId]
          );
          if (!prodRes.rows.length) {
            return { ok: false as const, message: 'Produk tidak ditemukan.' };
          }
          const prod = prodRes.rows[0];
          const cur = Number(prod.stock_qty);
          const qtyDelta = verifiedAction === 'REDUCE' ? -Math.abs(rawQty) : Math.abs(rawQty);
          if (cur + qtyDelta < 0) {
            return { ok: false as const, message: `Stok tidak mencukupi. Saat ini: ${cur} ${prod.unit}.` };
          }

          const allowedTypes = ['damaged', 'expired', 'stolen'];
          const mt =
            verifiedAction === 'RESTOCK'
              ? 'restock'
              : movementType && allowedTypes.includes(movementType)
                ? movementType
                : 'adjustment';

          await client.query(`UPDATE warung.products SET stock_qty = stock_qty + $1, updated_at = now() WHERE id = $2`, [qtyDelta, targetId]);
          await client.query(
            `INSERT INTO warung.stock_movements (product_id, movement_type, qty_change, cost_price_snapshot, note, created_by)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [targetId, mt, qtyDelta, Number(prod.cost_price) || 0, `Asisten AI (dikonfirmasi): "${prompt}"`, userId]
          );

          return {
            ok: true as const,
            message: `Stok *${prod.name}* ${verifiedAction === 'RESTOCK' ? 'bertambah' : 'berkurang'} *${Math.abs(qtyDelta)} ${prod.unit}*.\nStok sekarang: *${cur + qtyDelta} ${prod.unit}*.`,
          };
        });

        if (result.ok) {
          void logAudit({
            user_id: userId,
            action: 'stock_adjust',
            resource_type: 'product',
            resource_id: targetId,
            ip_address: ip,
            user_agent: ua,
            status: 'success',
            metadata: { source: 'ai_command', action: verifiedAction, quantity: rawQty, movementType },
          });
        }
        return NextResponse.json({ success: result.ok, message: result.message });
      }

      if (verifiedAction === 'DELETE_DISCOUNT_EXEC') {
        await pool.query(`DELETE FROM warung.discounts WHERE id = $1`, [targetId]);
        void logAudit({
          user_id: userId,
          action: 'product_update',
          resource_type: 'discount',
          resource_id: targetId,
          ip_address: ip,
          user_agent: ua,
          status: 'success',
          metadata: { source: 'ai_command', operation: 'delete_discount', name: productName },
        });
        return NextResponse.json({ success: true, message: `Diskon *${productName || 'tersebut'}* berhasil dihapus.` });
      }

      if (verifiedAction === 'TOGGLE_DISCOUNT_EXEC') {
        const newStatus = Boolean(extra?.newStatus);
        await pool.query(`UPDATE warung.discounts SET is_active = $1 WHERE id = $2`, [newStatus, targetId]);
        void logAudit({
          user_id: userId,
          action: 'product_update',
          resource_type: 'discount',
          resource_id: targetId,
          ip_address: ip,
          user_agent: ua,
          status: 'success',
          metadata: { source: 'ai_command', operation: 'toggle_discount', newStatus, name: productName },
        });
        return NextResponse.json({
          success: true,
          message: `Diskon *${productName || 'tersebut'}* sekarang *${newStatus ? 'Aktif' : 'Nonaktif'}*.`,
        });
      }

      if (verifiedAction === 'ADD_DISCOUNT_EXEC' && extra) {
        await pool.query(
          `INSERT INTO warung.discounts (name, discount_type, value_type, discount_value, product_id, min_purchase_amount, is_active)
           VALUES ($1, $2, $3, $4, $5, $6, true)`,
          [
            String(extra.name),
            String(extra.discountType),
            String(extra.valueType),
            Number(extra.discountValue),
            extra.productId ? String(extra.productId) : null,
            Number(extra.minPurchase || 0),
          ]
        );
        void logAudit({
          user_id: userId,
          action: 'product_update',
          resource_type: 'discount',
          resource_id: targetId,
          ip_address: ip,
          user_agent: ua,
          status: 'success',
          metadata: { source: 'ai_command', operation: 'add_discount', name: extra.name, value: extra.discountValue },
        });
        const val = extra.valueType === 'percentage' ? `${extra.discountValue}%` : idr(Number(extra.discountValue));
        return NextResponse.json({
          success: true,
          message: `Diskon *${extra.name}* (${val}) berhasil dibuat dan diaktifkan.`,
        });
      }

      if (verifiedAction === 'SET_PRICING_TIER_EXEC' && extra) {
        const ids = Array.isArray(extra.ids) ? (extra.ids as string[]) : [];
        const tierMinQty = Number(extra.tierMinQty || 0);
        const finalTierPrice = Number(extra.finalTierPrice || 0);
        const tierName = String(extra.tierName || `Beli ${tierMinQty}`);
        const unitLabel = String(extra.unit || 'pcs');
        if (ids.length === 0 || tierMinQty <= 0 || finalTierPrice <= 0) {
          return NextResponse.json({ success: false, message: 'Data harga grosir tidak valid.' });
        }
        await withTransaction(async client => {
          await client.query(
            `INSERT INTO warung.product_pricing_tiers (product_id, min_qty, tier_price, name)
             SELECT unnest($1::uuid[]), $2, $3, $4
             ON CONFLICT (product_id, min_qty) DO UPDATE SET tier_price = EXCLUDED.tier_price, name = EXCLUDED.name`,
            [ids, tierMinQty, finalTierPrice, tierName]
          );
        });
        void logAudit({
          user_id: userId,
          action: 'product_update',
          resource_type: 'pricing_tiers_bulk',
          ip_address: ip,
          user_agent: ua,
          status: 'success',
          metadata: { source: 'ai_command', operation: 'set_pricing_tier', count: ids.length, tierMinQty, finalTierPrice },
        });
        const totalBundle = Math.round(finalTierPrice * tierMinQty);
        return NextResponse.json({
          success: true,
          message: `Harga grosir berhasil diatur untuk *${ids.length} produk*:\n• Aturan: Beli ≥${tierMinQty} ${unitLabel} = *${idr(totalBundle)}* (@${idr(Math.round(finalTierPrice))})`,
        });
      }

      if (verifiedAction === 'EDIT_PRODUCT_REORDER_EXEC' && extra) {
        const newThreshold = Number(extra.newReorderThreshold);
        if (!Number.isFinite(newThreshold) || newThreshold < 0) {
          return NextResponse.json({ success: false, message: 'Batas reorder tidak valid.' });
        }
        await pool.query(`UPDATE warung.products SET reorder_threshold = $1, updated_at = now() WHERE id = $2`, [
          newThreshold,
          targetId,
        ]);
        void logAudit({
          user_id: userId,
          action: 'product_update',
          resource_type: 'product',
          resource_id: targetId,
          ip_address: ip,
          user_agent: ua,
          status: 'success',
          metadata: { source: 'ai_command', operation: 'edit_reorder_threshold', newThreshold },
        });
        return NextResponse.json({
          success: true,
          message: `Batas reorder *${productName || 'produk'}* diubah menjadi *${newThreshold} ${String(extra.unit || 'pcs')}*.`,
        });
      }

      if (verifiedAction === 'ADD_PRODUCT_EXEC' && extra) {
        const insertedId = await withTransaction(async client => {
          const inserted = await client.query(
            `INSERT INTO warung.products (barcode, name, category, unit, cost_price, sell_price, stock_qty, reorder_threshold)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
            [
              String(extra.barcode),
              String(extra.name),
              String(extra.category || 'Lainnya'),
              String(extra.unit),
              Number(extra.costPrice || 0),
              Number(extra.sellPrice),
              Number(extra.stockQty || 0),
              5,
            ]
          );
          await logStockChange(client, inserted.rows[0].id, 0, Number(extra.stockQty || 0), userId, 'Stok awal melalui Velo');
          return inserted.rows[0].id as string;
        });

        void logAudit({
          user_id: userId,
          action: 'product_create',
          resource_type: 'product',
          resource_id: insertedId,
          ip_address: ip,
          user_agent: ua,
          status: 'success',
          metadata: { source: 'ai_command', name: extra.name },
        });

        return NextResponse.json({
          success: true,
          message: `Produk *${extra.name}* berhasil ditambahkan.\n• Satuan: *${extra.unit}* | Harga Jual: *${idr(Number(extra.sellPrice))}* | Modal: *${idr(Number(extra.costPrice || 0))}*\n• Stok Awal: *${Number(extra.stockQty || 0)} ${extra.unit}*`,
        });
      }

      if (verifiedAction === 'EDIT_PRODUCT_PRICE_EXEC' && extra) {
        const newSell = Number(extra.newSellPrice || 0);
        const newCost = Number(extra.newCostPrice || 0);
        const updates: string[] = ['updated_at = now()'];
        const vals: unknown[] = [];
        if (newSell > 0) {
          vals.push(newSell);
          updates.push(`sell_price = $${vals.length}`);
        }
        if (newCost > 0) {
          vals.push(newCost);
          updates.push(`cost_price = $${vals.length}`);
        }
        vals.push(targetId);

        await withTransaction(async client => {
          await client.query(`SELECT set_config('app.price_change_source', 'ai_command', true)`);
          await client.query(`UPDATE warung.products SET ${updates.join(', ')} WHERE id = $${vals.length}`, vals);
        });

        void logAudit({
          user_id: userId,
          action: 'product_update',
          resource_type: 'product',
          resource_id: targetId,
          ip_address: ip,
          user_agent: ua,
          status: 'success',
          metadata: { source: 'ai_command', newSell, newCost },
        });

        const changes: string[] = [];
        if (newSell > 0) changes.push(`Harga Jual: *${idr(newSell)}*`);
        if (newCost > 0) changes.push(`Modal: *${idr(newCost)}*`);
        return NextResponse.json({
          success: true,
          message: `Harga *${productName || 'produk'}* berhasil diperbarui.\n${changes.join('\n')}`,
        });
      }

      if (verifiedAction === 'BULK_EDIT_PRICE_EXEC' && extra) {
        const ids = Array.isArray(extra.ids) ? (extra.ids as string[]) : [];
        const newSell = Number(extra.newSellPrice || 0);
        const newCost = Number(extra.newCostPrice || 0);
        const tierMinQty = Number(extra.tierMinQty || 0);
        const finalTierPrice = Number(extra.finalTierPrice || 0);
        const tierName = extra.tierName ? String(extra.tierName) : `Beli ${tierMinQty}`;

        if (ids.length === 0) {
          return NextResponse.json({ success: false, message: 'Tidak ada produk target untuk diperbarui.' });
        }

        const updatedRows = await withTransaction(async client => {
          await client.query(`SELECT set_config('app.price_change_source', 'ai_command', true)`);
          const setClauses: string[] = ['updated_at = now()'];
          const updateVals: unknown[] = [];
          if (newSell > 0) {
            updateVals.push(newSell);
            setClauses.push(`sell_price = $${updateVals.length}`);
          }
          if (newCost > 0) {
            updateVals.push(newCost);
            setClauses.push(`cost_price = $${updateVals.length}`);
          }
          updateVals.push(ids);
          const updated = await client.query(
            `UPDATE warung.products SET ${setClauses.join(', ')} WHERE id = ANY($${updateVals.length}::uuid[]) RETURNING id, name`,
            updateVals
          );

          if (tierMinQty > 0 && finalTierPrice > 0) {
            await client.query(
              `INSERT INTO warung.product_pricing_tiers (product_id, min_qty, tier_price, name)
               SELECT unnest($1::uuid[]), $2, $3, $4
               ON CONFLICT (product_id, min_qty) DO UPDATE SET tier_price = EXCLUDED.tier_price, name = EXCLUDED.name`,
              [ids, tierMinQty, finalTierPrice, tierName]
            );
          }

          return updated.rows as Array<{ id: string; name: string }>;
        });

        void logAudit({
          user_id: userId,
          action: 'product_update',
          resource_type: 'products_bulk',
          ip_address: ip,
          user_agent: ua,
          status: 'success',
          metadata: { source: 'ai_command', count: updatedRows.length, newSell, newCost },
        });

        const samples = updatedRows.slice(0, 5).map(x => x.name).join(', ');
        const extraTxt = updatedRows.length > 5 ? ` dan ${updatedRows.length - 5} lainnya` : '';
        return NextResponse.json({
          success: true,
          message: `Berhasil memperbarui harga *${updatedRows.length} produk* (${samples}${extraTxt}).`,
        });
      }

      return apiError('bad_request', 'Aksi konfirmasi tidak dikenali.', 400);
    }

    // ── Path B: Clarification-selected product -> signed confirmation ───────
    if (passedProductId && passedAction && passedQty && !confirmed) {
      const validProdId = parseUuidParam(passedProductId);
      if (!validProdId || !['RESTOCK', 'REDUCE'].includes(passedAction) || passedQty <= 0) {
        return apiError('bad_request', 'Parameter klarifikasi tidak valid.', 400);
      }

      const prodRes = await pool.query(
        `SELECT id, name, stock_qty, unit FROM warung.products WHERE id = $1 AND is_active = true`,
        [validProdId]
      );
      if (!prodRes.rows.length) {
        return NextResponse.json({ success: false, message: 'Produk tidak ditemukan.' });
      }
      const prod = prodRes.rows[0];
      const verb = passedAction === 'RESTOCK' ? 'menambah' : 'mengurangi';
      const movementType = passedAction === 'RESTOCK' ? 'restock' : 'adjustment';
      const token = signAiConfirmationToken({
        userId,
        tenantId: tenantCtx.tenantId,
        outletId: tenantCtx.outletId,
        action: passedAction,
        targetId: prod.id,
        productName: prod.name,
        quantity: passedQty,
        movementType,
      });

      return NextResponse.json({
        success: false,
        need_confirmation: true,
        message: `Konfirmasi: *${verb}* stok *${prod.name}* sebanyak *${passedQty} ${prod.unit}*?\n(Stok saat ini: ${prod.stock_qty} ${prod.unit})`,
        confirmation_data: {
          action: passedAction,
          productId: prod.id,
          productName: prod.name,
          quantity: passedQty,
          unit: prod.unit,
          prompt,
          movementType,
          confirmationToken: token,
        },
      });
    }

    // ── Path C: AI classification (NO DB connection held during LLM fetch!) ──
    const storeSettings = await getStoreSettings(tenantCtx);
    const storeName = storeSettings.store_name;

    const historyBlock = history
      .slice(-6)
      .map(h => `[${h.role === 'user' ? 'Owner' : 'Asisten'}]: ${sanitize(h.text)}`)
      .join('\n');

    const systemPrompt = `Kamu adalah *Velo* — Asisten AI resmi Fahinex POS untuk ${storeName}. Nama kamu adalah Velo.
Kamu dilatih khusus untuk membantu Owner mengelola seluruh operasional POS toko.
Jika owner menanyakan nama kamu, jawab: "Saya Velo, asisten AI Fahinex POS untuk ${storeName}."

${historyBlock ? `KONTEKS PERCAKAPAN TERAKHIR:\n${historyBlock}\n\n` : ''}PESAN OWNER: "${prompt}"

Tentukan action yang paling tepat berdasarkan pesan owner. Pilih SATU action:

=== STOK ===
1. RESTOCK — tambah stok produk
2. REDUCE — kurangi stok (rusak/hilang/expired/shrinkage)

=== PRODUK ===
3. INQUIRY_PRODUCT — info stok/harga produk spesifik atau daftar semua
4. INQUIRY_LOW_STOCK — stok kritis / hampir habis
5. INQUIRY_EXPIRY — produk mendekati kadaluarsa
6. INQUIRY_CONSIGNMENT — daftar produk konsinyasi
7. INQUIRY_STOCK_HISTORY — riwayat mutasi stok produk tertentu
8. ADD_PRODUCT — tambah produk baru
9. EDIT_PRODUCT_PRICE — ubah harga jual/modal produk tunggal
10. BULK_EDIT_PRICE — ubah harga banyak produk sekaligus berdasarkan kata kunci/kategori dan harga lama
11. SET_PRICING_TIER — atur harga grosir/tier bertingkat
12. EDIT_PRODUCT_REORDER — ubah batas reorder/minimum stok produk
13. DELETE_PRODUCT — hapus/nonaktifkan produk

=== PENJUALAN & KEUANGAN ===
14. INQUIRY_SALES — ringkasan penjualan hari ini
15. INQUIRY_SALES_BREAKDOWN — rincian per metode bayar (cash/qris/split/transfer)
16. INQUIRY_PROFIT — profit/margin hari ini
17. INQUIRY_TOP_PRODUCTS — produk terlaris hari ini
18. INQUIRY_SESSION — info sesi kasir aktif sekarang maupun jam tutup/riwayat shift terakhir

=== DISKON & PROMO ===
19. INQUIRY_DISCOUNTS — lihat semua diskon/promo yang ada
20. ADD_DISCOUNT — buat diskon/promo baru
21. TOGGLE_DISCOUNT — aktifkan/nonaktifkan diskon
22. DELETE_DISCOUNT — hapus diskon

=== UMUM ===
23. HELP — penjelasan kemampuan asisten
24. GREET — sapaan ringan
25. UNKNOWN — topik sama sekali di luar POS/warung

Kembalikan HANYA JSON (tanpa markdown, tanpa komentar):
{
  "action": "<action dari daftar di atas>",
  "product_query": "<kata kunci nama/barcode produk, kosong jika tidak ada>",
  "quantity": 0,
  "reason": "<damaged|expired|stolen|loss|kosong>",
  "payment_filter": "<cash|qris|split|transfer|kosong>",
  "new_sell_price": 0,
  "new_cost_price": 0,
  "new_reorder_threshold": -1,
  "barcode": "",
  "unit": "",
  "category": "",
  "discount_name": "",
  "discount_type": "<global|product|kosong>",
  "discount_value_type": "<fixed|percentage|kosong>",
  "discount_value": 0,
  "discount_min_purchase": 0,
  "toggle_active": null,
  "filter_old_price": 0,
  "tier_min_qty": 0,
  "tier_price": 0,
  "tier_name": "",
  "direct_response": ""
}`;

    const hasAiConfig = Boolean((process.env.AI_BASE_URL && process.env.AI_API_KEY) || process.env.GEMINI_API_KEY);
    const p = (hasAiConfig ? await classifyWithLlm(systemPrompt) : null) ?? fallbackIntentClassifier(prompt, storeName);

    const {
      action,
      product_query,
      quantity,
      reason,
      payment_filter,
      direct_response,
      new_sell_price,
      new_cost_price,
      new_reorder_threshold,
      barcode,
      unit,
      category,
      discount_name,
      discount_type,
      discount_value_type,
      discount_value,
      discount_min_purchase,
      toggle_active,
      filter_old_price,
      tier_min_qty,
      tier_price,
      tier_name,
    } = p;

    if (['UNKNOWN', 'HELP', 'GREET'].includes(action)) {
      return NextResponse.json({
        success: action !== 'UNKNOWN',
        message: direct_response || `Maaf, saya hanya membantu hal-hal seputar operasional Fahinex POS (${storeName}).`,
      });
    }

    // ── Read-only inquiries (pool.query auto-releases immediately) ────────────
    if (action === 'INQUIRY_LOW_STOCK') {
      const r = await pool.query(
        `SELECT name, stock_qty, reorder_threshold, unit FROM warung.products
         WHERE is_active = true AND stock_qty <= reorder_threshold ORDER BY stock_qty ASC LIMIT 20`
      );
      if (!r.rows.length) return NextResponse.json({ success: true, message: 'Semua stok masih aman, tidak ada yang kritis.' });
      const lines = r.rows.map(x => `• *${x.name}*: ${x.stock_qty} ${x.unit} (batas reorder: ${x.reorder_threshold} ${x.unit})`);
      return NextResponse.json({ success: true, message: `Produk stok kritis:\n\n${lines.join('\n')}` });
    }

    if (action === 'INQUIRY_EXPIRY') {
      const r = await pool.query(
        `SELECT name, stock_qty, unit, nearest_expiry_date FROM warung.products
         WHERE is_active = true AND nearest_expiry_date IS NOT NULL
           AND nearest_expiry_date <= CURRENT_DATE + INTERVAL '30 days'
         ORDER BY nearest_expiry_date ASC LIMIT 20`
      );
      if (!r.rows.length) return NextResponse.json({ success: true, message: 'Tidak ada produk kadaluarsa dalam 30 hari ke depan.' });
      const lines = r.rows.map(x => `• *${x.name}*: exp. *${fmtDate(x.nearest_expiry_date)}* (stok: ${x.stock_qty} ${x.unit})`);
      return NextResponse.json({ success: true, message: `Produk mendekati kadaluarsa (≤30 hari):\n\n${lines.join('\n')}` });
    }

    if (action === 'INQUIRY_SALES') {
      const r = await pool.query(
        `SELECT COUNT(*) FILTER (WHERE status='completed') as trx,
                COALESCE(SUM(total_amount) FILTER (WHERE status='completed'), 0) as omset,
                COALESCE(SUM(discount) FILTER (WHERE status='completed'), 0) as diskon,
                COUNT(*) FILTER (WHERE status='voided') as voided
         FROM warung.sales
         WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz`,
        [todayStart, todayEnd]
      );
      const d = r.rows[0];
      return NextResponse.json({
        success: true,
        message: `*Penjualan Hari Ini*\n\n• Transaksi: *${d.trx} transaksi*\n• Omset: *${idr(Number(d.omset))}*\n• Diskon: *${idr(Number(d.diskon))}*\n• Void: *${d.voided} transaksi*`,
      });
    }

    if (action === 'INQUIRY_SALES_BREAKDOWN') {
      const r = await pool.query(
        `SELECT
           COALESCE(SUM(CASE WHEN payment_method='cash' THEN total_amount WHEN payment_method='split' THEN split_cash_amount ELSE 0 END),0) as cash_t,
           COALESCE(SUM(CASE WHEN payment_method='qris' THEN total_amount WHEN payment_method='split' THEN split_qris_amount ELSE 0 END),0) as qris_t,
           COALESCE(SUM(CASE WHEN payment_method='transfer' THEN total_amount ELSE 0 END),0) as tf_t,
           COUNT(*) FILTER (WHERE payment_method='cash') as cash_n,
           COUNT(*) FILTER (WHERE payment_method='qris') as qris_n,
           COUNT(*) FILTER (WHERE payment_method='split') as split_n,
           COUNT(*) FILTER (WHERE payment_method='transfer') as tf_n
         FROM warung.sales
         WHERE status='completed' AND created_at >= $1::timestamptz AND created_at < $2::timestamptz`,
        [todayStart, todayEnd]
      );
      const d = r.rows[0];
      const all = [
        `Cash: *${idr(Number(d.cash_t))}* (${d.cash_n} trx)`,
        `QRIS: *${idr(Number(d.qris_t))}* (${d.qris_n} trx)`,
        `Split: *${d.split_n} trx*`,
        `Transfer: *${idr(Number(d.tf_t))}* (${d.tf_n} trx)`,
      ];
      const filterMap: Record<string, string> = { cash: all[0], qris: all[1], split: all[2], transfer: all[3] };
      const msg =
        payment_filter && filterMap[payment_filter]
          ? `Hari ini — ${filterMap[payment_filter]}`
          : `*Rincian Metode Bayar Hari Ini*\n\n${all.join('\n')}`;
      return NextResponse.json({ success: true, message: msg });
    }

    if (action === 'INQUIRY_PROFIT') {
      const r = await pool.query(
        `SELECT COALESCE(SUM(si.subtotal - (COALESCE(si.consignment_cost_snapshot, (SELECT cl.cost_share FROM warung.consignment_ledger cl WHERE cl.sale_item_id=si.id LIMIT 1), si.cost_price_snapshot) * si.qty)), 0)
           - COALESCE((SELECT SUM(discount) FROM warung.sales WHERE status = 'completed' AND created_at >= $1::timestamptz AND created_at < $2::timestamptz), 0) as margin
         FROM warung.sales s
         JOIN warung.sale_items si ON si.sale_id = s.id
         WHERE s.status = 'completed' AND s.created_at >= $1::timestamptz AND s.created_at < $2::timestamptz`,
        [todayStart, todayEnd]
      );
      return NextResponse.json({
        success: true,
        message: `*Estimasi Profit Hari Ini*\n\nGross Margin: *${idr(Number(r.rows[0].margin))}*\n\n_(Belum termasuk biaya operasional & pajak)_`,
      });
    }

    if (action === 'INQUIRY_TOP_PRODUCTS') {
      const r = await pool.query(
        `SELECT COALESCE(p.name, si.custom_name, 'Item Manual') as name, SUM(si.qty) as sold, SUM(si.subtotal) as rev
         FROM warung.sale_items si
         LEFT JOIN warung.products p ON p.id = si.product_id
         JOIN warung.sales s ON s.id = si.sale_id
         WHERE s.status='completed' AND s.created_at >= $1::timestamptz AND s.created_at < $2::timestamptz
         GROUP BY COALESCE(p.name, si.custom_name, 'Item Manual') ORDER BY sold DESC LIMIT 10`,
        [todayStart, todayEnd]
      );
      if (!r.rows.length) return NextResponse.json({ success: true, message: 'Belum ada penjualan hari ini.' });
      const lines = r.rows.map((x, i) => `${i + 1}. *${x.name}*: terjual *${x.sold}* — *${idr(Number(x.rev))}*`);
      return NextResponse.json({ success: true, message: `*Produk Terlaris Hari Ini*\n\n${lines.join('\n')}` });
    }

    if (action === 'INQUIRY_SESSION') {
      const [activeRes, closedRes] = await Promise.all([
        pool.query<ActiveShiftRecord>(
          `SELECT cs.opened_at, cs.starting_cash, cs.total_cash_sales, cs.total_qris_sales, u.full_name
           FROM warung.cashier_sessions cs
           JOIN core.users u ON u.id = cs.cashier_id
           WHERE cs.status = 'open'
           ORDER BY cs.opened_at DESC
           LIMIT 1`
        ),
        pool.query<ClosedShiftRecord>(
          `SELECT cs.opened_at, cs.closed_at, cs.starting_cash, cs.expected_cash, cs.actual_cash,
                  cs.cash_difference, cs.total_cash_sales, cs.total_qris_sales, cs.notes, u.full_name
           FROM warung.cashier_sessions cs
           JOIN core.users u ON u.id = cs.cashier_id
           WHERE cs.status = 'closed' AND cs.closed_at IS NOT NULL
           ORDER BY cs.closed_at DESC
           LIMIT 1`
        ),
      ]);

      const message = formatSessionInquiryReply({
        activeSession: activeRes.rows[0] ?? null,
        lastClosedSession: closedRes.rows[0] ?? null,
        prompt: String(prompt ?? ''),
      });
      return NextResponse.json({ success: true, message });
    }

    if (action === 'INQUIRY_CONSIGNMENT') {
      const r = await pool.query(
        `SELECT name, stock_qty, unit, consignment_supplier_name, sell_price
         FROM warung.products WHERE is_active=true AND is_consignment=true ORDER BY name ASC LIMIT 50`
      );
      if (!r.rows.length) return NextResponse.json({ success: true, message: 'Tidak ada produk konsinyasi terdaftar.' });
      const lines = r.rows.map(
        x => `• *${x.name}* — Stok: ${x.stock_qty} ${x.unit}, Harga: ${idr(Number(x.sell_price))}, Supplier: *${x.consignment_supplier_name || '-'}*`
      );
      return NextResponse.json({ success: true, message: `*Produk Konsinyasi*\n\n${lines.join('\n')}` });
    }

    if (action === 'INQUIRY_STOCK_HISTORY') {
      if (!product_query) return NextResponse.json({ success: false, message: 'Sebutkan nama produk.' });
      const r = await pool.query(
        `SELECT sm.movement_type, sm.qty_change, sm.created_at, u.full_name
         FROM warung.stock_movements sm
         JOIN warung.products pr ON pr.id = sm.product_id
         LEFT JOIN core.users u ON u.id = sm.created_by
         WHERE pr.name ILIKE $1 ESCAPE '\\' AND pr.is_active = true
         ORDER BY sm.created_at DESC LIMIT 10`,
        [`%${escapeLikePattern(product_query)}%`]
      );
      if (!r.rows.length) return NextResponse.json({ success: false, message: `Tidak ada riwayat stok untuk "${product_query}".` });
      const lines = r.rows.map(x => {
        const sign = Number(x.qty_change) > 0 ? '+' : '';
        const d = new Date(x.created_at).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
        return `• [${d}] *${x.movement_type}*: ${sign}${x.qty_change}${x.full_name ? ` — ${x.full_name}` : ''}`;
      });
      return NextResponse.json({ success: true, message: `*Riwayat Stok — ${product_query}*\n\n${lines.join('\n')}` });
    }

    if (action === 'INQUIRY_PRODUCT') {
      if (p.count_only || (!product_query && /\b(berapa|total|jumlah|ada berapa|banyak|count)\b/.test(prompt.toLowerCase()))) {
        const r = await pool.query(
          `SELECT
             COUNT(*) FILTER (WHERE is_active = true) as total_aktif,
             COUNT(*) FILTER (WHERE is_active = true AND stock_qty <= reorder_threshold) as kritis,
             COUNT(*) FILTER (WHERE is_active = true AND nearest_expiry_date IS NOT NULL AND nearest_expiry_date <= CURRENT_DATE + INTERVAL '30 days') as mau_exp,
             COUNT(*) FILTER (WHERE is_active = false) as nonaktif
           FROM warung.products`
        );
        const d = r.rows[0];
        return NextResponse.json({
          success: true,
          message: `*Ringkasan Produk*\n\n• Total produk aktif: *${d.total_aktif} SKU*\n• Stok kritis: *${d.kritis} produk*\n• Mendekati kadaluarsa (≤30 hari): *${d.mau_exp} produk*\n• Produk nonaktif: *${d.nonaktif} produk*`,
        });
      }

      if (product_query) {
        const r = await pool.query(
          `SELECT name, stock_qty, sell_price, cost_price, unit, is_consignment, nearest_expiry_date
           FROM warung.products WHERE (name ILIKE $1 ESCAPE '\\' OR barcode=$2 OR sku=$2) AND is_active=true LIMIT 20`,
          [`%${escapeLikePattern(product_query)}%`, product_query]
        );
        if (!r.rows.length) return NextResponse.json({ success: false, message: `Produk "${product_query}" tidak ditemukan.` });
        const lines = r.rows.map(x => {
          let info = `• *${x.name}*\n  Stok: *${x.stock_qty} ${x.unit}* | Jual: *${idr(Number(x.sell_price))}* | Modal: *${idr(Number(x.cost_price))}*`;
          if (x.is_consignment) info += ' | Konsinyasi';
          if (x.nearest_expiry_date) info += ` | Exp: *${fmtDate(x.nearest_expiry_date)}*`;
          return info;
        });
        return NextResponse.json({ success: true, message: `Informasi Produk:\n\n${lines.join('\n\n')}` });
      }

      const { listRes, countRes } = await withTenantRead(tenantCtx, async client => {
        const listRes = await client.query(
          `SELECT name, stock_qty, sell_price, unit FROM warung.products WHERE is_active=true ORDER BY name ASC LIMIT 30`
        );
        const countRes = await client.query(`SELECT COUNT(*) as total FROM warung.products WHERE is_active=true`);
        return { listRes, countRes };
      });
      if (!listRes.rows.length) return NextResponse.json({ success: true, message: 'Belum ada produk terdaftar.' });
      const total = Number(countRes.rows[0].total);
      const lines = listRes.rows.map(x => `• *${x.name}* — ${x.stock_qty} ${x.unit} | ${idr(Number(x.sell_price))}`);
      const suffix = total > 30 ? `\n\n_... dan ${total - 30} produk lainnya. Total: *${total} SKU aktif*._` : `\n\nTotal: *${total} SKU aktif*.`;
      return NextResponse.json({ success: true, message: `Daftar Produk:\n\n${lines.join('\n')}${suffix}` });
    }

    if (action === 'INQUIRY_DISCOUNTS') {
      const r = await pool.query<{
        name: string;
        value_type: string;
        discount_value: number;
        discount_type: string;
        product_name: string;
        is_active: boolean;
        min_purchase_amount: number;
      }>(
        `SELECT d.name, d.discount_type, d.value_type, d.discount_value, d.is_active, d.min_purchase_amount, p.name as product_name
         FROM warung.discounts d LEFT JOIN warung.products p ON p.id = d.product_id
         ORDER BY d.is_active DESC, d.created_at DESC LIMIT 30`
      );
      if (!r.rows.length) return NextResponse.json({ success: true, message: 'Belum ada diskon/promo yang dibuat.' });
      const lines = r.rows.map(d => {
          const val = d.value_type === 'percentage' ? `${d.discount_value}%` : idr(Number(d.discount_value));
          const scope = d.discount_type === 'product' ? ` (Produk: ${d.product_name})` : '';
          const status = d.is_active ? '[Aktif]' : '[Nonaktif]';
          const min = Number(d.min_purchase_amount) > 0 ? ` | Min. beli: ${idr(Number(d.min_purchase_amount))}` : '';
          return `${status} *${d.name}*: ${val}${scope}${min}`;
        }
      );
      return NextResponse.json({ success: true, message: `*Daftar Diskon/Promo*\n\n${lines.join('\n')}` });
    }

    // ── Sensitive / Destructive mutations -> ALWAYS require server-signed confirmation ──
    if (action === 'ADD_PRODUCT') {
      if (!product_query || !unit || !new_sell_price) {
        return NextResponse.json({
          success: false,
          message: 'Untuk menambah produk, sebutkan: nama produk, satuan, dan harga jual.',
        });
      }
      const barcodeVal = barcode || `MANUAL-${Date.now()}`;
      const existRes = await pool.query(`SELECT id FROM warung.products WHERE barcode = $1`, [barcodeVal]);
      if (existRes.rows.length > 0) {
        return NextResponse.json({ success: false, message: `Barcode *${barcodeVal}* sudah terdaftar.` });
      }
      const validated = productFields.parse({
        barcode: barcodeVal,
        name: product_query.trim(),
        category: category || 'Lainnya',
        unit,
        cost_price: Number(new_cost_price) || 0,
        sell_price: Number(new_sell_price),
        stock_qty: Number(quantity) || 0,
        reorder_threshold: 5,
      });
      const token = signAiConfirmationToken({
        userId,
        tenantId: tenantCtx.tenantId,
        outletId: tenantCtx.outletId,
        action: 'ADD_PRODUCT_EXEC',
        targetId: barcodeVal,
        productName: validated.name,
        quantity: validated.stock_qty,
        extra: {
          barcode: validated.barcode,
          name: validated.name,
          category: validated.category,
          unit: validated.unit,
          costPrice: validated.cost_price,
          sellPrice: validated.sell_price,
          stockQty: validated.stock_qty,
        },
      });
      return NextResponse.json({
        success: false,
        need_confirmation: true,
        message: `Konfirmasi tambah produk baru *${validated.name}*?\n• Satuan: *${validated.unit}* | Jual: *${idr(validated.sell_price)}* | Modal: *${idr(validated.cost_price)}* | Stok awal: *${validated.stock_qty}*`,
        confirmation_data: {
          action: 'ADD_PRODUCT_EXEC',
          productId: barcodeVal,
          productName: validated.name,
          quantity: validated.stock_qty,
          unit: validated.unit,
          prompt,
          confirmationToken: token,
        },
      });
    }

    if (action === 'EDIT_PRODUCT_PRICE') {
      if (!product_query) return NextResponse.json({ success: false, message: 'Sebutkan nama produk yang ingin diubah harganya.' });
      if (!new_sell_price && !new_cost_price) return NextResponse.json({ success: false, message: 'Sebutkan harga baru.' });
      const r = await pool.query(
        `SELECT id, name, sell_price, cost_price, unit FROM warung.products WHERE name ILIKE $1 ESCAPE '\\' AND is_active=true LIMIT 10`,
        [`%${escapeLikePattern(product_query)}%`]
      );
      if (!r.rows.length) return NextResponse.json({ success: false, message: `Produk "${product_query}" tidak ditemukan.` });
      if (r.rows.length > 1) {
        return NextResponse.json({
          success: false,
          message: `Ditemukan ${r.rows.length} produk: ${r.rows.map(x => String(x.name)).join(', ')}. Sebutkan nama lebih spesifik.`,
        });
      }
      const prod = r.rows[0];
      const sellVal = Number(new_sell_price) > 0 ? Number(new_sell_price) : 0;
      const costVal = Number(new_cost_price) > 0 ? Number(new_cost_price) : 0;
      const token = signAiConfirmationToken({
        userId,
        tenantId: tenantCtx.tenantId,
        outletId: tenantCtx.outletId,
        action: 'EDIT_PRODUCT_PRICE_EXEC',
        targetId: prod.id,
        productName: prod.name,
        extra: { newSellPrice: sellVal, newCostPrice: costVal },
      });
      const details: string[] = [];
      if (sellVal > 0) details.push(`Harga Jual: *${idr(Number(prod.sell_price))}* -> *${idr(sellVal)}*`);
      if (costVal > 0) details.push(`Modal: *${idr(Number(prod.cost_price))}* -> *${idr(costVal)}*`);
      return NextResponse.json({
        success: false,
        need_confirmation: true,
        message: `Konfirmasi ubah harga *${prod.name}*?\n${details.join('\n')}`,
        confirmation_data: {
          action: 'EDIT_PRODUCT_PRICE_EXEC',
          productId: prod.id,
          productName: prod.name,
          quantity: sellVal || costVal,
          unit: 'Rp',
          prompt,
          confirmationToken: token,
        },
      });
    }

    if (action === 'BULK_EDIT_PRICE') {
      if (!product_query) return NextResponse.json({ success: false, message: 'Sebutkan kategori atau nama produk yang ingin diubah harganya.' });
      if (!new_sell_price && !new_cost_price) return NextResponse.json({ success: false, message: 'Sebutkan harga baru yang diinginkan.' });

      let whereClause = `is_active = true AND (name ILIKE $1 ESCAPE '\\' OR category ILIKE $1 ESCAPE '\\')`;
      const filterVals: unknown[] = [`%${escapeLikePattern(product_query)}%`];
      if (filter_old_price && Number(filter_old_price) > 0) {
        filterVals.push(Number(filter_old_price));
        whereClause += ` AND sell_price = $${filterVals.length}`;
      }

      const matchRes = await pool.query<{ id: string; name: string; sell_price: string | number }>(
        `SELECT id, name, sell_price FROM warung.products WHERE ${whereClause} ORDER BY name ASC LIMIT 200`,
        filterVals
      );
      if (!matchRes.rows.length) {
        return NextResponse.json({
          success: false,
          message: `Tidak ditemukan produk "${product_query}"${filter_old_price ? ` dengan harga ${idr(Number(filter_old_price))}` : ''}.`,
        });
      }

      let finalTierPrice = Number(tier_price || 0);
      if (Number(tier_min_qty) > 1 && new_sell_price && finalTierPrice > Number(new_sell_price)) {
        finalTierPrice = Math.round((finalTierPrice / Number(tier_min_qty)) * 100) / 100;
      }

      const ids = matchRes.rows.map((row: { id: string }) => row.id);
      const token = signAiConfirmationToken({
        userId,
        tenantId: tenantCtx.tenantId,
        outletId: tenantCtx.outletId,
        action: 'BULK_EDIT_PRICE_EXEC',
        targetId: `bulk:${ids.length}`,
        productName: product_query,
        quantity: ids.length,
        extra: {
          ids,
          newSellPrice: Number(new_sell_price || 0),
          newCostPrice: Number(new_cost_price || 0),
          tierMinQty: Number(tier_min_qty || 0),
          finalTierPrice,
          tierName: tier_name?.trim() || (tier_min_qty ? `Beli ${tier_min_qty}` : undefined),
        },
      });
      const samples = matchRes.rows.slice(0, 5).map((x: { name: string }) => x.name).join(', ');
      return NextResponse.json({
        success: false,
        need_confirmation: true,
        message: `Konfirmasi ubah harga massal untuk *${ids.length} produk* (${samples}${ids.length > 5 ? ', ...' : ''}) ke *${idr(Number(new_sell_price || new_cost_price))}*?`,
        confirmation_data: {
          action: 'BULK_EDIT_PRICE_EXEC',
          productId: `bulk:${ids.length}`,
          productName: product_query,
          quantity: ids.length,
          unit: 'produk',
          prompt,
          confirmationToken: token,
        },
      });
    }

    if (action === 'SET_PRICING_TIER') {
      if (!product_query) return NextResponse.json({ success: false, message: 'Sebutkan nama produk untuk harga grosir.' });
      if (!tier_min_qty || Number(tier_min_qty) <= 0 || !tier_price || Number(tier_price) <= 0) {
        return NextResponse.json({ success: false, message: 'Sebutkan jumlah minimal dan harganya.' });
      }

      const matchRes = await pool.query<{ id: string; name: string; sell_price: string | number; unit: string }>(
        `SELECT id, name, sell_price, unit FROM warung.products WHERE name ILIKE $1 ESCAPE '\\' AND is_active=true LIMIT 50`,
        [`%${escapeLikePattern(product_query)}%`]
      );
      if (!matchRes.rows.length) return NextResponse.json({ success: false, message: `Produk "${product_query}" tidak ditemukan.` });

      let finalTierPrice = Number(tier_price);
      const avgSellPrice =
        matchRes.rows.reduce((sum: number, r: { sell_price: string | number }) => sum + Number(r.sell_price), 0) /
        matchRes.rows.length;
      if (Number(tier_min_qty) > 1 && finalTierPrice > avgSellPrice) {
        finalTierPrice = Math.round((finalTierPrice / Number(tier_min_qty)) * 100) / 100;
      }

      const ids = matchRes.rows.map((r: { id: string }) => r.id);
      const tName = tier_name?.trim() || `Beli ${tier_min_qty}`;
      const totalBundle = Math.round(finalTierPrice * Number(tier_min_qty));
      const names = matchRes.rows.slice(0, 5).map((x: { name: string }) => x.name).join(', ');
      const token = signAiConfirmationToken({
        userId,
        tenantId: tenantCtx.tenantId,
        outletId: tenantCtx.outletId,
        action: 'SET_PRICING_TIER_EXEC',
        targetId: `tiers:${ids.length}`,
        productName: product_query,
        quantity: ids.length,
        extra: {
          ids,
          tierMinQty: Number(tier_min_qty),
          finalTierPrice,
          tierName: tName,
          unit: matchRes.rows[0].unit,
        },
      });
      return NextResponse.json({
        success: false,
        need_confirmation: true,
        message: `Konfirmasi atur harga grosir untuk *${matchRes.rows.length} produk* (${names}${matchRes.rows.length > 5 ? ', ...' : ''})?\n• Beli ≥${tier_min_qty} ${matchRes.rows[0].unit} = *${idr(totalBundle)}* (@${idr(Math.round(finalTierPrice))})`,
        confirmation_data: {
          action: 'SET_PRICING_TIER_EXEC',
          productId: `tiers:${ids.length}`,
          productName: product_query,
          quantity: ids.length,
          unit: 'produk',
          prompt,
          confirmationToken: token,
        },
      });
    }

    if (action === 'EDIT_PRODUCT_REORDER') {
      if (!product_query) return NextResponse.json({ success: false, message: 'Sebutkan nama produk.' });
      if (new_reorder_threshold === undefined || Number(new_reorder_threshold) < 0) {
        return NextResponse.json({ success: false, message: 'Sebutkan batas reorder baru.' });
      }
      const r = await pool.query(
        `SELECT id, name, unit, reorder_threshold FROM warung.products WHERE name ILIKE $1 ESCAPE '\\' AND is_active=true LIMIT 1`,
        [`%${escapeLikePattern(product_query)}%`]
      );
      if (!r.rows.length) return NextResponse.json({ success: false, message: `Produk "${product_query}" tidak ditemukan.` });
      const prod = r.rows[0];
      const token = signAiConfirmationToken({
        userId,
        tenantId: tenantCtx.tenantId,
        outletId: tenantCtx.outletId,
        action: 'EDIT_PRODUCT_REORDER_EXEC',
        targetId: prod.id,
        productName: prod.name,
        quantity: Number(new_reorder_threshold),
        extra: { newReorderThreshold: Number(new_reorder_threshold), unit: prod.unit },
      });
      return NextResponse.json({
        success: false,
        need_confirmation: true,
        message: `Konfirmasi ubah batas reorder *${prod.name}* dari *${prod.reorder_threshold}* menjadi *${new_reorder_threshold} ${prod.unit}*?`,
        confirmation_data: {
          action: 'EDIT_PRODUCT_REORDER_EXEC',
          productId: prod.id,
          productName: prod.name,
          quantity: Number(new_reorder_threshold),
          unit: prod.unit,
          prompt,
          confirmationToken: token,
        },
      });
    }

    if (action === 'DELETE_PRODUCT') {
      if (!product_query) return NextResponse.json({ success: false, message: 'Sebutkan nama produk yang ingin dihapus.' });
      const r = await pool.query(
        `SELECT id, name FROM warung.products WHERE name ILIKE $1 ESCAPE '\\' AND is_active=true LIMIT 1`,
        [`%${escapeLikePattern(product_query)}%`]
      );
      if (!r.rows.length) return NextResponse.json({ success: false, message: `Produk "${product_query}" tidak ditemukan.` });
      const prod = r.rows[0];
      const token = signAiConfirmationToken({
        userId,
        tenantId: tenantCtx.tenantId,
        outletId: tenantCtx.outletId,
        action: 'DELETE_PRODUCT_EXEC',
        targetId: prod.id,
        productName: prod.name,
      });
      return NextResponse.json({
        success: false,
        need_confirmation: true,
        message: `Yakin ingin menonaktifkan produk *${prod.name}*?\nProduk tidak akan bisa dijual lagi.`,
        confirmation_data: {
          action: 'DELETE_PRODUCT_EXEC',
          productId: prod.id,
          productName: prod.name,
          quantity: 0,
          unit: '',
          prompt,
          confirmationToken: token,
        },
      });
    }

    if (action === 'ADD_DISCOUNT') {
      if (!discount_name || !discount_value || !discount_value_type) {
        return NextResponse.json({
          success: false,
          message: 'Contoh: "buat promo Diskon Weekend 10% untuk semua produk".',
        });
      }
      if (discount_value_type === 'percentage' && (Number(discount_value) <= 0 || Number(discount_value) > 100)) {
        return NextResponse.json({ success: false, message: 'Persentase diskon harus antara 1% hingga 100%.' });
      }
      const isGlobal = !product_query || discount_type === 'global';
      let targetProductId: string | null = null;
      if (!isGlobal && product_query) {
        const pr = await pool.query(
          `SELECT id FROM warung.products WHERE name ILIKE $1 ESCAPE '\\' AND is_active=true LIMIT 1`,
          [`%${escapeLikePattern(product_query)}%`]
        );
        if (!pr.rows.length) {
          return NextResponse.json({ success: false, message: `Produk "${product_query}" tidak ditemukan untuk diskon produk.` });
        }
        targetProductId = pr.rows[0].id;
      }
      const token = signAiConfirmationToken({
        userId,
        tenantId: tenantCtx.tenantId,
        outletId: tenantCtx.outletId,
        action: 'ADD_DISCOUNT_EXEC',
        targetId: targetProductId || 'global',
        productName: discount_name.trim(),
        extra: {
          name: discount_name.trim(),
          discountType: isGlobal ? 'global' : 'product',
          valueType: discount_value_type,
          discountValue: Number(discount_value),
          productId: targetProductId,
          minPurchase: Number(discount_min_purchase) || 0,
        },
      });
      const val = discount_value_type === 'percentage' ? `${discount_value}%` : idr(Number(discount_value));
      return NextResponse.json({
        success: false,
        need_confirmation: true,
        message: `Konfirmasi buat diskon *${discount_name.trim()}* sebesar *${val}*?`,
        confirmation_data: {
          action: 'ADD_DISCOUNT_EXEC',
          productId: targetProductId || 'global',
          productName: discount_name.trim(),
          quantity: Number(discount_value),
          unit: discount_value_type === 'percentage' ? '%' : 'Rp',
          prompt,
          confirmationToken: token,
        },
      });
    }

    if (action === 'TOGGLE_DISCOUNT') {
      if (!discount_name) return NextResponse.json({ success: false, message: 'Sebutkan nama diskon yang ingin diubah statusnya.' });
      const r = await pool.query(
        `SELECT id, name, is_active FROM warung.discounts WHERE name ILIKE $1 ESCAPE '\\' LIMIT 1`,
        [`%${escapeLikePattern(discount_name)}%`]
      );
      if (!r.rows.length) return NextResponse.json({ success: false, message: `Diskon "${discount_name}" tidak ditemukan.` });
      const d = r.rows[0];
      const newStatus = toggle_active !== null && toggle_active !== undefined ? Boolean(toggle_active) : !d.is_active;
      const token = signAiConfirmationToken({
        userId,
        tenantId: tenantCtx.tenantId,
        outletId: tenantCtx.outletId,
        action: 'TOGGLE_DISCOUNT_EXEC',
        targetId: d.id,
        productName: d.name,
        extra: { newStatus },
      });
      return NextResponse.json({
        success: false,
        need_confirmation: true,
        message: `Konfirmasi *${newStatus ? 'mengaktifkan' : 'menonaktifkan'}* diskon *${d.name}*?`,
        confirmation_data: {
          action: 'TOGGLE_DISCOUNT_EXEC',
          productId: d.id,
          productName: d.name,
          quantity: 0,
          unit: '',
          prompt,
          confirmationToken: token,
        },
      });
    }

    if (action === 'DELETE_DISCOUNT') {
      if (!discount_name) return NextResponse.json({ success: false, message: 'Sebutkan nama diskon yang ingin dihapus.' });
      const r = await pool.query(
        `SELECT id, name FROM warung.discounts WHERE name ILIKE $1 ESCAPE '\\' LIMIT 1`,
        [`%${escapeLikePattern(discount_name)}%`]
      );
      if (!r.rows.length) return NextResponse.json({ success: false, message: `Diskon "${discount_name}" tidak ditemukan.` });
      const d = r.rows[0];
      const token = signAiConfirmationToken({
        userId,
        tenantId: tenantCtx.tenantId,
        outletId: tenantCtx.outletId,
        action: 'DELETE_DISCOUNT_EXEC',
        targetId: d.id,
        productName: d.name,
      });
      return NextResponse.json({
        success: false,
        need_confirmation: true,
        message: `Yakin ingin menghapus diskon *${d.name}* secara permanen?`,
        confirmation_data: {
          action: 'DELETE_DISCOUNT_EXEC',
          productId: d.id,
          productName: d.name,
          quantity: 0,
          unit: '',
          prompt,
          confirmationToken: token,
        },
      });
    }

    // ── Stock mutation -> find product & issue signed confirmation ──────────
    if (!['RESTOCK', 'REDUCE'].includes(action) || !product_query || !quantity || Number(quantity) <= 0) {
      return NextResponse.json({
        success: false,
        message: 'Maaf, perintah tidak dipahami.\n\nCoba: "tambah stok Kopi 10" atau "omset hari ini?"',
      });
    }

    const srch = await pool.query(
      `SELECT id, name, stock_qty, unit FROM warung.products
       WHERE (name ILIKE $1 ESCAPE '\\' OR barcode=$2 OR sku=$2) AND is_active=true LIMIT 10`,
      [`%${escapeLikePattern(product_query)}%`, product_query]
    );

    if (!srch.rows.length) return NextResponse.json({ success: false, message: `Produk "${product_query}" tidak ditemukan.` });

    if (srch.rows.length > 1) {
      return NextResponse.json({
        success: false,
        need_clarification: true,
        matches: srch.rows.map(r => ({ id: r.id, name: r.name, stock: Number(r.stock_qty), unit: r.unit })),
        message: `Ditemukan ${srch.rows.length} produk yang mirip. Pilih salah satu:`,
      });
    }

    const found = srch.rows[0];
    const verb = action === 'RESTOCK' ? 'menambah' : 'mengurangi';
    const movementType =
      action === 'RESTOCK'
        ? 'restock'
        : reason === 'damaged'
          ? 'damaged'
          : reason === 'expired'
            ? 'expired'
            : reason === 'stolen'
              ? 'stolen'
              : 'adjustment';

    const token = signAiConfirmationToken({
      userId,
      tenantId: tenantCtx.tenantId,
      outletId: tenantCtx.outletId,
      action,
      targetId: found.id,
      productName: found.name,
      quantity: Number(quantity),
      movementType,
    });

    return NextResponse.json({
      success: false,
      need_confirmation: true,
      message: `Konfirmasi: *${verb}* stok *${found.name}* sebanyak *${quantity} ${found.unit}*?\n(Stok saat ini: *${found.stock_qty} ${found.unit}*)`,
      confirmation_data: {
        action,
        productId: found.id,
        productName: found.name,
        quantity: Number(quantity),
        unit: found.unit,
        prompt,
        movementType,
        confirmationToken: token,
      },
    });
  } catch (err) {
    const error = err as Error;
    console.error('AI command error:', error);
    const isNetworkErr =
      error.message?.includes('fetch failed') ||
      error.message?.includes('ENOTFOUND') ||
      error.message?.includes('ETIMEDOUT') ||
      error.message?.includes('ECONNREFUSED') ||
      error.name === 'TimeoutError';

    const msg = isNetworkErr
      ? 'Asisten AI (Velo) membutuhkan koneksi internet. Transaksi POS lokal tetap berjalan normal.'
      : 'Gagal memproses perintah AI. Silakan coba lagi.';

    return apiError('internal_error', msg, 500);
  }
}
