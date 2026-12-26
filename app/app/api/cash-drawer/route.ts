import { NextResponse } from 'next/server';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { getStoreSettings } from '@/lib/store-settings';
import { ensureCupsProxy } from '@/lib/print/proxy';
import { apiError } from '@/lib/api/response';

const execFileAsync = promisify(execFile);
const LP_TIMEOUT_MS = 10_000;

/**
 * ESC/POS cash drawer open command: ESC p 0 25 25 (Pin 2 kick drawer).
 */
const DRAWER_CMD = Buffer.from([0x1b, 0x70, 0x00, 0x19, 0x19]);

/**
 * POST /api/cash-drawer
 * Kirim sinyal buka laci kasir ke thermal printer via CUPS proxy secara RAW.
 */
export async function POST(req: Request) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/cash-drawer');
  if (rateLimited) return rateLimited;

  if (process.env.ENABLE_LOCAL_CUPS_PRINT !== 'true') {
    return apiError(
      'feature_disabled',
      'Kontrol laci kasir via CUPS host dinonaktifkan pada server cloud multi-tenant.',
      403
    );
  }

  const store = await getStoreSettings(tenantRes.context);
  if (store.print_mode !== 'cups') {
    return apiError('feature_disabled', 'Mode printer toko bukan CUPS server.', 403);
  }

  ensureCupsProxy();

  const tempPath = path.join(os.tmpdir(), `fahinex-drawer-${randomUUID()}.bin`);
  try {
    await fs.writeFile(tempPath, DRAWER_CMD, { mode: 0o600 });
    await execFileAsync('lp', ['-o', 'raw', tempPath], {
      timeout: LP_TIMEOUT_MS,
      env: {
        NODE_ENV: process.env.NODE_ENV,
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        CUPS_SERVER: '127.0.0.1:8631',
      },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('cash-drawer: gagal membuka laci via CUPS proxy:', err);
    return apiError('drawer_failed', 'Gagal mengirim sinyal pembuka laci kasir.', 500);
  } finally {
    await fs.unlink(tempPath).catch(() => {});
  }
}
