import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const DEFAULT_TENANT_SLUG = 'default-store';
const DUMMY_BARCODE_PREFIX = '8999900000';
const DUMMY_TX_PREFIX = 'DMY-';
const DUMMY_PHONE_PREFIX = '628139900';
const MS_PER_MINUTE = 60 * 1000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;
const SHIFT_DAYS_COUNT = 28;
const TARGET_SALES_COUNT = 180;
const TARGET_OPEX_COUNT = 28;
const TARGET_CASH_MOVEMENT_COUNT = 24;
const PRNG_SEED = 20261225;
const CASH_DENOMINATIONS = [5000, 10000, 20000, 50000, 100000];

/**
 * Generates a deterministic RFC-4122 UUIDv4-shaped identifier for idempotent seeding.
 * @param {string} scopeKey Tenant and outlet scoping prefix.
 * @param {string} namespace Logical entity namespace.
 * @param {string|number} key Entity-specific deterministic key.
 * @returns {string} UUID string.
 * @example
 * deterministicUuid('t:o', 'product', '8999900000001');
 */
function deterministicUuid(scopeKey, namespace, key) {
  const hex = createHash('sha256')
    .update(`${scopeKey}|${namespace}|${key}`)
    .digest('hex');
  const bytes = hex.slice(0, 32).split('');
  bytes[12] = '4';
  const variantNibble = (parseInt(bytes[16], 16) & 0x3) | 0x8;
  bytes[16] = variantNibble.toString(16);
  const s = bytes.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20, 32)}`;
}

/**
 * Creates a deterministic Mulberry32 PRNG.
 * @param {number} seed Unsigned 32-bit seed.
 * @returns {() => number} Random float generator in [0, 1).
 */
function createPrng(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Formats a Date into YYYY-MM-DD (UTC).
 * @param {Date} date Input date.
 * @returns {string} ISO calendar date.
 */
function toIsoDate(date) {
  return date.toISOString().slice(0, 10);
}

/**
 * Formats a Date into YYYYMMDD (UTC).
 * @param {Date} date Input date.
 * @returns {string} Compact date string.
 */
function toCompactDate(date) {
  return toIsoDate(date).replaceAll('-', '');
}

/**
 * Adds whole days to a Date and returns a new Date instance.
 * @param {Date} base Base date.
 * @param {number} days Number of days (can be negative).
 * @returns {Date} Shifted date.
 */
function addDays(base, days) {
  return new Date(base.getTime() + days * MS_PER_DAY);
}

/**
 * Rounds cash received up to a realistic Indonesian banknote denomination.
 * @param {number} amount Total due in integer Rupiah.
 * @param {() => number} rand Seeded random generator.
 * @returns {number} Cash handed by customer (>= amount).
 */
function realisticCashReceived(amount, rand) {
  if (amount <= 0) return 0;
  if (rand() < 0.25) return amount;
  const denom =
    amount <= 15000
      ? CASH_DENOMINATIONS[Math.floor(rand() * 3)]
      : amount <= 50000
        ? CASH_DENOMINATIONS[2 + Math.floor(rand() * 2)]
        : CASH_DENOMINATIONS[3 + Math.floor(rand() * 2)];
  return Math.ceil(amount / denom) * denom;
}

/**
 * Parses CLI flags (--tenant-slug, --outlet-id, --clean-dummy).
 * @param {string[]} argv Command-line arguments.
 * @returns {{ tenantSlug: string, outletId: string | null, cleanDummy: boolean }} Parsed options.
 */
function parseArgs(argv) {
  let tenantSlug = DEFAULT_TENANT_SLUG;
  let outletId = null;
  let cleanDummy = false;

  for (const arg of argv) {
    if (arg.startsWith('--tenant-slug=')) {
      tenantSlug = arg.slice('--tenant-slug='.length).trim();
    } else if (arg.startsWith('--outlet-id=')) {
      const value = arg.slice('--outlet-id='.length).trim();
      if (!/^[0-9a-f-]{36}$/i.test(value)) {
        throw new Error(`Invalid --outlet-id UUID: ${value}`);
      }
      outletId = value;
    } else if (arg === '--clean-dummy') {
      cleanDummy = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node --env-file-if-exists=.env scripts/seed-dummy-data.mjs [--tenant-slug=<slug>] [--outlet-id=<uuid>] [--clean-dummy]');
      process.exit(0);
    } else {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }

  if (!tenantSlug) {
    throw new Error('--tenant-slug cannot be empty');
  }
  return { tenantSlug, outletId, cleanDummy };
}

/**
 * Returns 84 realistic Indonesian retail products covering all stock, expiry, consignment, unpriced, and pack-conversion scenarios.
 * @param {Date} now Anchor timestamp.
 */
function buildProductCatalog(now) {
  const exp = (days) => toIsoDate(addDays(now, days));
  return [
    // --- Minuman (12) ---
    { idx: 1, name: 'Aqua Botol 600ml', category: 'Minuman', unit: 'pcs', cost: 2500, sell: 4000, stock: 2, reorder: 12, expiry: exp(240), convKey: 'aqua' },
    { idx: 2, name: 'Teh Pucuk Harum 350ml', category: 'Minuman', unit: 'pcs', cost: 2600, sell: 4000, stock: 18, reorder: 12, expiry: exp(180), convKey: 'tehpucuk' },
    { idx: 3, name: 'Le Minerale 600ml', category: 'Minuman', unit: 'pcs', cost: 2400, sell: 3500, stock: 42, reorder: 15, expiry: exp(270) },
    { idx: 4, name: 'Teh Botol Sosro Kotak 250ml', category: 'Minuman', unit: 'pcs', cost: 2800, sell: 4500, stock: 34, reorder: 10, expiry: exp(150) },
    { idx: 5, name: 'Coca-Cola Kaleng 330ml', category: 'Minuman', unit: 'klg', cost: 5200, sell: 7500, stock: 24, reorder: 8, expiry: exp(210) },
    { idx: 6, name: 'Pocari Sweat Botol 500ml', category: 'Minuman', unit: 'btl', cost: 6000, sell: 8500, stock: 20, reorder: 8, expiry: exp(165) },
    { idx: 7, name: 'Floridina Orange 350ml', category: 'Minuman', unit: 'btl', cost: 2300, sell: 3500, stock: 7, reorder: 10, expiry: exp(14) },
    { idx: 8, name: 'Mizone Lychee Lemon 500ml', category: 'Minuman', unit: 'btl', cost: 4200, sell: 6000, stock: 16, reorder: 6, expiry: exp(120) },
    { idx: 9, name: 'Buavita Jambu 250ml', category: 'Minuman', unit: 'pcs', cost: 5800, sell: 8000, stock: 4, reorder: 6, expiry: exp(6) },
    { idx: 10, name: 'You C1000 Orange 140ml', category: 'Minuman', unit: 'btl', cost: 5700, sell: 8000, stock: 19, reorder: 6, expiry: exp(190) },
    { idx: 11, name: 'Sprite Botol 390ml', category: 'Minuman', unit: 'btl', cost: 3600, sell: 5500, stock: 0, reorder: 10, expiry: null },
    { idx: 12, name: 'Larutan Cap Kaki Tiga Jambu 320ml', category: 'Minuman', unit: 'klg', cost: 5000, sell: 7000, stock: 28, reorder: 8, expiry: exp(260) },

    // --- Makanan Ringan (12) ---
    { idx: 13, name: 'Chitato Sapi Panggang 68g', category: 'Makanan Ringan', unit: 'bks', cost: 8500, sell: 11500, stock: 26, reorder: 8, expiry: exp(140) },
    { idx: 14, name: 'Lays Rumput Laut 68g', category: 'Makanan Ringan', unit: 'bks', cost: 8800, sell: 12000, stock: 18, reorder: 6, expiry: exp(135) },
    { idx: 15, name: 'Taro Net Seaweed 32g', category: 'Makanan Ringan', unit: 'bks', cost: 3900, sell: 5500, stock: 31, reorder: 10, expiry: exp(110) },
    { idx: 16, name: 'Oreo Original 123.5g', category: 'Makanan Ringan', unit: 'pcs', cost: 7200, sell: 10000, stock: 22, reorder: 8, expiry: exp(200) },
    { idx: 17, name: 'Beng-Beng Wafer Cokelat 25g', category: 'Makanan Ringan', unit: 'pcs', cost: 1900, sell: 3000, stock: 55, reorder: 15, expiry: exp(175) },
    { idx: 18, name: 'SilverQueen Almond 58g', category: 'Makanan Ringan', unit: 'pcs', cost: 13500, sell: 17500, stock: 14, reorder: 5, expiry: exp(160) },
    { idx: 19, name: 'Kacang Garuda Rosta 95g', category: 'Makanan Ringan', unit: 'bks', cost: 7000, sell: 9500, stock: 8, reorder: 8, expiry: exp(25) },
    { idx: 20, name: 'Pocky Chocolate 47g', category: 'Makanan Ringan', unit: 'kotak', cost: 6800, sell: 9500, stock: 20, reorder: 6, expiry: exp(185) },
    { idx: 21, name: 'Roma Malkist Abon 105g', category: 'Makanan Ringan', unit: 'bks', cost: 6200, sell: 8500, stock: 25, reorder: 8, expiry: exp(155) },
    { idx: 22, name: 'Kusuka Keripik Singkong Original 60g', category: 'Makanan Ringan', unit: 'bks', cost: 5200, sell: 7500, stock: 15, reorder: 6, expiry: exp(130) },
    { idx: 23, name: 'Qtela Tempe Original 55g', category: 'Makanan Ringan', unit: 'bks', cost: 5400, sell: 7500, stock: 5, reorder: 8, expiry: exp(20) },
    { idx: 24, name: 'Astor Double Cokelat Kaleng 330g Edisi Spesial Lebaran & Keluarga', category: 'Makanan Ringan', unit: 'klg', cost: 28000, sell: 36000, stock: 9, reorder: 3, expiry: exp(220) },

    // --- Sembako (10) ---
    { idx: 25, name: 'Beras Pandan Wangi Premium 5kg', category: 'Sembako', unit: 'sak', cost: 68000, sell: 79000, stock: 16, reorder: 5, expiry: null },
    { idx: 26, name: 'Beras Ramos Pulen 5kg', category: 'Sembako', unit: 'sak', cost: 61000, sell: 71000, stock: 20, reorder: 6, expiry: null },
    { idx: 27, name: 'Minyak Goreng Bimoli 1L', category: 'Sembako', unit: 'pch', cost: 16500, sell: 20500, stock: 38, reorder: 10, expiry: exp(290) },
    { idx: 28, name: 'Minyak Goreng Tropical 2L', category: 'Sembako', unit: 'btl', cost: 33500, sell: 40000, stock: 14, reorder: 5, expiry: exp(285) },
    { idx: 29, name: 'Gula Pasir Gulaku Putih 1kg', category: 'Sembako', unit: 'bks', cost: 15500, sell: 18500, stock: 30, reorder: 10, expiry: null },
    { idx: 30, name: 'Tepung Terigu Segitiga Biru 1kg', category: 'Sembako', unit: 'bks', cost: 11200, sell: 14000, stock: 24, reorder: 8, expiry: exp(240) },
    { idx: 31, name: 'Telur Ayam Negeri 1kg', category: 'Sembako', unit: 'kg', cost: 25500, sell: 30000, stock: 6, reorder: 8, expiry: exp(7) },
    { idx: 32, name: 'Garam Beryodium Refina 500g', category: 'Sembako', unit: 'bks', cost: 3800, sell: 5500, stock: 28, reorder: 10, expiry: null },
    { idx: 33, name: 'Sarden ABC Saus Tomat 155g', category: 'Sembako', unit: 'klg', cost: 9200, sell: 12000, stock: 22, reorder: 6, expiry: exp(300) },
    { idx: 34, name: 'Kornet Pronas Daging Sapi 198g', category: 'Sembako', unit: 'klg', cost: 22000, sell: 27500, stock: 0, reorder: 4, expiry: null },

    // --- Mie & Instan (8) ---
    { idx: 35, name: 'Indomie Goreng Original 85g', category: 'Mie & Instan', unit: 'pcs', cost: 2650, sell: 3500, stock: 3, reorder: 20, expiry: exp(180), convKey: 'indomie' },
    { idx: 36, name: 'Indomie Kuah Soto Mie 70g', category: 'Mie & Instan', unit: 'pcs', cost: 2550, sell: 3500, stock: 48, reorder: 15, expiry: exp(175) },
    { idx: 37, name: 'Mie Sedaap Goreng 90g', category: 'Mie & Instan', unit: 'pcs', cost: 2500, sell: 3500, stock: 44, reorder: 15, expiry: exp(190) },
    { idx: 38, name: 'Mie Sedaap Kari Spesial 75g', category: 'Mie & Instan', unit: 'pcs', cost: 2600, sell: 3500, stock: 36, reorder: 12, expiry: exp(165) },
    { idx: 39, name: 'Pop Mie Rasa Ayam 75g', category: 'Mie & Instan', unit: 'cup', cost: 4300, sell: 6000, stock: 29, reorder: 10, expiry: exp(145) },
    { idx: 40, name: 'Pop Mie Rasa Baso 75g', category: 'Mie & Instan', unit: 'cup', cost: 4300, sell: 6000, stock: 21, reorder: 10, expiry: exp(140) },
    { idx: 41, name: 'Bihunku Soto Spesial 55g', category: 'Mie & Instan', unit: 'bks', cost: 2800, sell: 4000, stock: 24, reorder: 8, expiry: exp(160) },
    { idx: 42, name: 'Super Bubur Ayam 45g', category: 'Mie & Instan', unit: 'bks', cost: 2900, sell: 4000, stock: 9, reorder: 8, expiry: exp(130) },

    // --- Susu & Kopi (10) ---
    { idx: 43, name: 'Susu Ultra Cokelat 250ml', category: 'Susu & Kopi', unit: 'pcs', cost: 5200, sell: 7000, stock: 15, reorder: 12, expiry: exp(95), convKey: 'susuultra' },
    { idx: 44, name: 'Susu Ultra Full Cream 1L', category: 'Susu & Kopi', unit: 'kotak', cost: 16500, sell: 21000, stock: 12, reorder: 6, expiry: exp(29) },
    { idx: 45, name: 'Bear Brand Susu Steril 189ml', category: 'Susu & Kopi', unit: 'klg', cost: 8800, sell: 11500, stock: 30, reorder: 10, expiry: exp(210) },
    { idx: 46, name: 'Kopi Kapal Api Special Mix Sachet', category: 'Susu & Kopi', unit: 'pcs', cost: 1450, sell: 2500, stock: 4, reorder: 15, expiry: exp(220), convKey: 'kapalapi' },
    { idx: 47, name: 'Kopi Good Day Cappuccino Sachet', category: 'Susu & Kopi', unit: 'pcs', cost: 1850, sell: 3000, stock: 40, reorder: 15, expiry: exp(200) },
    { idx: 48, name: 'Susu Kental Manis Frisian Flag Putih 370g', category: 'Susu & Kopi', unit: 'klg', cost: 10800, sell: 14000, stock: 18, reorder: 6, expiry: exp(250) },
    { idx: 49, name: 'Milo Activ-Go Kotak 180ml', category: 'Susu & Kopi', unit: 'kotak', cost: 4800, sell: 6500, stock: 22, reorder: 8, expiry: exp(115) },
    { idx: 50, name: 'Cimory Yogurt Drink Strawberry 240ml', category: 'Susu & Kopi', unit: 'btl', cost: 6500, sell: 9000, stock: 4, reorder: 6, expiry: exp(4) },
    { idx: 51, name: 'Yakult Isi 5 Pack', category: 'Susu & Kopi', unit: 'pack', cost: 8800, sell: 11500, stock: 3, reorder: 5, expiry: exp(2) },
    { idx: 52, name: 'Susu Greenfields Fresh Milk 1L Pasteurisasi', category: 'Susu & Kopi', unit: 'kotak', cost: 24000, sell: 31000, stock: 2, reorder: 4, expiry: exp(-1) },

    // --- Kebersihan (6) ---
    { idx: 53, name: 'Sunlight Jeruk Nipis 650ml', category: 'Kebersihan', unit: 'pch', cost: 11800, sell: 15500, stock: 20, reorder: 6, expiry: null },
    { idx: 54, name: 'Rinso Anti Noda Cair 700ml', category: 'Kebersihan', unit: 'pch', cost: 16800, sell: 21500, stock: 16, reorder: 5, expiry: null },
    { idx: 55, name: 'Sabun Lifebuoy Total 10 Batang 75g', category: 'Kebersihan', unit: 'pcs', cost: 3200, sell: 4500, stock: 35, reorder: 10, expiry: null },
    { idx: 56, name: 'Shampoo Sunsilk Black Shine 160ml', category: 'Kebersihan', unit: 'btl', cost: 18500, sell: 24000, stock: 12, reorder: 4, expiry: null },
    { idx: 57, name: 'Pasta Gigi Pepsodent White 190g', category: 'Kebersihan', unit: 'pcs', cost: 10500, sell: 14000, stock: 19, reorder: 6, expiry: null },
    { idx: 58, name: 'Sabun Cuci Tangan Dettol Pump 245ml', category: 'Kebersihan', unit: 'btl', cost: 21000, sell: 27000, stock: 0, reorder: 4, expiry: null },

    // --- Rumah Tangga (5) ---
    { idx: 59, name: 'Tisu Paseo Smart 250 Sheets', category: 'Rumah Tangga', unit: 'pack', cost: 11200, sell: 15000, stock: 25, reorder: 8, expiry: null },
    { idx: 60, name: 'Baterai ABC Alkaline AA Isi 2', category: 'Rumah Tangga', unit: 'pack', cost: 10500, sell: 14000, stock: 18, reorder: 6, expiry: null },
    { idx: 61, name: 'Gas Portable Hi-Cook 230g', category: 'Rumah Tangga', unit: 'klg', cost: 17500, sell: 23000, stock: 11, reorder: 5, expiry: null },
    { idx: 62, name: 'Lampu LED Philips 9W Putih', category: 'Rumah Tangga', unit: 'pcs', cost: 22000, sell: 29500, stock: 14, reorder: 4, expiry: null },
    { idx: 63, name: 'Sikat Gigi Formula Soft Isi 2', category: 'Rumah Tangga', unit: 'pack', cost: 7200, sell: 10000, stock: 3, reorder: 6, expiry: null },

    // --- Bumbu Dapur (5) ---
    { idx: 64, name: 'Kecap Manis Bango Pouch 520ml', category: 'Bumbu Dapur', unit: 'pch', cost: 18200, sell: 23000, stock: 17, reorder: 6, expiry: exp(250) },
    { idx: 65, name: 'Saus Sambal ABC Extra Pedas 335ml', category: 'Bumbu Dapur', unit: 'btl', cost: 11500, sell: 15000, stock: 21, reorder: 6, expiry: exp(240) },
    { idx: 66, name: 'Royco Ayam Sachet 8g Isi 12', category: 'Bumbu Dapur', unit: 'rcg', cost: 4800, sell: 6500, stock: 24, reorder: 8, expiry: exp(200) },
    { idx: 67, name: 'Santan Kara Segitiga 65ml', category: 'Bumbu Dapur', unit: 'pcs', cost: 2900, sell: 4000, stock: 36, reorder: 12, expiry: exp(180) },
    { idx: 68, name: 'Masako Sapi 100g', category: 'Bumbu Dapur', unit: 'bks', cost: 4400, sell: 6000, stock: 0, reorder: 6, expiry: null },

    // --- Konsinyasi Kue & Roti (8) ---
    { idx: 69, name: 'Risoles Mayo Isi 3 (Titipan)', category: 'Konsinyasi Kue & Roti', unit: 'pack', cost: 8000, sell: 12000, stock: 8, reorder: 5, expiry: exp(2), isConsignment: true, supplier: 'Dapur Kue Ibu Sari', share: 9000 },
    { idx: 70, name: 'Lemper Ayam Spesial Isi 3', category: 'Konsinyasi Kue & Roti', unit: 'pack', cost: 7000, sell: 10500, stock: 10, reorder: 5, expiry: exp(4), isConsignment: true, supplier: 'Dapur Kue Ibu Sari', share: 8000 },
    { idx: 71, name: 'Kue Lapis Legit Slice Mini', category: 'Konsinyasi Kue & Roti', unit: 'pcs', cost: 5000, sell: 8000, stock: 6, reorder: 4, expiry: exp(-3), isConsignment: true, supplier: 'Dapur Kue Ibu Sari', share: 5500 },
    { idx: 72, name: 'Keripik Pisang Cokelat Barokah 150g', category: 'Konsinyasi Kue & Roti', unit: 'bks', cost: 11000, sell: 16000, stock: 16, reorder: 5, expiry: exp(95), isConsignment: true, supplier: 'UMKM Keripik Barokah', share: 12500 },
    { idx: 73, name: 'Keripik Balado Pedas Manis 150g', category: 'Konsinyasi Kue & Roti', unit: 'bks', cost: 10500, sell: 15000, stock: 14, reorder: 5, expiry: exp(105), isConsignment: true, supplier: 'UMKM Keripik Barokah', share: 11500 },
    { idx: 74, name: 'Kacang Telur Renyah 200g', category: 'Konsinyasi Kue & Roti', unit: 'bks', cost: 9500, sell: 14000, stock: 12, reorder: 5, expiry: exp(110), isConsignment: true, supplier: 'UMKM Keripik Barokah', share: 11000 },
    { idx: 75, name: 'Roti Tawar Gandum Artisan Slice', category: 'Konsinyasi Kue & Roti', unit: 'bks', cost: 13000, sell: 19000, stock: 7, reorder: 4, expiry: exp(6), isConsignment: true, supplier: 'Roti Artisan Nusantara', share: 14500 },
    { idx: 76, name: 'Croissant Butter Fresh Baked', category: 'Konsinyasi Kue & Roti', unit: 'pcs', cost: 9000, sell: 14000, stock: 5, reorder: 4, expiry: exp(14), isConsignment: true, supplier: 'Roti Artisan Nusantara', share: 10000 },

    // --- Kemasan Grosir (5 parent items matching convKey) ---
    { idx: 77, name: 'Indomie Goreng 1 Dus (40 pcs)', category: 'Kemasan Grosir', unit: 'dus', cost: 102000, sell: 122000, stock: 8, reorder: 2, expiry: exp(180), parentOf: 'indomie', ratio: 40 },
    { idx: 78, name: 'Aqua Botol 600ml 1 Dus (24 btl)', category: 'Kemasan Grosir', unit: 'dus', cost: 54000, sell: 68000, stock: 10, reorder: 3, expiry: exp(240), parentOf: 'aqua', ratio: 24 },
    { idx: 79, name: 'Teh Pucuk Harum 350ml 1 Dus (24 btl)', category: 'Kemasan Grosir', unit: 'dus', cost: 56000, sell: 72000, stock: 7, reorder: 2, expiry: exp(180), parentOf: 'tehpucuk', ratio: 24 },
    { idx: 80, name: 'Kopi Kapal Api Special Mix 1 Renceng (10 sch)', category: 'Kemasan Grosir', unit: 'rcg', cost: 13800, sell: 19000, stock: 12, reorder: 3, expiry: exp(220), parentOf: 'kapalapi', ratio: 10 },
    { idx: 81, name: 'Susu Ultra Cokelat 250ml 1 Dus (24 kotak)', category: 'Kemasan Grosir', unit: 'dus', cost: 118000, sell: 144000, stock: 6, reorder: 2, expiry: exp(95), parentOf: 'susuultra', ratio: 24 },

    // --- Barang Baru Gudang / Belum Diberi Harga Jual (3) ---
    { idx: 82, name: 'Madu Hutan Asli Nusantara Botol Kaca 350ml Kemasan Premium Baru Masuk', category: 'Sembako', unit: 'btl', cost: 48000, sell: 0, stock: 12, reorder: 4, expiry: exp(300) },
    { idx: 83, name: 'Kopi Arabika Gayo Bubuk 200g', category: 'Susu & Kopi', unit: 'bks', cost: 32000, sell: 0, stock: 15, reorder: 5, expiry: exp(250) },
    { idx: 84, name: 'Sabun Cair Biore Guard 450ml Refill', category: 'Kebersihan', unit: 'pch', cost: 19500, sell: 0, stock: 20, reorder: 6, expiry: null },
  ];
}

const CUSTOMER_SEED_PROFILES = [
  ['Budi Santoso', '0813-9900-0001', 'Jl. Melati No. 12', 56],
  ['Siti Rahmawati', '0813-9900-0002', 'Jl. Anggrek Blok B4', 52],
  ['Andi Pratama', '0813-9900-0003', 'Perum Permata Hijau No. 8', 48],
  ['Dewi Lestari', '0813-9900-0004', 'Jl. Kenanga No. 21', 42],
  ['Rizky Ramadhan', '0813-9900-0005', 'Jl. Dahlia No. 5', 38],
  ['Putri Wulandari', '0813-9900-0006', 'Kompleks Griya Asri C2', 35],
  ['Hendra Wijaya', '0813-9900-0007', 'Jl. Sudirman Gg. 3', 30],
  ['Nadia Permata', '0813-9900-0008', 'Jl. Flamboyan No. 9', 26],
  ['Fajar Nugroho', '0813-9900-0009', 'Jl. Cempaka No. 14', 22],
  ['Ayu Kartika', '0813-9900-0010', 'Perum Puri Indah A7', 19],
  ['Dimas Saputra', '0813-9900-0011', 'Jl. Diponegoro No. 40', 16],
  ['Rina Marlina', '0813-9900-0012', 'Jl. Kamboja No. 18', 14],
  ['Agus Setiawan', '0813-9900-0013', 'Jl. Kartini No. 7', 12],
  ['Maya Sari', '0813-9900-0014', 'Jl. Pahlawan No. 33', 11],
  ['Eko Prasetyo', '0813-9900-0015', 'Jl. Merpati No. 2', 10],
  ['Fitri Handayani', '0813-9900-0016', 'Jl. Elang No. 11', 9],
  ['Wahyu Hidayat', '0813-9900-0017', 'Jl. Rajawali No. 25', 8],
  ['Larasati Putri', '0813-9900-0018', 'Perum Taman Surya D9', 7],
  ['Arif Rahman', '0813-9900-0019', 'Jl. Veteran No. 16', 6],
  ['Intan Puspita', '0813-9900-0020', 'Jl. Ahmad Yani Gg. 1', 5],
  ['Yoga Mahendra', '0813-9900-0021', 'Jl. Hasanuddin No. 29', 4],
  ['Tika Amelia', '0813-9900-0022', 'Jl. Pattimura No. 13', 3],
  ['Bayu Kurniawan', '0813-9900-0023', 'Jl. Pemuda No. 44', 2],
  ['Vina Oktaviani', '0813-9900-0024', 'Jl. Imam Bonjol No. 6', 1],
  ['Gilang Ramadhan', '0813-9900-0025', 'Jl. Gatot Subroto No. 19', 0],
  ['Niken Ayu', '0813-9900-0026', 'Kompleks Bukit Mas E1', 58],
  ['Taufik Ismail', '0813-9900-0027', 'Jl. Sisingamangaraja No. 8', 15],
  ['Ratna Dewi', '0813-9900-0028', 'Jl. Hayam Wuruk No. 22', 24],
  ['Ilham Akbar', '0813-9900-0029', 'Jl. Gajah Mada No. 10', 4],
  ['Salsa Nabila', '0813-9900-0030', 'Jl. Teuku Umar No. 17', 0],
];

const OPEX_TEMPLATES = [
  ['listrik_air', 'Bayar tagihan listrik token toko bulan ini', 450000, 'transfer'],
  ['listrik_air', 'Tagihan air PDAM outlet', 135000, 'qris'],
  ['sewa', 'Cicilan sewa kios mingguan', 1250000, 'transfer'],
  ['gaji', 'Uang makan & transport kasir harian', 75000, 'cash'],
  ['gaji', 'Bonus performa mingguan staf gudang', 300000, 'transfer'],
  ['kemasan', 'Beli kantong kresek & plastik ziplock', 65000, 'cash'],
  ['kemasan', 'Restock kertas struk thermal 58mm (10 roll)', 55000, 'cash'],
  ['internet_telekom', 'Paket internet WiFi & pulsa operasional', 285000, 'qris'],
  ['transportasi', 'Ongkos bensin & parkir ambil stok agen', 45000, 'cash'],
  ['perawatan', 'Servis ringan AC / pendingin minuman', 175000, 'transfer'],
  ['perawatan', 'Beli cairan pembersih lantai & lap kaca', 38000, 'cash'],
  ['lainnya', 'Biaya keamanan & iuran kebersihan lingkungan', 80000, 'cash'],
  ['lainnya', 'Lakban, spidol harga & label rak', 32000, 'cash'],
  ['transportasi', 'Ongkir kurir lokal pengiriman pesanan grosir', 60000, 'qris'],
];

const CASH_IN_REASONS = [
  'Tambah uang kembalian pecahan kecil Rp2.000 & Rp5.000',
  'Modal tambahan laci dari brankas pemilik',
  'Pengembalian uang belanja operasional yang berlebih',
];

const CASH_OUT_REASONS = [
  'Setor kas harian sementara ke brankas pemilik',
  'Beli es batu balok & air galon isi ulang toko',
  'Uang parkir & bongkar muat pengiriman supplier',
  'Ambil kas untuk uang makan lembur shift sore',
];

const VOID_REASONS = [
  'Salah input kuantitas barang oleh kasir',
  'Pelanggan membatalkan pembelian sebelum barang dibawa',
  'Duplikasi pemindaian barcode saat antrean ramai',
];

/**
 * Deletes ONLY records previously seeded by this script for the target tenant/outlet.
 */
async function cleanDummyData(client, tenantId, outletId, scopeKey) {
  const shiftIds = Array.from({ length: SHIFT_DAYS_COUNT }, (_, i) =>
    deterministicUuid(scopeKey, 'shift', i)
  );
  const saleIds = Array.from({ length: TARGET_SALES_COUNT }, (_, i) =>
    deterministicUuid(scopeKey, 'sale', i)
  );
  const customerIds = CUSTOMER_SEED_PROFILES.map((_, i) =>
    deterministicUuid(scopeKey, 'customer', i + 1)
  );
  const discountIds = Array.from({ length: 8 }, (_, i) =>
    deterministicUuid(scopeKey, 'discount', i + 1)
  );
  const notifIds = Array.from({ length: 10 }, (_, i) =>
    deterministicUuid(scopeKey, 'notification', i + 1)
  );
  const opexIds = Array.from({ length: TARGET_OPEX_COUNT }, (_, i) =>
    deterministicUuid(scopeKey, 'opex', i + 1)
  );
  const cashMoveIds = Array.from({ length: TARGET_CASH_MOVEMENT_COUNT }, (_, i) =>
    deterministicUuid(scopeKey, 'cash_move', i + 1)
  );
  const barcodes = Array.from({ length: 84 }, (_, i) =>
    `${DUMMY_BARCODE_PREFIX}${String(i + 1).padStart(3, '0')}`
  );

  const prodRes = await client.query(
    `SELECT id FROM warung.products WHERE tenant_id = $1 AND outlet_id = $2 AND barcode = ANY($3::varchar[])`,
    [tenantId, outletId, barcodes]
  );
  const productIds = prodRes.rows.map((r) => r.id);

  await client.query(
    `DELETE FROM warung.owner_notifications WHERE tenant_id = $1 AND outlet_id = $2 AND id = ANY($3::uuid[])`,
    [tenantId, outletId, notifIds]
  );
  await client.query(
    `DELETE FROM warung.loyalty_stamp_ledger WHERE tenant_id = $1 AND outlet_id = $2 AND (customer_id = ANY($3::uuid[]) OR sale_id = ANY($4::uuid[]))`,
    [tenantId, outletId, customerIds, saleIds]
  );
  await client.query(
    `DELETE FROM warung.consignment_ledger WHERE tenant_id = $1 AND outlet_id = $2 AND sale_item_id IN (SELECT id FROM warung.sale_items WHERE sale_id = ANY($3::uuid[]))`,
    [tenantId, outletId, saleIds]
  );
  await client.query(
    `DELETE FROM warung.stock_movements WHERE tenant_id = $1 AND outlet_id = $2 AND (reference_id LIKE $3 OR product_id = ANY($4::uuid[]))`,
    [tenantId, outletId, `${DUMMY_TX_PREFIX}%`, productIds]
  );
  await client.query(
    `DELETE FROM warung.sale_items WHERE tenant_id = $1 AND outlet_id = $2 AND sale_id = ANY($3::uuid[])`,
    [tenantId, outletId, saleIds]
  );
  await client.query(
    `DELETE FROM warung.sales WHERE tenant_id = $1 AND outlet_id = $2 AND (id = ANY($3::uuid[]) OR transaction_code LIKE $4)`,
    [tenantId, outletId, saleIds, `${DUMMY_TX_PREFIX}%`]
  );
  await client.query(
    `DELETE FROM warung.operational_expenses WHERE tenant_id = $1 AND outlet_id = $2 AND id = ANY($3::uuid[])`,
    [tenantId, outletId, opexIds]
  );
  await client.query(
    `DELETE FROM warung.cashier_cash_movements WHERE tenant_id = $1 AND outlet_id = $2 AND id = ANY($3::uuid[])`,
    [tenantId, outletId, cashMoveIds]
  );
  await client.query(
    `DELETE FROM warung.cashier_sessions WHERE tenant_id = $1 AND outlet_id = $2 AND id = ANY($3::uuid[])`,
    [tenantId, outletId, shiftIds]
  );
  await client.query(
    `DELETE FROM warung.discounts WHERE tenant_id = $1 AND outlet_id = $2 AND id = ANY($3::uuid[])`,
    [tenantId, outletId, discountIds]
  );
  await client.query(
    `DELETE FROM warung.customers WHERE tenant_id = $1 AND outlet_id = $2 AND id = ANY($3::uuid[])`,
    [tenantId, outletId, customerIds]
  );
  if (productIds.length > 0) {
    await client.query(
      `DELETE FROM warung.product_conversion_map WHERE tenant_id = $1 AND outlet_id = $2 AND (source_product_id = ANY($3::uuid[]) OR dest_product_id = ANY($3::uuid[]))`,
      [tenantId, outletId, productIds]
    );
    await client.query(
      `DELETE FROM warung.product_pricing_tiers WHERE tenant_id = $1 AND outlet_id = $2 AND product_id = ANY($3::uuid[])`,
      [tenantId, outletId, productIds]
    );
    await client.query(
      `DELETE FROM warung.products WHERE tenant_id = $1 AND outlet_id = $2 AND id = ANY($3::uuid[])`,
      [tenantId, outletId, productIds]
    );
  }
  console.log(`Cleaned dummy data for tenant_id=${tenantId}, outlet_id=${outletId}`);
}

async function seedDummyData(client, opts) {
  const tenantRes = await client.query(
    `SELECT id, name, slug FROM core.tenants WHERE slug = $1 LIMIT 1`,
    [opts.tenantSlug]
  );
  if (tenantRes.rows.length === 0) {
    throw new Error(`Tenant with slug "${opts.tenantSlug}" not found.`);
  }
  const tenant = tenantRes.rows[0];

  const outletRes = opts.outletId
    ? await client.query(
        `SELECT id, name FROM core.outlets WHERE id = $1 AND tenant_id = $2 AND is_active = true LIMIT 1`,
        [opts.outletId, tenant.id]
      )
    : await client.query(
        `SELECT id, name FROM core.outlets WHERE tenant_id = $1 AND is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`,
        [tenant.id]
      );
  if (outletRes.rows.length === 0) {
    throw new Error(`No active outlet found for tenant "${tenant.slug}".`);
  }
  const outlet = outletRes.rows[0];
  const scopeKey = `${tenant.id}:${outlet.id}`;

  const ownerRes = await client.query(
    `SELECT u.id, u.username, u.full_name
     FROM core.tenant_memberships tm
     JOIN core.users u ON u.id = tm.user_id
     WHERE tm.tenant_id = $1 AND tm.is_active = true AND u.is_active = true AND tm.role = 'owner'
     ORDER BY (u.username = 'admin') DESC, u.created_at ASC
     LIMIT 1`,
    [tenant.id]
  );
  const owner = ownerRes.rows[0];
  if (!owner) {
    throw new Error(`No active owner user found in tenant "${tenant.slug}".`);
  }

  const cashierRes = await client.query(
    `SELECT u.id, u.username, u.full_name
     FROM core.tenant_memberships tm
     JOIN core.users u ON u.id = tm.user_id
     WHERE tm.tenant_id = $1 AND tm.is_active = true AND u.is_active = true
       AND tm.role = 'cashier' AND (tm.outlet_id IS NULL OR tm.outlet_id = $2)
     ORDER BY (u.username = 'kasir') DESC, u.created_at ASC
     LIMIT 1`,
    [tenant.id, outlet.id]
  );
  const cashier = cashierRes.rows[0] || owner;

  await client.query('BEGIN');
  try {
    await client.query(
      `SELECT set_config('app.tenant_id', $1, true), set_config('app.outlet_id', $2, true)`,
      [tenant.id, outlet.id]
    );

    if (opts.cleanDummy) {
      await cleanDummyData(client, tenant.id, outlet.id, scopeKey);
      await client.query('COMMIT');
      return;
    }

    const now = new Date();
    const rand = createPrng(PRNG_SEED);
    const inserted = {
      products: 0,
      tiers: 0,
      conversions: 0,
      discounts: 0,
      customers: 0,
      shifts: 0,
      cashMovements: 0,
      opex: 0,
      sales: 0,
      saleItems: 0,
      stockMovements: 0,
      consignmentLedger: 0,
      loyaltyLedger: 0,
      notifications: 0,
    };

    // Ensure loyalty_programs row exists without overwriting existing tenant config
    await client.query(
      `INSERT INTO warung.loyalty_programs (tenant_id) VALUES ($1) ON CONFLICT (tenant_id) DO NOTHING`,
      [tenant.id]
    );

    // 1. Products (84)
    const catalog = buildProductCatalog(now);
    const productByIdx = new Map();
    const childByConvKey = new Map();
    const parentByConvKey = new Map();
    const restockDate = addDays(now, -29);

    for (const item of catalog) {
      const barcode = `${DUMMY_BARCODE_PREFIX}${String(item.idx).padStart(3, '0')}`;
      const sku = `SKU-DMY-${String(item.idx).padStart(3, '0')}`;
      const id = deterministicUuid(scopeKey, 'product', barcode);
      const isConsign = Boolean(item.isConsignment);

      const ins = await client.query(
        `INSERT INTO warung.products (
           id, barcode, sku, name, category, unit, cost_price, sell_price,
           stock_qty, reorder_threshold, is_active, is_consignment,
           consignment_supplier_name, consignment_cost_share, nearest_expiry_date,
           tenant_id, outlet_id, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8,
           $9, $10, true, $11,
           $12, $13, $14,
           $15, $16, $17, $17
         )
         ON CONFLICT (tenant_id, outlet_id, barcode) DO NOTHING
         RETURNING id`,
        [
          id,
          barcode,
          sku,
          item.name,
          item.category,
          item.unit,
          item.cost,
          item.sell,
          item.stock,
          item.reorder,
          isConsign,
          isConsign ? item.supplier : null,
          isConsign ? item.share : 0,
          item.expiry,
          tenant.id,
          outlet.id,
          restockDate,
        ]
      );

      let resolvedId = ins.rows[0]?.id;
      if (resolvedId) {
        inserted.products += 1;
        if (item.stock > 0) {
          await client.query(
            `INSERT INTO warung.stock_movements (
               product_id, movement_type, qty_change, reference_id, note,
               created_by, created_at, cost_price_snapshot, tenant_id, outlet_id
             ) VALUES ($1, 'restock', $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              resolvedId,
              item.stock,
              `${DUMMY_TX_PREFIX}INIT-${String(item.idx).padStart(3, '0')}`,
              item.sell === 0 ? 'Barang baru diterima gudang (menunggu harga jual)' : 'Stok awal data dummy',
              owner.id,
              restockDate,
              item.cost,
              tenant.id,
              outlet.id,
            ]
          );
          inserted.stockMovements += 1;
        }
      } else {
        const existing = await client.query(
          `SELECT id FROM warung.products WHERE tenant_id = $1 AND outlet_id = $2 AND barcode = $3 LIMIT 1`,
          [tenant.id, outlet.id, barcode]
        );
        resolvedId = existing.rows[0].id;
      }

      const hydrated = { ...item, id: resolvedId, barcode, sku };
      productByIdx.set(item.idx, hydrated);
      if (item.convKey) childByConvKey.set(item.convKey, hydrated);
      if (item.parentOf) parentByConvKey.set(item.parentOf, hydrated);
    }

    // Extra adjustment / damaged / expired stock movements (idempotent via reference_id check)
    const specialMoves = [
      { idx: 1, type: 'adjustment', qty: 3, note: 'Selisih hitung opname rak minuman (+3 pcs)' },
      { idx: 13, type: 'damaged', qty: -2, note: 'Kemasan robek saat bongkar muat' },
      { idx: 31, type: 'damaged', qty: -1, note: 'Telur pecah 1kg saat penyusunan' },
      { idx: 52, type: 'expired', qty: -2, note: 'Susu melewati tanggal kadaluwarsa' },
      { idx: 71, type: 'expired', qty: -3, note: 'Retur kue titipan melewati batas simpan' },
      { idx: 27, type: 'restock', qty: 12, note: 'Barang masuk supplier mingguan' },
    ];
    for (const [mIdx, move] of specialMoves.entries()) {
      const prod = productByIdx.get(move.idx);
      const refId = `${DUMMY_TX_PREFIX}ADJ-${String(mIdx + 1).padStart(2, '0')}`;
      const exists = await client.query(
        `SELECT 1 FROM warung.stock_movements WHERE tenant_id = $1 AND outlet_id = $2 AND reference_id = $3 LIMIT 1`,
        [tenant.id, outlet.id, refId]
      );
      if (exists.rows.length === 0) {
        await client.query(
          `INSERT INTO warung.stock_movements (
             product_id, movement_type, qty_change, reference_id, note,
             created_by, created_at, cost_price_snapshot, tenant_id, outlet_id
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            prod.id,
            move.type,
            move.qty,
            refId,
            move.note,
            owner.id,
            addDays(now, -(mIdx + 1)),
            prod.cost,
            tenant.id,
            outlet.id,
          ]
        );
        inserted.stockMovements += 1;
      }
    }

    // 2. Wholesale Pricing Tiers (26 tiers across 14 popular products)
    const tierSpecs = [
      { idx: 1, tiers: [[6, 3700, 'Grosir 6+'], [12, 3400, 'Grosir 12+']] },
      { idx: 2, tiers: [[6, 3700, 'Grosir 6+'], [12, 3400, 'Grosir 12+']] },
      { idx: 3, tiers: [[6, 3200, 'Grosir 6+'], [24, 2900, 'Grosir 1 Dus']] },
      { idx: 4, tiers: [[6, 4200, 'Grosir 6+'], [12, 3900, 'Grosir 12+']] },
      { idx: 5, tiers: [[6, 7000, 'Grosir 6+'], [12, 6600, 'Grosir 12+']] },
      { idx: 6, tiers: [[6, 8000, 'Grosir 6+']] },
      { idx: 13, tiers: [[3, 11000, 'Paket 3+'], [6, 10500, 'Grosir 6+']] },
      { idx: 17, tiers: [[6, 2700, 'Grosir 6+'], [12, 2400, 'Grosir 12+']] },
      { idx: 27, tiers: [[3, 19800, 'Paket 3+'], [6, 19200, 'Grosir 6+']] },
      { idx: 29, tiers: [[3, 17800, 'Paket 3+'], [6, 17200, 'Grosir 6+']] },
      { idx: 35, tiers: [[5, 3300, 'Paket 5+'], [12, 3100, 'Grosir 12+'], [24, 3000, 'Grosir 24+']] },
      { idx: 36, tiers: [[5, 3200, 'Paket 5+'], [12, 3000, 'Grosir 12+']] },
      { idx: 43, tiers: [[6, 6600, 'Grosir 6+']] },
      { idx: 46, tiers: [[5, 2200, 'Paket 5+']] },
    ];
    for (const spec of tierSpecs) {
      const prod = productByIdx.get(spec.idx);
      for (const [minQty, tierPrice, tierName] of spec.tiers) {
        const res = await client.query(
          `INSERT INTO warung.product_pricing_tiers (
             id, product_id, min_qty, tier_price, name, tenant_id, outlet_id
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (product_id, min_qty) DO NOTHING
           RETURNING id`,
          [
            deterministicUuid(scopeKey, 'tier', `${spec.idx}:${minQty}`),
            prod.id,
            minQty,
            tierPrice,
            tierName,
            tenant.id,
            outlet.id,
          ]
        );
        if (res.rows.length > 0) inserted.tiers += 1;
      }
    }

    // 3. Product Conversion Maps (5 parent -> child)
    for (const [convKey, parent] of parentByConvKey.entries()) {
      const child = childByConvKey.get(convKey);
      const res = await client.query(
        `INSERT INTO warung.product_conversion_map (
           id, source_product_id, dest_product_id, conversion_ratio, auto_convert, tenant_id, outlet_id
         ) VALUES ($1, $2, $3, $4, true, $5, $6)
         ON CONFLICT (source_product_id, dest_product_id) DO NOTHING
         RETURNING id`,
        [
          deterministicUuid(scopeKey, 'conversion', convKey),
          parent.id,
          child.id,
          parent.ratio,
          tenant.id,
          outlet.id,
        ]
      );
      if (res.rows.length > 0) inserted.conversions += 1;
    }

    // 4. Discounts (8: 3 global + 5 product)
    const discountSpecs = [
      { key: 1, name: 'Promo Belanja Hemat 10%', type: 'global', valueType: 'percentage', value: 10, prodIdx: null, minPurchase: 100000, active: true },
      { key: 2, name: 'Potongan Member Rp5.000', type: 'global', valueType: 'fixed', value: 5000, prodIdx: null, minPurchase: 75000, active: true },
      { key: 3, name: 'Diskon Grosir Akhir Bulan Rp15.000', type: 'global', valueType: 'fixed', value: 15000, prodIdx: null, minPurchase: 250000, active: true },
      { key: 4, name: 'Promo Chitato 15%', type: 'product', valueType: 'percentage', value: 15, prodIdx: 13, minPurchase: 0, active: true },
      { key: 5, name: 'Hemat Beras Pandan Wangi Rp3.000', type: 'product', valueType: 'fixed', value: 3000, prodIdx: 25, minPurchase: 0, active: true },
      { key: 6, name: 'Clearance Cimory Yogurt 25%', type: 'product', valueType: 'percentage', value: 25, prodIdx: 50, minPurchase: 0, active: true },
      { key: 7, name: 'Diskon SilverQueen Spesial Rp2.000', type: 'product', valueType: 'fixed', value: 2000, prodIdx: 18, minPurchase: 0, active: true },
      { key: 8, name: 'Promo Lama Sunlight (Nonaktif)', type: 'product', valueType: 'fixed', value: 1500, prodIdx: 53, minPurchase: 0, active: false },
    ];
    for (const d of discountSpecs) {
      const res = await client.query(
        `INSERT INTO warung.discounts (
           id, name, discount_type, value_type, discount_value, product_id,
           min_purchase_amount, is_active, tenant_id, outlet_id
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [
          deterministicUuid(scopeKey, 'discount', d.key),
          d.name,
          d.type,
          d.valueType,
          d.value,
          d.prodIdx ? productByIdx.get(d.prodIdx).id : null,
          d.minPurchase,
          d.active,
          tenant.id,
          outlet.id,
        ]
      );
      if (res.rows.length > 0) inserted.discounts += 1;
    }

    // 5. Loyalty Members (30)
    const customers = [];
    for (const [i, [name, phone, address, targetBalance]] of CUSTOMER_SEED_PROFILES.entries()) {
      const idx = i + 1;
      const phoneNorm = `${DUMMY_PHONE_PREFIX}${String(idx).padStart(4, '0')}`;
      const id = deterministicUuid(scopeKey, 'customer', idx);
      const res = await client.query(
        `INSERT INTO warung.customers (
           id, name, phone, phone_normalized, address,
           credit_limit, current_debt, is_active,
           stamp_balance, lifetime_stamps, total_visits, last_visit_at,
           tenant_id, outlet_id
         ) VALUES (
           $1, $2, $3, $4, $5,
           0, 0, true,
           0, 0, 0, NULL,
           $6, $7
         )
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [id, name, phone, phoneNorm, address, tenant.id, outlet.id]
      );
      if (res.rows.length > 0) {
        inserted.customers += 1;
      }
      customers.push({
        id,
        name,
        phone,
        phoneNorm,
        targetBalance,
        isNew: res.rows.length > 0,
        runningBalance: 0,
        lifetimeStamps: 0,
        totalVisits: 0,
        lastVisitAt: null,
      });
    }

    // 6. Historical Closed Shifts (28 days: day -27 .. day 0)
    const shifts = [];
    for (let i = 0; i < SHIFT_DAYS_COUNT; i += 1) {
      const daysAgo = SHIFT_DAYS_COUNT - 1 - i;
      const id = deterministicUuid(scopeKey, 'shift', i);
      const baseDay = addDays(now, -daysAgo);

      let openedAt;
      let closedAt;
      if (daysAgo === 0) {
        // Ensure today's closed morning shift ended at least 90 minutes before now
        closedAt = new Date(now.getTime() - 90 * MS_PER_MINUTE);
        openedAt = new Date(closedAt.getTime() - 5 * MS_PER_HOUR);
      } else {
        openedAt = new Date(Date.UTC(baseDay.getUTCFullYear(), baseDay.getUTCMonth(), baseDay.getUTCDate(), 1, 0, 0));
        closedAt = new Date(Date.UTC(baseDay.getUTCFullYear(), baseDay.getUTCMonth(), baseDay.getUTCDate(), 13, 30, 0));
      }

      const startingCash = [300000, 500000, 750000, 1000000][i % 4];
      const shiftCashier = i % 3 === 0 ? owner : cashier;
      const res = await client.query(
        `INSERT INTO warung.cashier_sessions (
           id, cashier_id, opened_at, closed_at, starting_cash,
           expected_cash, actual_cash, cash_difference,
           total_cash_sales, total_qris_sales, total_transfer_sales, total_debt_sales,
           total_cash_in, total_cash_out, total_cash_opex, total_voided_sales,
           status, notes, tenant_id, outlet_id
         ) VALUES (
           $1, $2, $3, $4, $5,
           $5, $5, 0,
           0, 0, 0, 0,
           0, 0, 0, 0,
           'closed', $6, $7, $8
         )
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [
          id,
          shiftCashier.id,
          openedAt,
          closedAt,
          startingCash,
          daysAgo === 0 ? 'Shift pagi (data dummy tertutup)' : `Shift operasional H-${daysAgo} (data dummy)`,
          tenant.id,
          outlet.id,
        ]
      );
      const isNew = res.rows.length > 0;
      if (isNew) inserted.shifts += 1;

      shifts.push({
        idx: i,
        id,
        daysAgo,
        openedAt,
        closedAt,
        startingCash,
        cashier: shiftCashier,
        isNew,
        totalCashSales: 0,
        totalQrisSales: 0,
        totalTransferSales: 0,
        totalCashIn: 0,
        totalCashOut: 0,
        totalCashOpex: 0,
        totalVoidedSales: 0,
      });
    }

    // 7. Petty Cash Movements (24) attached to dummy closed shifts
    for (let i = 0; i < TARGET_CASH_MOVEMENT_COUNT; i += 1) {
      const shift = shifts[Math.floor((i * SHIFT_DAYS_COUNT) / TARGET_CASH_MOVEMENT_COUNT)];
      const isCashIn = i % 3 === 0;
      const moveType = isCashIn ? 'cash_in' : 'cash_out';
      const amount = isCashIn
        ? [100000, 150000, 200000][i % 3]
        : [25000, 50000, 75000, 150000, 200000][i % 5];
      const reason = isCashIn
        ? CASH_IN_REASONS[i % CASH_IN_REASONS.length]
        : CASH_OUT_REASONS[i % CASH_OUT_REASONS.length];
      const createdAt = new Date(
        shift.openedAt.getTime() + ((i % 4) + 1) * 0.18 * (shift.closedAt.getTime() - shift.openedAt.getTime())
      );

      const res = await client.query(
        `INSERT INTO warung.cashier_cash_movements (
           id, session_id, tenant_id, outlet_id, movement_type, amount, reason, created_by, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [
          deterministicUuid(scopeKey, 'cash_move', i + 1),
          shift.id,
          tenant.id,
          outlet.id,
          moveType,
          amount,
          reason,
          shift.cashier.id,
          createdAt,
        ]
      );
      if (res.rows.length > 0) {
        inserted.cashMovements += 1;
        if (isCashIn) shift.totalCashIn += amount;
        else shift.totalCashOut += amount;
      }
    }

    // 8. Operational Expenses OPEX (28) across all 8 categories & 3 payment sources
    for (let i = 0; i < TARGET_OPEX_COUNT; i += 1) {
      const [category, description, amount, paymentSource] = OPEX_TEMPLATES[i % OPEX_TEMPLATES.length];
      const shift = shifts[i];
      const expenseDate = toIsoDate(shift.openedAt);
      const createdAt = new Date(
        shift.openedAt.getTime() + 0.55 * (shift.closedAt.getTime() - shift.openedAt.getTime())
      );
      const res = await client.query(
        `INSERT INTO warung.operational_expenses (
           id, tenant_id, outlet_id, expense_date, category, description,
           amount, payment_source, session_id, created_by, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [
          deterministicUuid(scopeKey, 'opex', i + 1),
          tenant.id,
          outlet.id,
          expenseDate,
          category,
          `${description} (#${i + 1})`,
          amount,
          paymentSource,
          paymentSource === 'cash' ? shift.id : null,
          owner.id,
          createdAt,
        ]
      );
      if (res.rows.length > 0) {
        inserted.opex += 1;
        if (paymentSource === 'cash') {
          shift.totalCashOpex += amount;
        }
      }
    }

    // 9. Historical Sales (180) across the 28 closed shifts
    const sellableProducts = Array.from(productByIdx.values()).filter((p) => p.sell > 0 && p.idx <= 76);
    const consignmentProducts = sellableProducts.filter((p) => p.isConsignment);
    const voidedIndices = new Set([12, 41, 78, 114, 146, 173]);

    // Build chronological sales per shift (~6 per older shift, 10 in today's shift)
    const salePlan = [];
    let cursor = 0;
    for (let sIdx = 0; sIdx < SHIFT_DAYS_COUNT; sIdx += 1) {
      const remainingShifts = SHIFT_DAYS_COUNT - sIdx;
      const countForShift =
        sIdx === SHIFT_DAYS_COUNT - 1
          ? TARGET_SALES_COUNT - cursor
          : Math.min(TARGET_SALES_COUNT - cursor, sIdx % 3 === 0 ? 5 : 7);
      const bounded = Math.min(countForShift, TARGET_SALES_COUNT - cursor - Math.max(0, remainingShifts - 1) * 4);
      const finalCount = sIdx === SHIFT_DAYS_COUNT - 1 ? TARGET_SALES_COUNT - cursor : Math.max(4, bounded);
      for (let j = 0; j < finalCount; j += 1) {
        salePlan.push({ saleIdx: cursor, shift: shifts[sIdx], slot: j, totalSlots: finalCount });
        cursor += 1;
      }
    }

    for (const entry of salePlan) {
      const { saleIdx, shift, slot, totalSlots } = entry;
      const saleId = deterministicUuid(scopeKey, 'sale', saleIdx);
      const fraction = (slot + 0.5) / Math.max(1, totalSlots);
      const createdAt = new Date(
        shift.openedAt.getTime() + fraction * (shift.closedAt.getTime() - shift.openedAt.getTime())
      );
      const txCode = `${DUMMY_TX_PREFIX}${toCompactDate(createdAt)}-${String(saleIdx + 1).padStart(4, '0')}`;
      const isVoided = voidedIndices.has(saleIdx);

      // Compose 1..5 line items using integer Rupiah math
      const lineCount = 1 + Math.floor(rand() * 4) + (saleIdx % 7 === 0 ? 1 : 0);
      const chosenProducts = new Set();
      const lines = [];

      // Ensure ~25+ sales include consignment items
      if (saleIdx % 6 === 0 && consignmentProducts.length > 0) {
        const cp = consignmentProducts[Math.floor(rand() * consignmentProducts.length)];
        chosenProducts.add(cp.idx);
        const qty = 1 + Math.floor(rand() * 2);
        lines.push({ product: cp, qty, unitPrice: cp.sell, subtotal: cp.sell * qty });
      }

      while (lines.length < lineCount) {
        const p = sellableProducts[Math.floor(rand() * sellableProducts.length)];
        if (chosenProducts.has(p.idx)) continue;
        chosenProducts.add(p.idx);
        const qty = p.sell >= 25000 ? 1 : 1 + Math.floor(rand() * 3);
        lines.push({ product: p, qty, unitPrice: p.sell, subtotal: p.sell * qty });
      }

      const subtotal = lines.reduce((sum, l) => sum + l.subtotal, 0);
      const discount =
        !isVoided && subtotal >= 100000 && saleIdx % 5 === 0
          ? 5000
          : !isVoided && subtotal >= 60000 && saleIdx % 9 === 0
            ? 2000
            : 0;

      // Loyalty link on ~50 completed sales
      let customer = null;
      let stampsEarned = 0;
      let stampsRedeemed = 0;
      let loyaltyRewardDiscount = 0;
      if (!isVoided && saleIdx % 3 === 1) {
        customer = customers[Math.floor(rand() * customers.length)];
        if (subtotal - discount >= 20000 && customer.runningBalance >= 10 && saleIdx % 12 === 1) {
          stampsRedeemed = 10;
          loyaltyRewardDiscount = Math.min(5000, subtotal - discount);
        }
        stampsEarned = Math.max(1, Math.floor((subtotal - discount) / 25000));
      }

      const totalAmount = subtotal - discount - loyaltyRewardDiscount;
      if (totalAmount < 0) {
        throw new Error(`Computed negative totalAmount for ${txCode}`);
      }

      // Payment method distribution: ~48% cash, ~28% qris, ~14% transfer, ~10% split
      const roll = rand();
      let paymentMethod = 'cash';
      let paymentReceived = totalAmount;
      let changeGiven = 0;
      let splitCashAmount = 0;
      let splitQrisAmount = 0;

      if (roll < 0.48) {
        paymentMethod = 'cash';
        paymentReceived = realisticCashReceived(totalAmount, rand);
        changeGiven = paymentReceived - totalAmount;
      } else if (roll < 0.76) {
        paymentMethod = 'qris';
      } else if (roll < 0.90) {
        paymentMethod = 'transfer';
      } else {
        paymentMethod = 'split';
        splitCashAmount = Math.floor(totalAmount / 2 / 1000) * 1000;
        if (splitCashAmount <= 0 || splitCashAmount >= totalAmount) {
          paymentMethod = 'cash';
          paymentReceived = realisticCashReceived(totalAmount, rand);
          changeGiven = paymentReceived - totalAmount;
          splitCashAmount = 0;
        } else {
          splitQrisAmount = totalAmount - splitCashAmount;
        }
      }

      const voidedAt = isVoided ? new Date(createdAt.getTime() + 10 * MS_PER_MINUTE) : null;
      const voidReason = isVoided ? VOID_REASONS[saleIdx % VOID_REASONS.length] : null;
      const voidRefundMethod = isVoided ? paymentMethod : null;

      const receiptSnapshot = {
        saleId,
        status: isVoided ? 'voided' : 'completed',
        transaction_code: txCode,
        total_amount: totalAmount,
        split_cash_amount: splitCashAmount,
        split_qris_amount: splitQrisAmount,
        receipt: {
          type: 'warung',
          items: lines.map((l) => ({
            qty: l.qty,
            name: l.product.name,
            subtotal: l.subtotal,
            unit_price: l.unitPrice,
          })),
          total: totalAmount,
          change: changeGiven,
          cashier: shift.cashier.full_name || shift.cashier.username,
          discount: discount + loyaltyRewardDiscount,
          timestamp: createdAt.toISOString(),
          payment_method: paymentMethod.toUpperCase(),
          payment_received: paymentReceived,
          transaction_code: txCode,
          split_cash_amount: splitCashAmount,
          split_qris_amount: splitQrisAmount,
        },
      };

      const saleRes = await client.query(
        `INSERT INTO warung.sales (
           id, transaction_code, cashier_id, subtotal, discount, total_amount,
           payment_method, payment_received, change_given, status, created_at,
           split_cash_amount, split_qris_amount, customer_id, session_id,
           receipt_snapshot, tenant_id, outlet_id,
           loyalty_stamps_earned, loyalty_stamps_redeemed, loyalty_reward_discount,
           voided_at, voided_by, void_reason, void_refund_method
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8, $9, $10, $11,
           $12, $13, $14, $15,
           $16::jsonb, $17, $18,
           $19, $20, $21,
           $22, $23, $24, $25
         )
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [
          saleId,
          txCode,
          shift.cashier.id,
          subtotal,
          discount,
          totalAmount,
          paymentMethod,
          paymentReceived,
          changeGiven,
          isVoided ? 'voided' : 'completed',
          createdAt,
          splitCashAmount,
          splitQrisAmount,
          customer ? customer.id : null,
          shift.id,
          JSON.stringify(receiptSnapshot),
          tenant.id,
          outlet.id,
          stampsEarned,
          stampsRedeemed,
          loyaltyRewardDiscount,
          voidedAt,
          isVoided ? owner.id : null,
          voidReason,
          voidRefundMethod,
        ]
      );

      if (saleRes.rows.length === 0) continue;
      inserted.sales += 1;

      if (isVoided) {
        shift.totalVoidedSales += totalAmount;
      } else if (paymentMethod === 'cash') {
        shift.totalCashSales += totalAmount;
      } else if (paymentMethod === 'qris') {
        shift.totalQrisSales += totalAmount;
      } else if (paymentMethod === 'transfer') {
        shift.totalTransferSales += totalAmount;
      } else if (paymentMethod === 'split') {
        shift.totalCashSales += splitCashAmount;
        shift.totalQrisSales += splitQrisAmount;
      }

      for (const line of lines) {
        const p = line.product;
        const itemRes = await client.query(
          `INSERT INTO warung.sale_items (
             sale_id, product_id, qty, unit_price, cost_price_snapshot, subtotal,
             product_name_snapshot, consignment_cost_snapshot, tenant_id, outlet_id
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING id`,
          [
            saleId,
            p.id,
            line.qty,
            line.unitPrice,
            p.cost,
            line.subtotal,
            p.name,
            p.isConsignment ? p.share : null,
            tenant.id,
            outlet.id,
          ]
        );
        inserted.saleItems += 1;
        const saleItemId = itemRes.rows[0].id;

        await client.query(
          `INSERT INTO warung.stock_movements (
             product_id, movement_type, qty_change, reference_id, note,
             created_by, created_at, cost_price_snapshot, tenant_id, outlet_id
           ) VALUES ($1, 'sale', $2, $3, $4, $5, $6, $7, $8, $9)`,
          [p.id, -line.qty, txCode, `Penjualan ${txCode}`, shift.cashier.id, createdAt, p.cost, tenant.id, outlet.id]
        );
        inserted.stockMovements += 1;

        if (isVoided) {
          await client.query(
            `INSERT INTO warung.stock_movements (
               product_id, movement_type, qty_change, reference_id, note,
               created_by, created_at, cost_price_snapshot, tenant_id, outlet_id
             ) VALUES ($1, 'void_return', $2, $3, $4, $5, $6, $7, $8, $9)`,
            [p.id, line.qty, txCode, `Retur void ${txCode}: ${voidReason}`, owner.id, voidedAt, p.cost, tenant.id, outlet.id]
          );
          inserted.stockMovements += 1;
        } else if (p.isConsignment) {
          const isPaid = shift.daysAgo > 10 && rand() < 0.7;
          await client.query(
            `INSERT INTO warung.consignment_ledger (
               sale_item_id, product_id, supplier_name, qty_sold, cost_share,
               total_owed, status, paid_at, created_at, tenant_id, outlet_id
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
            [
              saleItemId,
              p.id,
              p.supplier,
              line.qty,
              p.share,
              line.qty * p.share,
              isPaid ? 'paid' : 'unpaid',
              isPaid ? addDays(createdAt, 3) : null,
              createdAt,
              tenant.id,
              outlet.id,
            ]
          );
          inserted.consignmentLedger += 1;
        }
      }

      if (customer) {
        customer.totalVisits += 1;
        customer.lastVisitAt = createdAt;
        if (stampsRedeemed > 0 && customer.runningBalance >= stampsRedeemed) {
          customer.runningBalance -= stampsRedeemed;
          await client.query(
            `INSERT INTO warung.loyalty_stamp_ledger (
               tenant_id, outlet_id, customer_id, sale_id, entry_type,
               stamps_delta, balance_after, note, created_by, created_at
             ) VALUES ($1, $2, $3, $4, 'redeem', $5, $6, $7, $8, $9)`,
            [
              tenant.id,
              outlet.id,
              customer.id,
              saleId,
              -stampsRedeemed,
              customer.runningBalance,
              `Tukar stempel pada ${txCode}`,
              shift.cashier.id,
              createdAt,
            ]
          );
          inserted.loyaltyLedger += 1;
        }
        if (stampsEarned > 0) {
          customer.runningBalance += stampsEarned;
          customer.lifetimeStamps += stampsEarned;
          await client.query(
            `INSERT INTO warung.loyalty_stamp_ledger (
               tenant_id, outlet_id, customer_id, sale_id, entry_type,
               stamps_delta, balance_after, note, created_by, created_at
             ) VALUES ($1, $2, $3, $4, 'earn', $5, $6, $7, $8, $9)`,
            [
              tenant.id,
              outlet.id,
              customer.id,
              saleId,
              stampsEarned,
              customer.runningBalance,
              `Earn stempel dari ${txCode}`,
              shift.cashier.id,
              createdAt,
            ]
          );
          inserted.loyaltyLedger += 1;
        }
      }
    }

    // Reconcile newly seeded customers to rich target stamp balances (0..58) via manual_adjust
    for (const customer of customers) {
      if (!customer.isNew) continue;
      const delta = customer.targetBalance - customer.runningBalance;
      if (delta !== 0) {
        const finalBalance = customer.runningBalance + delta;
        if (finalBalance >= 0) {
          customer.runningBalance = finalBalance;
          if (delta > 0) customer.lifetimeStamps += delta;
          await client.query(
            `INSERT INTO warung.loyalty_stamp_ledger (
               tenant_id, outlet_id, customer_id, sale_id, entry_type,
               stamps_delta, balance_after, note, created_by, created_at
             ) VALUES ($1, $2, $3, NULL, 'manual_adjust', $4, $5, $6, $7, $8)`,
            [
              tenant.id,
              outlet.id,
              customer.id,
              delta,
              finalBalance,
              'Penyesuaian saldo awal kartu stempel (migrasi data dummy)',
              owner.id,
              addDays(now, -28),
            ]
          );
          inserted.loyaltyLedger += 1;
        }
      }
      await client.query(
        `UPDATE warung.customers
         SET stamp_balance = $1,
             lifetime_stamps = $2,
             total_visits = $3,
             last_visit_at = $4
         WHERE id = $5`,
        [customer.runningBalance, customer.lifetimeStamps, customer.totalVisits, customer.lastVisitAt, customer.id]
      );
    }

    // Reconcile newly seeded closed shift totals
    for (const shift of shifts) {
      if (!shift.isNew) continue;
      const expectedCash =
        shift.startingCash +
        shift.totalCashSales +
        shift.totalCashIn -
        shift.totalCashOut -
        shift.totalCashOpex;
      const hasVariance = shift.idx % 5 === 2;
      const variance = hasVariance ? (shift.idx % 2 === 0 ? -5000 : 10000) : 0;
      const actualCash = Math.max(0, expectedCash + variance);
      const cashDifference = actualCash - expectedCash;

      await client.query(
        `UPDATE warung.cashier_sessions
         SET total_cash_sales = $1,
             total_qris_sales = $2,
             total_transfer_sales = $3,
             total_cash_in = $4,
             total_cash_out = $5,
             total_cash_opex = $6,
             total_voided_sales = $7,
             expected_cash = $8,
             actual_cash = $9,
             cash_difference = $10
         WHERE id = $11`,
        [
          shift.totalCashSales,
          shift.totalQrisSales,
          shift.totalTransferSales,
          shift.totalCashIn,
          shift.totalCashOut,
          shift.totalCashOpex,
          shift.totalVoidedSales,
          expectedCash,
          actualCash,
          cashDifference,
          shift.id,
        ]
      );
    }

    // 10. Owner Notifications (10)
    const p1 = productByIdx.get(14);
    const p2 = productByIdx.get(44);
    const p3 = productByIdx.get(59);
    const p4 = productByIdx.get(20);
    const p5 = productByIdx.get(23);
    const np1 = productByIdx.get(82);
    const np2 = productByIdx.get(83);

    const notifSpecs = [
      {
        key: 1,
        category: 'discount_proposal',
        status: 'pending',
        isRead: false,
        title: `Usulan diskon: ${p1.name}`,
        message: `Staf gudang mengajukan diskon "Flash Sale Snack 20%" (20%) untuk produk "${p1.name}".`,
        meta: {
          operation: 'create',
          discount_id: null,
          product_id: p1.id,
          product_name: p1.name,
          product_barcode: p1.barcode,
          product_sell_price: p1.sell,
          name: 'Flash Sale Snack 20%',
          value_type: 'percentage',
          discount_value: 20,
          is_active: true,
          reason: 'Stok melimpah mendekati jadwal pengiriman baru',
        },
        hoursAgo: 2,
      },
      {
        key: 2,
        category: 'discount_proposal',
        status: 'pending',
        isRead: false,
        title: `Usulan diskon: ${p2.name}`,
        message: `Staf gudang mengajukan diskon "Promo Susu Cepat Habis" (Rp3.500) untuk produk "${p2.name}".`,
        meta: {
          operation: 'create',
          discount_id: null,
          product_id: p2.id,
          product_name: p2.name,
          product_barcode: p2.barcode,
          product_sell_price: p2.sell,
          name: 'Promo Susu Cepat Habis',
          value_type: 'fixed',
          discount_value: 3500,
          is_active: true,
          reason: 'Mendekati tanggal kadaluwarsa (kurang dari 30 hari)',
        },
        hoursAgo: 4,
      },
      {
        key: 3,
        category: 'discount_proposal',
        status: 'pending',
        isRead: false,
        title: `Usulan diskon: ${p3.name}`,
        message: `Staf gudang mengajukan diskon "Bundling Rumah Tangga 10%" (10%) untuk produk "${p3.name}".`,
        meta: {
          operation: 'create',
          discount_id: null,
          product_id: p3.id,
          product_name: p3.name,
          product_barcode: p3.barcode,
          product_sell_price: p3.sell,
          name: 'Bundling Rumah Tangga 10%',
          value_type: 'percentage',
          discount_value: 10,
          is_active: true,
          reason: 'Dorong perputaran stok awal bulan',
        },
        hoursAgo: 6,
      },
      {
        key: 4,
        category: 'discount_proposal',
        status: 'approved',
        isRead: true,
        resolvedBy: owner.id,
        resolutionNote: 'Disetujui untuk weekend promo',
        title: `Disetujui: ${p4.name}`,
        message: `Pengajuan diskon "Pocky Weekend 10%" (10%) telah disetujui pemilik.`,
        meta: {
          operation: 'create',
          discount_id: null,
          product_id: p4.id,
          product_name: p4.name,
          product_barcode: p4.barcode,
          product_sell_price: p4.sell,
          name: 'Pocky Weekend 10%',
          value_type: 'percentage',
          discount_value: 10,
          is_active: true,
          reason: 'Promo akhir pekan',
        },
        hoursAgo: 30,
      },
      {
        key: 5,
        category: 'discount_proposal',
        status: 'rejected',
        isRead: true,
        resolvedBy: owner.id,
        resolutionNote: 'Margin terlalu tipis untuk diskon 30%',
        title: `Ditolak: ${p5.name}`,
        message: `Pengajuan diskon "Cuci Gudang Qtela 30%" (30%) ditolak pemilik.`,
        meta: {
          operation: 'create',
          discount_id: null,
          product_id: p5.id,
          product_name: p5.name,
          product_barcode: p5.barcode,
          product_sell_price: p5.sell,
          name: 'Cuci Gudang Qtela 30%',
          value_type: 'percentage',
          discount_value: 30,
          is_active: true,
          reason: 'Usulan cuci gudang',
        },
        hoursAgo: 48,
      },
      {
        key: 6,
        category: 'warehouse_product_create',
        status: 'info',
        isRead: false,
        title: `SKU baru perlu harga jual: ${np1.name}`,
        message: `Gudang menerima 12 btl "${np1.name}" (HPP Rp48.000). Harap tetapkan harga jual sebelum dibuka di kasir.`,
        meta: { product_id: np1.id, barcode: np1.barcode, cost_price: np1.cost, stock_qty: np1.stock },
        hoursAgo: 3,
      },
      {
        key: 7,
        category: 'warehouse_product_create',
        status: 'info',
        isRead: false,
        title: `SKU baru perlu harga jual: ${np2.name}`,
        message: `Gudang menerima 15 bks "${np2.name}" (HPP Rp32.000). Harap tetapkan harga jual.`,
        meta: { product_id: np2.id, barcode: np2.barcode, cost_price: np2.cost, stock_qty: np2.stock },
        hoursAgo: 8,
      },
      {
        key: 8,
        category: 'warehouse_restock',
        status: 'info',
        isRead: false,
        title: 'Barang masuk: Minyak Goreng Bimoli 1L (+12 pch)',
        message: 'Staf gudang mencatat penerimaan 12 pch dari distributor utama.',
        meta: { product_id: productByIdx.get(27).id, qty_added: 12 },
        hoursAgo: 5,
      },
      {
        key: 9,
        category: 'warehouse_restock',
        status: 'info',
        isRead: true,
        title: 'Barang masuk: Indomie Goreng 1 Dus (+4 dus)',
        message: 'Penerimaan rutin mingguan sudah disimpan di rak grosir.',
        meta: { product_id: productByIdx.get(77).id, qty_added: 4 },
        hoursAgo: 26,
      },
      {
        key: 10,
        category: 'warehouse_restock',
        status: 'info',
        isRead: true,
        title: 'Barang masuk: Aqua Botol 600ml 1 Dus (+6 dus)',
        message: 'Stok kemasan dus siap untuk auto-convert ke eceran.',
        meta: { product_id: productByIdx.get(78).id, qty_added: 6 },
        hoursAgo: 52,
      },
    ];

    for (const n of notifSpecs) {
      const createdAt = new Date(now.getTime() - n.hoursAgo * MS_PER_HOUR);
      const res = await client.query(
        `INSERT INTO warung.owner_notifications (
           id, tenant_id, outlet_id, actor_user_id, actor_name, category,
           title, message, metadata, approval_status, is_read,
           resolved_by, resolved_at, resolution_note, created_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8, $9::jsonb, $10, $11,
           $12, $13, $14, $15
         )
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [
          deterministicUuid(scopeKey, 'notification', n.key),
          tenant.id,
          outlet.id,
          cashier.id,
          'Staf Gudang (Dummy)',
          n.category,
          n.title,
          n.message,
          JSON.stringify(n.meta),
          n.status,
          n.isRead,
          n.resolvedBy || null,
          n.resolvedBy ? new Date(createdAt.getTime() + 2 * MS_PER_HOUR) : null,
          n.resolutionNote || null,
          createdAt,
        ]
      );
      if (res.rows.length > 0) inserted.notifications += 1;
    }

    await client.query('COMMIT');
    console.log(
      JSON.stringify(
        {
          tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name },
          outlet: { id: outlet.id, name: outlet.name },
          actor: { owner: owner.username, cashier: cashier.username },
          inserted,
        },
        null,
        2
      )
    );
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  async function main() {
    const opts = parseArgs(process.argv.slice(2));
    const client = new pg.Client({
      host: process.env.PGHOST || 'localhost',
      port: Number(process.env.PGPORT || 5432),
      user: process.env.POSTGRES_USER,
      password: process.env.POSTGRES_PASSWORD,
      database: process.env.POSTGRES_DB,
      connectionTimeoutMillis: 10000,
    });
    try {
      await client.connect();
      await seedDummyData(client, opts);
    } catch (error) {
      console.error('Seed dummy data failed:', error);
      process.exitCode = 1;
    } finally {
      await client.end();
    }
  }
  main();
}
