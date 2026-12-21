(function (globalScope) {
  'use strict';

  var ESC = '\x1B';
  var GS = '\x1D';
  var DEFAULT_58MM_COLS = 32;
  var DEFAULT_80MM_COLS = 48;
  var BASE64_CHUNK_SIZE = 0x8000;
  var CASH_DRAWER_KICK = '\x1B\x70\x00\x19\x19';
  var WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

  function stripControlBytes(input, maxLength) {
    if (input === null || input === undefined) return '';
    var limit = typeof maxLength === 'number' && maxLength > 0 ? maxLength : 120;
    return String(input)
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/[\x00-\x1F\x7F]/g, '')
      .trim()
      .slice(0, limit);
  }

  function formatRp(amount) {
    var num = Math.round(Number(amount) || 0);
    return 'Rp ' + num.toLocaleString('id-ID');
  }

  function padLine(left, right, width) {
    var w = width || DEFAULT_58MM_COLS;
    var spaces = Math.max(1, w - left.length - right.length);
    return left + ' '.repeat(spaces) + right;
  }

  function bytesToBase64(bytes) {
    if (!bytes || bytes.length === 0) return '';
    var chunks = [];
    for (var i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
      var slice = bytes.subarray(i, i + BASE64_CHUNK_SIZE);
      var binary = '';
      for (var j = 0; j < slice.length; j += 1) {
        binary += String.fromCharCode(slice[j]);
      }
      chunks.push(binary);
    }
    return btoa(chunks.join(''));
  }

  function generateOfflineReceiptCode(nowDate) {
    var base = nowDate instanceof Date ? nowDate : new Date();
    var wib = new Date(base.getTime() + WIB_OFFSET_MS);
    var yy = String(wib.getUTCFullYear()).slice(-2);
    var mm = String(wib.getUTCMonth() + 1).padStart(2, '0');
    var dd = String(wib.getUTCDate()).padStart(2, '0');
    var suffix = '';
    if (globalScope.crypto && typeof globalScope.crypto.getRandomValues === 'function') {
      var buf = new Uint8Array(2);
      globalScope.crypto.getRandomValues(buf);
      suffix = Array.from(buf, function (b) {
        return b.toString(16).padStart(2, '0');
      })
        .join('')
        .toUpperCase();
    } else {
      suffix = Math.floor(Math.random() * 0xffff)
        .toString(16)
        .padStart(4, '0')
        .toUpperCase();
    }
    return 'OFF-' + yy + mm + dd + '-' + suffix;
  }

  function generateEscPosCommands(receipt, charWidth, store, options) {
    var paperWidth = store && Number(store.receipt_paper_width) === 80 ? 80 : 58;
    var width =
      typeof charWidth === 'number' && charWidth > 0
        ? charWidth
        : paperWidth === 80
          ? DEFAULT_80MM_COLS
          : DEFAULT_58MM_COLS;

    var storeName = stripControlBytes(
      (store && store.store_name && String(store.store_name).trim()) || 'FAHINEX POS',
      120
    ).toUpperCase();
    var storeAddr = stripControlBytes(
      (store && store.store_address && String(store.store_address).trim()) || '',
      120
    );
    var storePhone = stripControlBytes(
      (store && store.store_phone && String(store.store_phone).trim()) || '',
      40
    );
    var footer = stripControlBytes(
      (store && store.receipt_footer && String(store.receipt_footer).trim()) ||
        'Terima kasih telah berbelanja!',
      200
    );

    var text = '';
    text += ESC + '@';

    if (options && options.kickCashDrawer) {
      text += CASH_DRAWER_KICK;
    }

    text += ESC + 'a\x01';
    text += ESC + 'E\x01';
    text += storeName + '\n';
    text += ESC + 'E\x00';
    if (storeAddr) text += storeAddr + '\n';
    if (storePhone) text += 'Telp: ' + storePhone + '\n';
    text += '-'.repeat(width) + '\n';

    if (!receipt || receipt.offline_pending !== false) {
      text += ESC + 'a\x01';
      text += ESC + 'E\x01';
      text += '[OFFLINE - MENUNGGU SINKRON]\n';
      text += ESC + 'E\x00';
      text += '-'.repeat(width) + '\n';
    }

    var ts = receipt && receipt.timestamp ? new Date(receipt.timestamp) : new Date();
    var dateStr =
      ts.toLocaleDateString('id-ID') +
      ' ' +
      ts.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

    text += ESC + 'a\x00';
    var codeMax = Math.max(12, width - 4);
    text += 'No: ' + stripControlBytes((receipt && receipt.transaction_code) || '', codeMax) + '\n';
    text += 'Waktu: ' + dateStr + '\n';
    text += 'Kasir: ' + stripControlBytes((receipt && receipt.cashier) || 'Kasir Offline', 64) + '\n';
    if (receipt && receipt.customer_name) {
      text += 'Member: ' + stripControlBytes(receipt.customer_name, 64) + '\n';
    }
    text += '-'.repeat(width) + '\n';

    var items = (receipt && Array.isArray(receipt.items) ? receipt.items : []);
    for (var i = 0; i < items.length; i += 1) {
      var item = items[i];
      text += stripControlBytes(item.name || 'Item', 120) + '\n';
      var qtyPrice = String(item.qty || 1) + ' x ' + formatRp(item.unit_price || 0);
      var subtotal = formatRp(item.subtotal || 0);
      text += padLine(qtyPrice, subtotal, width) + '\n';
    }

    text += '-'.repeat(width) + '\n';
    text += ESC + 'E\x01';
    text += padLine('TOTAL', formatRp((receipt && receipt.total) || 0), width) + '\n';
    text += ESC + 'E\x00';

    if (receipt && Number(receipt.discount) > 0) {
      text += padLine('Hemat', formatRp(receipt.discount), width) + '\n';
    }

    text += padLine('Bayar (Tunai)', formatRp((receipt && receipt.payment_received) || 0), width) + '\n';
    text += padLine('Kembali', formatRp((receipt && receipt.change) || 0), width) + '\n';

    text += '-'.repeat(width) + '\n';
    text += ESC + 'a\x01';
    text += footer + '\n\n\n\n';
    text += GS + 'V\x00';

    return new TextEncoder().encode(text);
  }

  globalScope.FahinexEscPos = {
    CASH_DRAWER_KICK: CASH_DRAWER_KICK,
    stripControlBytes: stripControlBytes,
    formatRp: formatRp,
    bytesToBase64: bytesToBase64,
    generateOfflineReceiptCode: generateOfflineReceiptCode,
    generateEscPosCommands: generateEscPosCommands,
  };
})(typeof window !== 'undefined' ? window : globalThis);
