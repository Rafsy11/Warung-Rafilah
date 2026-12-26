(function () {
  'use strict';

  var rootEl = document.documentElement;
  var storeNameEl = document.getElementById('cd-store-name');
  var footerStoreEl = document.getElementById('cd-footer-store');
  var footerStateEl = document.getElementById('cd-footer-state');
  var statusEl = document.getElementById('cd-status');
  var contextEl = document.getElementById('cd-context-label');
  var line1El = document.getElementById('cd-line1');
  var line2El = document.getElementById('cd-line2');
  var connHintEl = document.getElementById('cd-conn-hint');
  var totalEl = document.getElementById('cd-total');
  var paidEl = document.getElementById('cd-paid');
  var changeEl = document.getElementById('cd-change');

  var currentStoreName = 'Fahinex POS';
  var lastUpdateAt = 0;

  function applyTheme(theme) {
    var mode = String(theme || '').toLowerCase();
    if (mode === 'light') {
      rootEl.classList.remove('dark');
      rootEl.classList.add('light');
    } else if (mode === 'dark') {
      rootEl.classList.remove('light');
      rootEl.classList.add('dark');
    }
  }

  function applyInitialTheme() {
    try {
      var saved = localStorage.getItem('theme');
      if (saved === 'light' || saved === 'dark') {
        applyTheme(saved);
        return;
      }
      var sysDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      applyTheme(sysDark ? 'dark' : 'light');
    } catch (e) {
      applyTheme('dark');
    }
  }

  function applyStoreName(name) {
    var cleaned = name ? String(name).trim() : '';
    if (!cleaned) return;
    currentStoreName = cleaned;
    storeNameEl.textContent = cleaned;
    storeNameEl.setAttribute('title', cleaned);
    footerStoreEl.textContent = cleaned;
    footerStoreEl.setAttribute('title', cleaned);
    document.title = cleaned + ' — Layar Pelanggan';
  }

  function formatRp(val) {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) {
      return '—';
    }
    return 'Rp ' + Math.round(Number(val)).toLocaleString('id-ID');
  }

  function setIdleState(statusText, hintText) {
    statusEl.textContent = statusText || 'SIAGA';
    statusEl.dataset.state = statusText === 'TERPUTUS' ? 'disconnected' : 'standby';
    contextEl.textContent = 'Selamat Datang';
    line1El.textContent = 'Silakan serahkan barang ke kasir';
    line1El.removeAttribute('title');
    line2El.textContent = 'Total belanja akan tampil di layar ini';
    connHintEl.textContent = hintText || 'Menunggu pemindaian dari terminal kasir...';
    footerStateEl.textContent = statusText === 'TERPUTUS' ? 'Terputus dari kasir' : 'Siaga · Menunggu transaksi';
    totalEl.textContent = 'Rp 0';
    paidEl.textContent = '—';
    changeEl.textContent = '—';
  }

  window.__FAHINEX_UPDATE_DISPLAY__ = function (payload) {
    var p = payload || {};
    lastUpdateAt = Date.now();
    if (p.theme) applyTheme(p.theme);
    if (p.store_name) applyStoreName(p.store_name);

    if (p.connected === false) {
      setIdleState('TERPUTUS', 'Koneksi ke terminal kasir terputus. Menunggu sambungan ulang...');
      return;
    }

    var statusStr = p.status ? String(p.status).trim() : '';
    var isPaid = p.paid !== null && p.paid !== undefined;
    statusEl.textContent = statusStr || (isPaid ? 'PEMBAYARAN SELESAI' : 'MELAYANI');
    statusEl.dataset.state = 'active';
    footerStateEl.textContent = 'Terhubung ke kasir';

    if (p.line1 || p.line2) {
      contextEl.textContent = isPaid ? 'Terima Kasih' : 'Informasi Transaksi';
      var l1 = p.line1 ? String(p.line1) : ' ';
      line1El.textContent = l1;
      line1El.setAttribute('title', l1.trim());
      line2El.textContent = p.line2 ? String(p.line2) : ' ';
      connHintEl.textContent = isPaid
        ? 'Terima kasih telah berbelanja di ' + currentStoreName + '.'
        : '';
    } else if (p.item_name) {
      contextEl.textContent = 'Item Dipindai';
      var itemStr = String(p.item_name);
      line1El.textContent = itemStr;
      line1El.setAttribute('title', itemStr);
      line2El.textContent = p.item_price !== null && p.item_price !== undefined
        ? formatRp(p.item_price)
        : '';
      connHintEl.textContent = '';
    } else if (isPaid) {
      contextEl.textContent = 'Terima Kasih';
      line1El.textContent = 'Pembayaran selesai';
      line2El.textContent = p.change !== null && p.change !== undefined
        ? 'Kembalian: ' + formatRp(p.change)
        : 'Terima kasih telah berbelanja di ' + currentStoreName;
      connHintEl.textContent = 'Silakan ambil struk Anda.';
    } else {
      setIdleState('SIAGA', 'Menunggu pemindaian dari terminal kasir...');
      return;
    }

    totalEl.textContent = p.total !== null && p.total !== undefined ? formatRp(p.total) : 'Rp 0';
    paidEl.textContent = formatRp(p.paid);
    changeEl.textContent = formatRp(p.change);
  };

  window.__FAHINEX_CLEAR_DISPLAY__ = function () {
    lastUpdateAt = Date.now();
    setIdleState('SIAGA', 'Menunggu pemindaian dari terminal kasir...');
  };

  applyInitialTheme();
  try {
    var params = new URLSearchParams(window.location.search);
    if (params.get('store')) applyStoreName(params.get('store'));
    if (params.get('theme')) applyTheme(params.get('theme'));
  } catch (e) {}

  if (window.addEventListener) {
    window.addEventListener('storage', function (e) {
      if (e && e.key === 'theme' && (e.newValue === 'light' || e.newValue === 'dark')) {
        applyTheme(e.newValue);
      }
    });
  }

  if (!window.__TAURI_INTERNALS__ && !window.__TAURI__) {
    connHintEl.textContent = 'Mode pratinjau — belum terhubung ke Fahinex POS Desktop.';
  }
  if (!lastUpdateAt) {
    footerStateEl.textContent = 'Siaga · Menunggu transaksi';
  }
})();
