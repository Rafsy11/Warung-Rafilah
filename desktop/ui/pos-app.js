(function () {
  'use strict';

  var MAX_OFFLINE_MANUAL_DISCOUNT_PCT = 25;
  var PERCENT_DIVISOR = 100;
  var SEARCH_DEBOUNCE_MS = 180;
  var KASIR_SEARCH_MIN_CHARS = 2;
  var KASIR_DROPDOWN_LIMIT = 20;
  var BARCODE_DEDUP_MS = 400;
  var OFFLINE_CATALOG_GRID_LIMIT = 200;
  var SERVER_PROBE_INTERVAL_MS = 30000;
  var DELETE_CONFIRM_TIMEOUT_MS = 4000;
  var ESC_CLEAR_CONFIRM_MIN_ITEMS = 2;
  var QUICK_PICK_STORAGE_KEY = 'pos_quick_pick_open';
  var HELD_CARTS_PREFIX = 'fahinex_offline_held_carts:';
  var THEME_STORAGE_KEY = 'theme';
  var DEFAULT_QUICK_CASH = [5000, 10000, 20000, 50000, 100000, 200000];
  var QUICK_CASH_THRESHOLDS = [1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000, 1000000];

  var state = {
    scopeKey: 'default',
    paired: false,
    hasSyncSession: false,
    authRequired: false,
    activeScope: null,
    storeSettings: null,
    outboxSummary: {
      scope_key: 'default',
      queued_count: 0,
      syncing_count: 0,
      conflict_count: 0,
      dead_letter_count: 0,
      synced_count: 0,
    },
    totalPendingAllScopes: 0,
    outboxEntries: [],
    catalog: [],
    catalogCategory: 'Semua',
    quickPickOpen: false,
    searchResults: [],
    searchSelectedIdx: -1,
    browseAllOpen: false,
    cart: [],
    heldCarts: [],
    discount: 0,
    lastReceipt: null,
    kioskState: null,
    desktopConfig: null,
    localReport: null,
    utilityMenuOpen: false,
    accountMenuOpen: false,
    themePreference: 'dark',
    resolvedTheme: 'dark',
    lastBarcodeScan: { code: '', at: 0 },
    serverOnlineDetected: false,
    lastSaleBannerDismissed: false,
    busyCheckout: false,
    busySync: false,
  };

  var searchTimer = null;
  var dropdownTimer = null;
  var clockTimer = null;
  var serverProbeTimer = null;

  var el = {
    storeTitle: document.getElementById('store-title'),
    scopeSubtitle: document.getElementById('scope-subtitle'),
    offlineModeBadge: document.getElementById('offline-mode-badge'),
    headerClock: document.getElementById('pos-header-clock'),
    outboxCount: document.getElementById('outbox-count'),
    btnOpenOutbox: document.getElementById('btn-open-outbox'),
    btnCheckOnline: document.getElementById('btn-check-online'),
    btnCheckOnlineLabel: document.getElementById('btn-check-online-label'),
    utilityMenuContainer: document.getElementById('utility-menu-container'),
    btnUtilityMenu: document.getElementById('btn-utility-menu'),
    utilityMenuPopover: document.getElementById('utility-menu-popover'),
    btnToggleTheme: document.getElementById('btn-toggle-theme'),
    btnToggleThemeLabel: document.getElementById('btn-toggle-theme-label'),
    themeIconSun: document.getElementById('theme-icon-sun'),
    themeIconMoon: document.getElementById('theme-icon-moon'),
    btnThemeSystem: document.getElementById('btn-theme-system'),
    themeSystemActive: document.getElementById('theme-system-active'),
    btnReprintLast: document.getElementById('btn-reprint-last'),
    btnKickDrawer: document.getElementById('btn-kick-drawer'),
    btnKioskToggle: document.getElementById('btn-kiosk-toggle'),
    btnKioskToggleLabel: document.getElementById('btn-kiosk-toggle-label'),
    btnOpenLauncher: document.getElementById('btn-open-launcher'),
    noIpcBanner: document.getElementById('no-ipc-banner'),
    accountMenuContainer: document.getElementById('account-menu-container'),
    accountMenuPopover: document.getElementById('account-menu-popover'),
    accountFullName: document.getElementById('account-full-name'),
    accountMetaLine: document.getElementById('account-meta-line'),
    accountEmailLine: document.getElementById('account-email-line'),
    accountPlanBadge: document.getElementById('account-plan-badge'),
    accountPendingBadge: document.getElementById('account-pending-badge'),
    accountLogoutHint: document.getElementById('account-logout-hint'),
    btnAccountLogout: document.getElementById('btn-account-logout'),
    userProfilePill: document.getElementById('user-profile-pill'),
    userInitials: document.getElementById('user-initials'),
    userDisplayName: document.getElementById('user-display-name'),
    panelPos: document.getElementById('panel-pos'),
    barcodeScanForm: document.getElementById('barcode-scan-form'),
    searchInput: document.getElementById('barcode-search-input'),
    btnClearSearch: document.getElementById('btn-clear-search'),
    btnToggleBarcodeDropdown: document.getElementById('btn-toggle-barcode-dropdown'),
    btnSearchSubmit: document.getElementById('btn-search-submit'),
    searchDropdown: document.getElementById('barcode-search-results-dropdown'),
    searchDropdownTitle: document.getElementById('search-dropdown-title'),
    searchDropdownList: document.getElementById('search-dropdown-list'),
    btnToggleQuickPick: document.getElementById('btn-toggle-quick-pick'),
    quickPickPanel: document.getElementById('quick-pick-panel'),
    quickPickCategories: document.getElementById('quick-pick-categories'),
    btnRefreshCatalog: document.getElementById('btn-refresh-catalog'),
    btnReadScale: document.getElementById('btn-read-scale'),
    scaleWeightBadge: document.getElementById('scale-weight-badge'),
    btnOpenManual: document.getElementById('btn-open-manual'),
    btnHoldCart: document.getElementById('btn-hold-cart'),
    heldCartsStrip: document.getElementById('held-carts-quick-strip'),
    heldCartsLabel: document.getElementById('held-carts-label'),
    heldCartsList: document.getElementById('held-carts-list'),
    catalogMeta: document.getElementById('catalog-meta'),
    catalogList: document.getElementById('catalog-list'),
    lastSaleBanner: document.getElementById('last-sale-banner'),
    lastSaleCode: document.getElementById('last-sale-code'),
    lastSaleTotal: document.getElementById('last-sale-total'),
    lastSalePaid: document.getElementById('last-sale-paid'),
    lastSaleChange: document.getElementById('last-sale-change'),
    btnLastSaleReprint: document.getElementById('btn-last-sale-reprint'),
    btnDismissLastSale: document.getElementById('btn-dismiss-last-sale'),
    cartList: document.getElementById('cart-list'),
    btnClearCart: document.getElementById('btn-clear-cart'),
    summaryDiscountRow: document.getElementById('summary-discount-row'),
    summaryDiscountDisplay: document.getElementById('summary-discount-display'),
    discountSummaryLabel: document.getElementById('discount-summary-label'),
    discountSummaryVal: document.getElementById('discount-summary-val'),
    discountDetails: document.getElementById('pos-discount-details'),
    inputDiscount: document.getElementById('input-discount'),
    btnClearDiscount: document.getElementById('btn-clear-discount'),
    summaryTotal: document.getElementById('summary-total'),
    inputCashReceived: document.getElementById('input-cash-received'),
    quickCashGrid: document.getElementById('quick-cash-grid'),
    btnExactCash: document.getElementById('btn-exact-cash'),
    summaryChange: document.getElementById('summary-change'),
    cashShortfallHint: document.getElementById('cash-shortfall-hint'),
    btnPayCash: document.getElementById('btn-pay-cash'),
    btnPayCashLabel: document.getElementById('btn-pay-cash-label'),
    btnFooterF7: document.getElementById('btn-footer-f7'),
    btnFooterF9: document.getElementById('btn-footer-f9'),
    btnFooterAlta: document.getElementById('btn-footer-alta'),
    btnFooterAltn: document.getElementById('btn-footer-altn'),
    btnFooterF10: document.getElementById('btn-footer-f10'),
    btnFooterEsc: document.getElementById('btn-footer-esc'),
    manualDialog: document.getElementById('manual-item-dialog'),
    manualForm: document.getElementById('manual-item-form'),
    manualName: document.getElementById('manual-name'),
    manualQty: document.getElementById('manual-qty'),
    manualPrice: document.getElementById('manual-price'),
    btnCloseManual: document.getElementById('btn-close-manual'),
    btnCancelManual: document.getElementById('btn-cancel-manual'),
    outboxDialog: document.getElementById('outbox-dialog'),
    btnCloseOutbox: document.getElementById('btn-close-outbox'),
    outboxDailyTxCount: document.getElementById('outbox-daily-tx-count'),
    outboxDailyCashTotal: document.getElementById('outbox-daily-cash-total'),
    outboxDailyPendingCount: document.getElementById('outbox-daily-pending-count'),
    syncScopeLabel: document.getElementById('sync-scope-label'),
    syncSummaryLabel: document.getElementById('sync-summary-label'),
    syncLoginForm: document.getElementById('sync-login-form'),
    syncUsername: document.getElementById('sync-username'),
    syncPin: document.getElementById('sync-pin'),
    btnSyncLogin: document.getElementById('btn-sync-login'),
    shiftRequiredNotice: document.getElementById('shift-required-notice'),
    btnOpenOnlineForShift: document.getElementById('btn-open-online-for-shift'),
    btnSyncNow: document.getElementById('btn-sync-now'),
    btnExportOutboxJson: document.getElementById('btn-export-outbox-json'),
    syncStatusMessage: document.getElementById('sync-status-message'),
    outboxEntriesList: document.getElementById('outbox-entries-list'),
  };

  function getInvoke() {
    var tauri = window.__TAURI__;
    var invoke = tauri && tauri.core && tauri.core.invoke;
    if (typeof invoke === 'function') return invoke;
    var internals = window.__TAURI_INTERNALS__;
    if (internals && typeof internals.invoke === 'function') return internals.invoke;
    return null;
  }

  function hasPendingWorkBeforeLeave() {
    return state.cart.length > 0 || state.heldCarts.length > 0;
  }

  function confirmLeaveIfPending(targetLabel) {
    if (!hasPendingWorkBeforeLeave()) return true;
    var parts = [];
    if (state.cart.length > 0) parts.push(state.cart.length + ' item di keranjang aktif');
    if (state.heldCarts.length > 0) parts.push(state.heldCarts.length + ' transaksi ditahan');
    if (typeof window.confirm !== 'function') return true;
    return window.confirm(
      'Ada ' +
        parts.join(' dan ') +
        '. Meninggalkan halaman kasir offline ke ' +
        (targetLabel || 'halaman lain') +
        ' dapat menghilangkan keranjang aktif. Lanjutkan?'
    );
  }

  function focusBarcodeInput() {
    if (el.searchInput && typeof el.searchInput.focus === 'function') {
      el.searchInput.focus();
    }
  }

  function getScopePendingCount() {
    return (
      Number(state.outboxSummary.queued_count || 0) +
      Number(state.outboxSummary.syncing_count || 0) +
      Number(state.outboxSummary.conflict_count || 0) +
      Number(state.outboxSummary.dead_letter_count || 0)
    );
  }

  function getEffectivePendingAllScopes() {
    return Math.max(Number(state.totalPendingAllScopes || 0), getScopePendingCount());
  }

  function setAccountMenuOpen(open) {
    state.accountMenuOpen = Boolean(open);
    if (el.userProfilePill) {
      el.userProfilePill.setAttribute('aria-expanded', state.accountMenuOpen ? 'true' : 'false');
    }
    if (el.accountMenuPopover) {
      el.accountMenuPopover.classList.toggle('hidden', !state.accountMenuOpen);
    }
  }

  function updateNoIpcUi(missing) {
    if (el.noIpcBanner) {
      el.noIpcBanner.classList.toggle('hidden', !missing);
    }
    if (!missing) return;
    var disableIds = [
      el.btnPayCash,
      el.btnSyncNow,
      el.btnSyncLogin,
      el.btnOpenOnlineForShift,
      el.btnExportOutboxJson,
      el.btnCheckOnline,
      el.btnReprintLast,
      el.btnKickDrawer,
      el.btnKioskToggle,
      el.btnOpenLauncher,
      el.btnReadScale,
      el.btnAccountLogout,
    ];
    for (var i = 0; i < disableIds.length; i += 1) {
      if (disableIds[i]) disableIds[i].disabled = true;
    }
  }

  function safeStorageGet(key) {
    try {
      if (typeof localStorage === 'undefined' || !localStorage) return null;
      return localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }

  function safeStorageSet(key, value) {
    try {
      if (typeof localStorage === 'undefined' || !localStorage) return;
      localStorage.setItem(key, value);
    } catch (e) {}
  }

  function parseMoneyInput(raw) {
    var digits = String(raw || '').replace(/[^0-9]/g, '');
    if (!digits) return 0;
    var num = Number(digits);
    return Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
  }

  function formatMoneyInput(value) {
    var n = Math.max(0, Math.round(Number(value) || 0));
    return n > 0 ? n.toLocaleString('id-ID') : '';
  }

  function formatRp(amount) {
    return 'Rp ' + Math.round(Number(amount) || 0).toLocaleString('id-ID');
  }

  function formatShortDenom(amount) {
    if (amount >= 1000000) return (amount / 1000000) + 'jt';
    if (amount >= 1000) return (amount / 1000) + 'k';
    return String(amount);
  }

  function quickCashOptions(total) {
    if (total <= 0) return DEFAULT_QUICK_CASH.slice();
    var seen = {};
    var opts = [];
    function pushUnique(v) {
      var rounded = Math.round(v);
      if (rounded > 0 && !seen[rounded]) {
        seen[rounded] = true;
        opts.push(rounded);
      }
    }
    pushUnique(total);
    for (var i = 0; i < QUICK_CASH_THRESHOLDS.length; i += 1) {
      var t = QUICK_CASH_THRESHOLDS[i];
      var ceilVal = Math.ceil(total / t) * t;
      if (ceilVal >= total) pushUnique(ceilVal);
    }
    opts.sort(function (a, b) {
      return a - b;
    });
    return opts.slice(0, 6);
  }

  function showToast(message, tone, options) {
    if (window.FahinexToast && typeof window.FahinexToast.show === 'function') {
      return window.FahinexToast.show(message, tone || 'info', options);
    }
    return '';
  }

  function generateUuid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    var bytes = new Uint8Array(16);
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      window.crypto.getRandomValues(bytes);
    } else {
      for (var i = 0; i < 16; i += 1) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    var hex = Array.from(bytes, function (b) {
      return b.toString(16).padStart(2, '0');
    }).join('');
    return (
      hex.slice(0, 8) +
      '-' +
      hex.slice(8, 12) +
      '-' +
      hex.slice(12, 16) +
      '-' +
      hex.slice(16, 20) +
      '-' +
      hex.slice(20, 32)
    );
  }

  function createSvgIcon(paths, size) {
    var s = size || 14;
    if (typeof document.createElementNS !== 'function') {
      var span = document.createElement('span');
      span.textContent = '';
      return span;
    }
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', String(s));
    svg.setAttribute('height', String(s));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (var i = 0; i < paths.length; i += 1) {
      var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', paths[i]);
      svg.appendChild(path);
    }
    return svg;
  }

  function createTrashIcon(size) {
    return createSvgIcon(
      ['M3 6h18', 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6', 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2', 'M10 11v6', 'M14 11v6'],
      size || 14
    );
  }

  function createBarcodeIcon(size) {
    return createSvgIcon(
      ['M3 7V5a2 2 0 0 1 2-2h2', 'M17 3h2a2 2 0 0 1 2 2v2', 'M21 17v2a2 2 0 0 1-2 2h-2', 'M7 21H5a2 2 0 0 1-2-2v-2', 'M8 7v10', 'M12 7v10', 'M17 7v10'],
      size || 22
    );
  }

  // ── Theme Switcher (Dark / Light / System, MWG color-scheme sync) ──
  function applyTheme(pref, persist) {
    var normalized = pref === 'light' || pref === 'system' ? pref : 'dark';
    var sysDark =
      typeof window.matchMedia === 'function' &&
      Boolean(window.matchMedia('(prefers-color-scheme: dark)').matches);
    var resolved = normalized === 'system' ? (sysDark ? 'dark' : 'light') : normalized;
    state.themePreference = normalized;
    state.resolvedTheme = resolved;

    if (persist) {
      safeStorageSet(THEME_STORAGE_KEY, normalized);
    }

    if (typeof document.documentElement !== 'undefined' && document.documentElement && document.documentElement.classList) {
      document.documentElement.classList.toggle('dark', resolved === 'dark');
    }

    if (typeof document.querySelector === 'function') {
      var meta = document.querySelector('meta[name="color-scheme"]');
      if (meta && typeof meta.setAttribute === 'function') {
        meta.setAttribute('content', resolved);
      }
    }

    if (el.btnToggleThemeLabel) {
      el.btnToggleThemeLabel.textContent = resolved === 'dark' ? 'Mode Terang' : 'Mode Gelap';
    }
    if (el.themeIconSun) el.themeIconSun.classList.toggle('hidden', resolved !== 'dark');
    if (el.themeIconMoon) el.themeIconMoon.classList.toggle('hidden', resolved === 'dark');
    if (el.btnThemeSystem) {
      el.btnThemeSystem.setAttribute('aria-checked', normalized === 'system' ? 'true' : 'false');
    }
    if (el.themeSystemActive) {
      el.themeSystemActive.classList.toggle('hidden', normalized !== 'system');
    }
  }

  function startClock() {
    if (typeof document.documentElement === 'undefined' || !el.headerClock) return;
    function tick() {
      var now = new Date();
      try {
        var timeStr = now.toLocaleTimeString('en-US', { hour12: false });
        var dateStr = now.toLocaleDateString('id-ID', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        });
        el.headerClock.textContent = timeStr + ' | ' + dateStr;
      } catch (e) {
        el.headerClock.textContent = now.toTimeString().slice(0, 8);
      }
      clockTimer = setTimeout(tick, 1000);
    }
    if (clockTimer) clearTimeout(clockTimer);
    tick();
  }

  function setUtilityMenuOpen(open) {
    state.utilityMenuOpen = Boolean(open);
    if (el.btnUtilityMenu) {
      el.btnUtilityMenu.setAttribute('aria-expanded', state.utilityMenuOpen ? 'true' : 'false');
    }
    if (el.utilityMenuPopover) {
      el.utilityMenuPopover.classList.toggle('hidden', !state.utilityMenuOpen);
    }
  }

  // Exact price & discount parity with app/lib/pos/cart-stock.ts
  function getTierPrice(qty, basePrice, tiers) {
    if (!Array.isArray(tiers) || tiers.length === 0) {
      return { price: basePrice, name: undefined };
    }
    var activePrice = basePrice;
    var activeName = undefined;
    var maxMinQty = -1;
    for (var i = 0; i < tiers.length; i += 1) {
      var tier = tiers[i];
      var minQty = Number(tier.min_qty);
      if (qty >= minQty && minQty > maxMinQty) {
        maxMinQty = minQty;
        activePrice = Number(tier.tier_price);
        activeName = tier.name;
      }
    }
    return { price: activePrice, name: activeName };
  }

  function computeUnitPrice(qty, basePrice, tiers, activeDiscount) {
    var tierRes = getTierPrice(qty, basePrice, tiers);
    var finalPrice = tierRes.price;

    if (activeDiscount) {
      if (activeDiscount.value_type === 'percentage') {
        finalPrice = Math.max(
          0,
          tierRes.price * (1 - Number(activeDiscount.discount_value) / PERCENT_DIVISOR)
        );
      } else {
        finalPrice = Math.max(0, tierRes.price - Number(activeDiscount.discount_value));
      }
    }

    return {
      unitPrice: Math.round(finalPrice),
      appliedTierName: tierRes.name,
    };
  }

  function computeMaxAllowedDiscount(totalAmount) {
    if (totalAmount <= 0) return 0;
    var pctCap =
      Math.round(((totalAmount * MAX_OFFLINE_MANUAL_DISCOUNT_PCT) / PERCENT_DIVISOR) * 100) / 100;
    return Math.min(totalAmount, pctCap);
  }

  function getCartSubtotal() {
    var total = 0;
    for (var i = 0; i < state.cart.length; i += 1) {
      total += Number(state.cart[i].subtotal || 0);
    }
    return Math.round(total * 100) / 100;
  }

  function getInCartQtyById() {
    var map = {};
    for (var i = 0; i < state.cart.length; i += 1) {
      var it = state.cart[i];
      if (!it.is_manual && it.id) {
        map[it.id] = (map[it.id] || 0) + Number(it.qty || 0);
      }
    }
    return map;
  }

  function loadHeldCarts() {
    var raw = safeStorageGet(HELD_CARTS_PREFIX + state.scopeKey);
    if (!raw) {
      state.heldCarts = [];
      return;
    }
    try {
      var parsed = JSON.parse(raw);
      state.heldCarts = Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      state.heldCarts = [];
    }
  }

  function saveHeldCarts() {
    safeStorageSet(HELD_CARTS_PREFIX + state.scopeKey, JSON.stringify(state.heldCarts));
  }

  function renderHeldCarts() {
    if (!el.heldCartsStrip || !el.heldCartsList || !el.heldCartsLabel) return;
    if (state.heldCarts.length === 0) {
      el.heldCartsStrip.classList.add('hidden');
      el.heldCartsList.replaceChildren();
      return;
    }
    el.heldCartsStrip.classList.remove('hidden');
    el.heldCartsLabel.textContent = 'Ditahan (' + state.heldCarts.length + '):';
    var chips = state.heldCarts.map(function (entry) {
      var wrap = document.createElement('div');
      wrap.className = 'held-cart-chip';

      var itemCount = 0;
      for (var i = 0; i < entry.items.length; i += 1) {
        itemCount += Number(entry.items[i].qty || 0);
      }

      var restoreBtn = document.createElement('button');
      restoreBtn.type = 'button';
      restoreBtn.className = 'held-cart-restore-btn';
      restoreBtn.setAttribute(
        'title',
        'Klik untuk pulihkan "' + entry.label + '" (' + itemCount + ' item · ' + formatRp(entry.total) + ')'
      );
      var restoreLabel = document.createElement('span');
      restoreLabel.className = 'held-cart-label';
      restoreLabel.textContent = entry.label;
      var restoreMeta = document.createElement('span');
      restoreMeta.className = 'held-cart-meta';
      restoreMeta.textContent = '· ' + itemCount + ' item · ' + formatRp(entry.total);
      restoreBtn.appendChild(restoreLabel);
      restoreBtn.appendChild(restoreMeta);
      restoreBtn.addEventListener('click', function () {
        if (state.cart.length > 0) {
          showToast('Selesaikan atau tahan keranjang aktif terlebih dahulu.', 'warning');
          return;
        }
        state.cart = Array.isArray(entry.items) ? entry.items.slice() : [];
        state.discount = Number(entry.discount || 0);
        el.inputDiscount.value = formatMoneyInput(state.discount);
        state.heldCarts = state.heldCarts.filter(function (h) {
          return h.id !== entry.id;
        });
        saveHeldCarts();
        renderHeldCarts();
        renderCart();
        showToast('Transaksi "' + entry.label + '" dipulihkan.', 'info');
      });

      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'held-cart-delete-btn';
      delBtn.setAttribute('aria-label', 'Tutup dan hapus ' + entry.label);
      delBtn.textContent = '×';
      delBtn.addEventListener('click', function () {
        state.heldCarts = state.heldCarts.filter(function (h) {
          return h.id !== entry.id;
        });
        saveHeldCarts();
        renderHeldCarts();
        showToast('Antrean "' + entry.label + '" dihapus.', 'info');
      });

      wrap.appendChild(restoreBtn);
      wrap.appendChild(delBtn);
      return wrap;
    });
    el.heldCartsList.replaceChildren.apply(el.heldCartsList, chips);
  }

  function handleHoldCurrentCart() {
    if (state.cart.length === 0) return;
    var subtotal = getCartSubtotal();
    var total = Math.max(0, Math.round((subtotal - state.discount) * 100) / 100);
    var nextNum = state.heldCarts.length + 1;
    var nowStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    state.heldCarts.push({
      id: 'hold-' + Date.now(),
      label: 'Tahan #' + nextNum + ' (' + nowStr + ')',
      items: state.cart.slice(),
      discount: state.discount,
      total: total,
    });
    saveHeldCarts();
    state.cart = [];
    state.discount = 0;
    el.inputDiscount.value = '';
    renderHeldCarts();
    renderCart();
    showToast('Transaksi diparkir sementara.', 'info');
  }

  function renderLastSaleBanner() {
    if (!el.lastSaleBanner) return;
    var r = state.lastReceipt;
    var shouldShow = Boolean(r && !state.lastSaleBannerDismissed && state.cart.length === 0);
    el.lastSaleBanner.classList.toggle('hidden', !shouldShow);
    if (!shouldShow || !r) return;
    if (el.lastSaleCode) el.lastSaleCode.textContent = r.transaction_code || '—';
    if (el.lastSaleTotal) el.lastSaleTotal.textContent = formatRp(r.total || 0);
    if (el.lastSalePaid) el.lastSalePaid.textContent = formatRp(r.payment_received || 0);
    if (el.lastSaleChange) el.lastSaleChange.textContent = formatRp(r.change || 0);
  }

  function formatOutboxStatusLabel(status) {
    if (status === 'queued') return 'Menunggu';
    if (status === 'syncing') return 'Menyinkronkan';
    if (status === 'conflict') return 'Perlu Dicek';
    if (status === 'dead_letter') return 'Gagal Sync';
    if (status === 'synced') return 'Tersinkron';
    return String(status || 'Menunggu');
  }

  function renderOnlineProbeButton() {
    if (!el.btnCheckOnline) return;
    var isOnline = Boolean(state.serverOnlineDetected);
    el.btnCheckOnline.setAttribute('data-server-online', isOnline ? 'true' : 'false');
    if (el.btnCheckOnlineLabel) {
      el.btnCheckOnlineLabel.textContent = isOnline ? 'Server Online · Kembali' : 'Mode Online';
    }
    el.btnCheckOnline.setAttribute(
      'title',
      isOnline
        ? 'Server sudah kembali online — klik untuk kembali saat siap'
        : 'Cek koneksi dan kembali ke server online'
    );
  }

  function attachDialogBackdropFallback(dialogEl) {
    if (!dialogEl || typeof dialogEl.addEventListener !== 'function') return;
    if (typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype) {
      return;
    }
    dialogEl.addEventListener('click', function (event) {
      if (!event || event.target !== dialogEl) return;
      if (typeof dialogEl.getBoundingClientRect !== 'function') return;
      var rect = dialogEl.getBoundingClientRect();
      var inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside && typeof dialogEl.close === 'function') {
        dialogEl.close();
      }
    });
  }

  function addCatalogProductToCart(product) {
    var maxStock = Math.max(0, Math.floor(Number(product.effective_stock || 0)));
    if (maxStock <= 0) {
      showToast('Stok "' + product.name + '" habis (0).', 'warning');
      return;
    }
    state.lastSaleBannerDismissed = true;

    var basePrice = Number(product.sell_price);
    var tiers = Array.isArray(product.pricing_tiers) ? product.pricing_tiers : [];
    var activeDiscount = product.active_discount || null;

    var existingIndex = state.cart.findIndex(function (item) {
      return !item.is_manual && item.id === product.id;
    });

    if (existingIndex >= 0) {
      var existing = state.cart[existingIndex];
      if (existing.qty >= maxStock) {
        showToast(
          'Stok "' + product.name + '" maksimal tercapai (' + maxStock + ').',
          'warning'
        );
        return;
      }
      var nextQty = existing.qty + 1;
      var nextPriceInfo = computeUnitPrice(nextQty, basePrice, tiers, activeDiscount);
      state.cart[existingIndex] = {
        id: existing.id,
        is_manual: false,
        barcode: product.barcode || '',
        name: product.name,
        qty: nextQty,
        price: nextPriceInfo.unitPrice,
        subtotal: Math.round(nextQty * nextPriceInfo.unitPrice * 100) / 100,
        basePrice: basePrice,
        pricingTiers: tiers,
        activeDiscount: activeDiscount,
        appliedTierName: nextPriceInfo.appliedTierName,
        maxStock: maxStock,
      };
    } else {
      var initPriceInfo = computeUnitPrice(1, basePrice, tiers, activeDiscount);
      state.cart.push({
        id: product.id,
        is_manual: false,
        barcode: product.barcode || '',
        name: product.name,
        qty: 1,
        price: initPriceInfo.unitPrice,
        subtotal: initPriceInfo.unitPrice,
        basePrice: basePrice,
        pricingTiers: tiers,
        activeDiscount: activeDiscount,
        appliedTierName: initPriceInfo.appliedTierName,
        maxStock: maxStock,
      });
    }

    renderCart();
  }

  function decrementProductById(productId) {
    var idx = state.cart.findIndex(function (item) {
      return !item.is_manual && item.id === productId;
    });
    if (idx < 0) return;
    updateCartItemQty(idx, state.cart[idx].qty - 1);
  }

  function updateCartItemQty(index, requestedQty) {
    var item = state.cart[index];
    if (!item) return;

    var normalizedQty = Math.floor(Number(requestedQty));
    if (!Number.isFinite(normalizedQty) || normalizedQty <= 0) {
      state.cart.splice(index, 1);
      renderCart();
      return;
    }

    if (!item.is_manual && typeof item.maxStock === 'number' && normalizedQty > item.maxStock) {
      normalizedQty = item.maxStock;
      showToast('Stok "' + item.name + '" tersisa ' + item.maxStock + ' unit.', 'warning');
    }

    var nextPriceInfo = item.is_manual
      ? { unitPrice: item.price, appliedTierName: undefined }
      : computeUnitPrice(normalizedQty, item.basePrice, item.pricingTiers, item.activeDiscount);

    state.cart[index] = Object.assign({}, item, {
      qty: normalizedQty,
      price: nextPriceInfo.unitPrice,
      subtotal: Math.round(normalizedQty * nextPriceInfo.unitPrice * 100) / 100,
      appliedTierName: nextPriceInfo.appliedTierName,
    });

    renderCart();
  }

  function setOfflineBadgeLabel(text) {
    if (!el.offlineModeBadge) return;
    var labelSpan =
      typeof el.offlineModeBadge.querySelector === 'function'
        ? el.offlineModeBadge.querySelector('.offline-label-long')
        : null;
    if (labelSpan) {
      labelSpan.textContent = text;
    } else {
      el.offlineModeBadge.textContent = text;
    }
    el.offlineModeBadge.setAttribute('title', text);
  }

  function renderHeader() {
    var storeName =
      (state.storeSettings && state.storeSettings.store_name) ||
      (state.activeScope && state.activeScope.tenant_name) ||
      'Fahinex POS';
    el.storeTitle.textContent = storeName;
    if (typeof el.storeTitle.setAttribute === 'function') {
      el.storeTitle.setAttribute('title', storeName);
    }

    var userLabel = 'Kasir';
    var outletLabel = '';
    if (state.paired && state.activeScope) {
      outletLabel = state.activeScope.outlet_name || state.activeScope.outlet_id || '';
      userLabel = state.activeScope.full_name || state.activeScope.username || 'Kasir';
      var subtitleText = outletLabel + ' · ' + userLabel;
      el.scopeSubtitle.textContent = subtitleText;
      if (typeof el.scopeSubtitle.setAttribute === 'function') {
        el.scopeSubtitle.setAttribute('title', subtitleText);
      }
      if (el.userProfilePill) {
        el.userProfilePill.setAttribute('title', subtitleText);
      }
      setOfflineBadgeLabel('Offline · Tunai');
    } else {
      var unpairSub = 'Belum dipasangkan · Mode manual';
      el.scopeSubtitle.textContent = unpairSub;
      if (typeof el.scopeSubtitle.setAttribute === 'function') {
        el.scopeSubtitle.setAttribute('title', unpairSub);
      }
      if (el.userProfilePill) {
        el.userProfilePill.setAttribute('title', 'Belum dipasangkan — klik untuk menu akun');
      }
      setOfflineBadgeLabel('Offline · Tunai');
    }

    var pendingTotal = getScopePendingCount();
    var pendingAll = getEffectivePendingAllScopes();
    var hasConflict =
      Number(state.outboxSummary.conflict_count || 0) +
        Number(state.outboxSummary.dead_letter_count || 0) >
      0;

    if (el.accountFullName) {
      var fullNameText = state.paired ? userLabel : 'Belum Login';
      el.accountFullName.textContent = fullNameText;
      if (typeof el.accountFullName.setAttribute === 'function') {
        el.accountFullName.setAttribute('title', fullNameText);
      }
    }
    if (el.accountMetaLine) {
      var metaText = '';
      if (state.paired && state.activeScope) {
        var uname = state.activeScope.username ? '@' + state.activeScope.username : '';
        metaText = [uname, outletLabel].filter(Boolean).join(' · ');
      } else {
        metaText = 'Mode kasir offline lokal (manual)';
      }
      el.accountMetaLine.textContent = metaText;
      if (typeof el.accountMetaLine.setAttribute === 'function') {
        el.accountMetaLine.setAttribute('title', metaText);
      }
    }
    if (el.accountEmailLine) {
      var email = state.activeScope && state.activeScope.user_email;
      el.accountEmailLine.textContent = email || '';
      if (typeof el.accountEmailLine.setAttribute === 'function') {
        el.accountEmailLine.setAttribute('title', email || '');
      }
      el.accountEmailLine.classList.toggle('hidden', !email);
    }
    if (el.accountPlanBadge) {
      var planLabel = state.activeScope && state.activeScope.plan_label;
      el.accountPlanBadge.textContent = planLabel || '';
      if (typeof el.accountPlanBadge.setAttribute === 'function') {
        el.accountPlanBadge.setAttribute('title', planLabel || '');
      }
      el.accountPlanBadge.classList.toggle('hidden', !planLabel);
    }
    if (el.accountPendingBadge) {
      el.accountPendingBadge.textContent = pendingAll + ' transaksi belum sinkron';
      el.accountPendingBadge.classList.toggle('hidden', pendingAll <= 0);
    }
    if (el.accountLogoutHint) {
      var showLogoutGuard = (state.paired || state.hasSyncSession) && pendingAll > 0;
      el.accountLogoutHint.textContent = showLogoutGuard
        ? 'Sinkronkan ' + pendingAll + ' transaksi tertunda sebelum logout.'
        : '';
      el.accountLogoutHint.classList.toggle('hidden', !showLogoutGuard);
    }
    if (el.btnAccountLogout) {
      var showLogout = state.paired || state.hasSyncSession;
      el.btnAccountLogout.classList.toggle('hidden', !showLogout);
      el.btnAccountLogout.disabled = pendingAll > 0 || !getInvoke();
      el.btnAccountLogout.title =
        pendingAll > 0
          ? 'Sinkronkan ' + pendingAll + ' transaksi tertunda sebelum logout.'
          : 'Logout & bersihkan cache katalog lokal';
    }

    if (el.userDisplayName) {
      el.userDisplayName.textContent = userLabel;
      if (typeof el.userDisplayName.setAttribute === 'function') {
        el.userDisplayName.setAttribute('title', userLabel);
      }
    }
    if (el.userInitials) {
      var words = String(userLabel).trim().split(/\s+/);
      var initials =
        words.length >= 2
          ? (words[0].charAt(0) + words[1].charAt(0)).toUpperCase()
          : String(userLabel).slice(0, 2).toUpperCase();
      el.userInitials.textContent = initials || 'CA';
    }

    el.outboxCount.textContent = String(pendingTotal);
    el.outboxCount.classList.toggle('has-pending', pendingTotal > 0 && !hasConflict);
    el.outboxCount.classList.toggle('has-conflict', hasConflict);

    if (state.kioskState) {
      var kioskLabel = state.kioskState.kiosk_mode ? 'Keluar Kiosk' : 'Mode Kiosk';
      if (el.btnKioskToggleLabel) {
        el.btnKioskToggleLabel.textContent = kioskLabel;
      } else if (el.btnKioskToggle) {
        el.btnKioskToggle.textContent = kioskLabel;
      }
    }
  }

  function renderQuickPickCategories() {
    if (!el.quickPickCategories) return;
    var catSet = { Semua: true };
    var cats = ['Semua'];
    for (var i = 0; i < state.catalog.length; i += 1) {
      var c = String((state.catalog[i] && state.catalog[i].category) || '').trim();
      if (c && !catSet[c]) {
        catSet[c] = true;
        cats.push(c);
      }
    }
    if (!catSet[state.catalogCategory]) {
      state.catalogCategory = 'Semua';
    }
    var pills = cats.map(function (cat) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'cat-pill chip-ellipsis-expand';
      b.setAttribute('aria-pressed', cat === state.catalogCategory ? 'true' : 'false');
      b.setAttribute('title', cat);
      b.textContent = cat;
      b.addEventListener('click', function () {
        state.catalogCategory = cat;
        renderCatalog();
      });
      return b;
    });
    el.quickPickCategories.replaceChildren.apply(el.quickPickCategories, pills);
  }

  function renderCatalog() {
    renderQuickPickCategories();
    if (!state.paired) {
      var info = document.createElement('div');
      info.className = 'empty-state';
      info.textContent =
        'Belum terhubung ke akun toko — gunakan "Item Manual (Alt+N)" atau login di menu Sinkron.';
      el.catalogList.replaceChildren(info);
      el.catalogMeta.textContent = 'Belum terhubung';
      return;
    }

    var filtered =
      state.catalogCategory === 'Semua'
        ? state.catalog
        : state.catalog.filter(function (p) {
            return String((p && p.category) || '').trim() === state.catalogCategory;
          });

    el.catalogMeta.classList.remove('catalog-meta-warning');
    var catalogIncomplete = Boolean(state.activeScope && state.activeScope.catalog_incomplete);
    if (catalogIncomplete) {
      var expectedTotal = Number(state.activeScope.catalog_expected_total || 0);
      var syncedTotal = state.catalog.length;
      el.catalogMeta.textContent =
        expectedTotal > 0
          ? 'Katalog belum lengkap (' + syncedTotal + '/' + expectedTotal + ')'
          : 'Katalog belum lengkap (' + syncedTotal + ' produk)';
      el.catalogMeta.classList.add('catalog-meta-warning');
    } else {
      el.catalogMeta.textContent =
        filtered.length >= OFFLINE_CATALOG_GRID_LIMIT
          ? filtered.length + '+ produk · cari untuk lainnya'
          : filtered.length + ' produk';
    }
    if (filtered.length === 0) {
      var empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'Tidak ada produk di kategori ini.';
      el.catalogList.replaceChildren(empty);
      return;
    }

    var inCartById = getInCartQtyById();
    var nodes = filtered.map(function (prod) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quick-pick-card';
      var stock = Math.max(0, Math.floor(Number(prod.effective_stock || 0)));
      var inCartQty = inCartById[prod.id] || 0;
      var remaining = Math.max(0, stock - inCartQty);
      var outOfStock = stock <= 0;
      var atMax = !outOfStock && remaining <= 0;
      if (outOfStock || atMax) {
        btn.disabled = true;
      }

      var top = document.createElement('span');
      top.className = 'quick-pick-top';

      var title = document.createElement('span');
      title.className = 'quick-pick-name';
      title.textContent = prod.name;
      title.setAttribute('title', prod.name);
      top.appendChild(title);

      if (inCartQty > 0) {
        var qtyBadge = document.createElement('span');
        qtyBadge.className = 'quick-pick-qty-badge';
        qtyBadge.textContent = inCartQty + 'x';
        top.appendChild(qtyBadge);
      }

      var foot = document.createElement('span');
      foot.className = 'quick-pick-foot';

      var priceSpan = document.createElement('span');
      priceSpan.className = 'quick-pick-price';
      var preview = computeUnitPrice(
        1,
        Number(prod.sell_price),
        prod.pricing_tiers,
        prod.active_discount
      );
      priceSpan.textContent = formatRp(preview.unitPrice);

      var stockSpan = document.createElement('span');
      stockSpan.className = 'quick-pick-stock';
      if (outOfStock) {
        stockSpan.className += ' is-out';
        stockSpan.textContent = 'Habis';
      } else if (atMax) {
        stockSpan.className += ' is-max';
        stockSpan.textContent = 'Maks (' + stock + ')';
      } else {
        stockSpan.textContent = 'Sisa ' + remaining;
      }

      foot.appendChild(priceSpan);
      foot.appendChild(stockSpan);
      btn.appendChild(top);
      btn.appendChild(foot);

      btn.addEventListener('click', function () {
        addCatalogProductToCart(prod);
      });
      btn.addEventListener('contextmenu', function (ev) {
        if (inCartQty <= 0) return;
        if (typeof ev.preventDefault === 'function') ev.preventDefault();
        decrementProductById(prod.id);
      });
      return btn;
    });

    el.catalogList.replaceChildren.apply(el.catalogList, nodes);
  }

  function syncQuickPickVisibility() {
    if (el.quickPickPanel) {
      el.quickPickPanel.classList.toggle('hidden', !state.quickPickOpen);
    }
    if (el.btnToggleQuickPick) {
      el.btnToggleQuickPick.setAttribute('aria-pressed', state.quickPickOpen ? 'true' : 'false');
    }
  }

  function hideSearchDropdown() {
    state.searchResults = [];
    state.searchSelectedIdx = -1;
    state.browseAllOpen = false;
    if (el.searchDropdown) el.searchDropdown.classList.add('hidden');
    if (el.searchInput) el.searchInput.setAttribute('aria-expanded', 'false');
    if (el.btnToggleBarcodeDropdown) el.btnToggleBarcodeDropdown.setAttribute('aria-expanded', 'false');
  }

  function renderSearchDropdown() {
    if (!el.searchDropdown || !el.searchDropdownList) return;
    var query = el.searchInput.value.trim();
    var showEmptyHint =
      !state.browseAllOpen && query.length >= KASIR_SEARCH_MIN_CHARS && state.searchResults.length === 0;

    if (state.searchResults.length === 0 && !showEmptyHint) {
      el.searchDropdown.classList.add('hidden');
      el.searchInput.setAttribute('aria-expanded', 'false');
      if (el.btnToggleBarcodeDropdown) el.btnToggleBarcodeDropdown.setAttribute('aria-expanded', 'false');
      return;
    }

    el.searchDropdown.classList.remove('hidden');
    el.searchInput.setAttribute('aria-expanded', 'true');
    if (el.btnToggleBarcodeDropdown) el.btnToggleBarcodeDropdown.setAttribute('aria-expanded', 'true');

    if (showEmptyHint) {
      if (el.searchDropdownTitle) el.searchDropdownTitle.textContent = 'Hasil pencarian (0)';
      var missBtn = document.createElement('button');
      missBtn.type = 'button';
      missBtn.className = 'search-option';
      var leftMiss = document.createElement('div');
      leftMiss.className = 'search-option-left';
      var missTitle = document.createElement('div');
      missTitle.style.fontWeight = '600';
      missTitle.style.fontSize = '0.75rem';
      missTitle.style.overflowWrap = 'anywhere';
      missTitle.textContent = 'Produk "' + query + '" tidak ditemukan';
      var missSub = document.createElement('div');
      missSub.className = 'search-option-meta';
      missSub.textContent = 'Klik untuk tambah sebagai item manual';
      leftMiss.appendChild(missTitle);
      leftMiss.appendChild(missSub);
      missBtn.appendChild(leftMiss);
      missBtn.addEventListener('click', function () {
        hideSearchDropdown();
        openManualDialogWithName(query);
      });
      el.searchDropdownList.replaceChildren(missBtn);
      return;
    }

    if (el.searchDropdownTitle) {
      el.searchDropdownTitle.textContent =
        state.browseAllOpen && query.length < KASIR_SEARCH_MIN_CHARS
          ? 'Pilihan barang katalog (' + state.searchResults.length + ')'
          : 'Hasil pencarian (' + state.searchResults.length + ')';
    }

    var inCartById = getInCartQtyById();
    var optionNodes = state.searchResults.map(function (prod, idx) {
      var opt = document.createElement('button');
      opt.type = 'button';
      opt.className = 'search-option';
      opt.setAttribute('role', 'option');
      opt.setAttribute('aria-selected', idx === state.searchSelectedIdx ? 'true' : 'false');

      var stock = Math.max(0, Math.floor(Number(prod.effective_stock || 0)));
      var remaining = Math.max(0, stock - (inCartById[prod.id] || 0));
      if (remaining <= 0) {
        opt.setAttribute('aria-disabled', 'true');
      }

      var left = document.createElement('div');
      left.className = 'search-option-left';
      var nameEl = document.createElement('div');
      nameEl.className = 'search-option-name';
      nameEl.textContent = prod.name;
      nameEl.setAttribute('title', prod.name);
      var metaEl = document.createElement('div');
      metaEl.className = 'search-option-meta';
      metaEl.textContent =
        (prod.barcode || 'Tanpa barcode') +
        ' · ' +
        (stock <= 0 ? 'Stok habis' : remaining <= 0 ? 'Maks di keranjang' : 'Sisa: ' + remaining);
      left.appendChild(nameEl);
      left.appendChild(metaEl);

      var priceEl = document.createElement('span');
      priceEl.className = 'mono search-option-price';
      priceEl.textContent = formatRp(Number(prod.sell_price || 0));

      opt.appendChild(left);
      opt.appendChild(priceEl);
      opt.addEventListener('click', function () {
        addCatalogProductToCart(prod);
        el.searchInput.value = '';
        if (el.btnClearSearch) el.btnClearSearch.classList.add('hidden');
        hideSearchDropdown();
      });
      return opt;
    });
    el.searchDropdownList.replaceChildren.apply(el.searchDropdownList, optionNodes);
  }

  async function querySearchDropdown(query, forceBrowse) {
    if (!state.paired) {
      state.searchResults = [];
      state.searchSelectedIdx = -1;
      renderSearchDropdown();
      return;
    }
    var trimmed = String(query || '').trim();
    if (!forceBrowse && trimmed.length < KASIR_SEARCH_MIN_CHARS) {
      hideSearchDropdown();
      return;
    }
    var invoke = getInvoke();
    if (!invoke) return;
    try {
      var rows = await invoke('offline_search_products', {
        scopeKey: state.scopeKey,
        query: trimmed,
        limit: KASIR_DROPDOWN_LIMIT,
      });
      state.searchResults = Array.isArray(rows) ? rows : [];
      state.searchSelectedIdx = state.searchResults.length > 0 && !forceBrowse ? 0 : -1;
      renderSearchDropdown();
    } catch (e) {
      state.searchResults = [];
      renderSearchDropdown();
    }
  }

  function syncCustomerDisplay(payload) {
    var invoke = getInvoke();
    var mode = state.desktopConfig && state.desktopConfig.customer_display_mode;
    if (!invoke || !mode || mode === 'off') return;
    void invoke('update_customer_display', { payload: payload }).catch(function () {});
  }

  function renderQuickCashGrid(finalTotal, received) {
    if (!el.quickCashGrid) return;
    var options = quickCashOptions(finalTotal);
    var btns = options.map(function (amount, idx) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'quick-cash-btn';
      if (idx === 0) {
        b.id = 'btn-exact-cash';
        el.btnExactCash = b;
      }
      if (received > 0 && received === amount) {
        b.className += ' is-active';
      }
      b.textContent =
        finalTotal > 0 && amount === finalTotal ? 'Uang Pas' : formatShortDenom(amount);
      b.addEventListener('click', function () {
        el.inputCashReceived.value = formatMoneyInput(amount);
        renderSummary();
        if (el.inputCashReceived && typeof el.inputCashReceived.focus === 'function') {
          el.inputCashReceived.focus();
        }
      });
      return b;
    });
    el.quickCashGrid.replaceChildren.apply(el.quickCashGrid, btns);
  }

  function renderSummary() {
    var subtotal = getCartSubtotal();
    var maxAllowed = computeMaxAllowedDiscount(subtotal);
    var requestedDiscount = parseMoneyInput(el.inputDiscount.value);
    if (requestedDiscount > maxAllowed) {
      state.discount = maxAllowed;
      el.inputDiscount.value = formatMoneyInput(maxAllowed);
      if (subtotal > 0) {
        showToast(
          'Diskon manual offline maksimal ' + MAX_OFFLINE_MANUAL_DISCOUNT_PCT + '%.',
          'warning'
        );
      }
    } else {
      state.discount = requestedDiscount;
    }

    var finalTotal = Math.max(0, Math.round((subtotal - state.discount) * 100) / 100);
    var received = parseMoneyInput(el.inputCashReceived.value);
    var change = received - finalTotal;

    if (el.summaryDiscountRow) {
      el.summaryDiscountRow.classList.toggle('hidden', state.discount <= 0);
    }
    if (el.summaryDiscountDisplay) {
      el.summaryDiscountDisplay.textContent = '- ' + formatRp(state.discount);
    }
    if (el.discountSummaryLabel) {
      el.discountSummaryLabel.textContent =
        state.discount > 0 ? 'Diskon diterapkan' : 'Tambahkan diskon manual';
    }
    if (el.discountSummaryVal) {
      var isDiscOpen = Boolean(el.discountDetails && el.discountDetails.open);
      el.discountSummaryVal.textContent =
        state.discount > 0 ? formatRp(state.discount) : (isDiscOpen ? '−' : '+');
    }
    if (el.btnClearDiscount) {
      el.btnClearDiscount.classList.toggle('hidden', state.discount <= 0);
    }

    el.summaryTotal.textContent = formatRp(finalTotal);

    if (received <= 0) {
      el.summaryChange.textContent = '—';
      el.summaryChange.className = '';
    } else if (change >= 0) {
      el.summaryChange.textContent = formatRp(change);
      el.summaryChange.className = change > 0 ? 'is-positive' : '';
    } else {
      el.summaryChange.textContent = formatRp(0);
      el.summaryChange.className = 'is-short';
    }

    if (el.cashShortfallHint) {
      var isShort = finalTotal > 0 && received > 0 && received < finalTotal;
      el.cashShortfallHint.classList.toggle('hidden', !isShort);
      if (isShort) {
        el.cashShortfallHint.textContent = 'Kurang ' + formatRp(finalTotal - received);
      }
    }

    var canPay = !state.busyCheckout && state.cart.length > 0 && received >= finalTotal;
    el.btnPayCash.disabled = !canPay;
    if (el.btnPayCashLabel) {
      el.btnPayCashLabel.textContent = state.busyCheckout
        ? 'Memproses...'
        : finalTotal > 0
          ? 'Bayar ' + formatRp(finalTotal)
          : 'Proses Bayar';
    }

    renderQuickCashGrid(finalTotal, received);

    if (state.cart.length > 0) {
      var lastItem = state.cart[state.cart.length - 1];
      syncCustomerDisplay({
        line1: '',
        line2: '',
        item_name: lastItem.name + ' x' + lastItem.qty,
        item_price: lastItem.subtotal,
        total: finalTotal,
        paid: null,
        change: null,
        status: 'MELAYANI',
      });
    }
  }

  function syncCartActionControls() {
    var hasItems = state.cart.length > 0;
    if (el.btnHoldCart) el.btnHoldCart.classList.toggle('hidden', !hasItems);
    if (el.btnClearCart) el.btnClearCart.classList.toggle('hidden', !hasItems);
  }

  function renderCart() {
    syncCartActionControls();
    renderLastSaleBanner();

    if (state.cart.length === 0) {
      state.discount = 0;
      el.inputDiscount.value = '';
      var empty = document.createElement('div');
      empty.className = 'cart-empty-state';
      empty.appendChild(createBarcodeIcon(22));
      var title = document.createElement('p');
      title.className = 'cart-empty-title';
      title.textContent = 'Scan barcode atau ketik nama barang untuk mulai';
      var hints = document.createElement('p');
      hints.className = 'cart-empty-hints';
      var s1 = document.createElement('span');
      s1.textContent = 'Cari ';
      var k1 = document.createElement('kbd');
      k1.className = 'kbd';
      k1.textContent = 'F7';
      s1.appendChild(k1);
      var dot = document.createElement('span');
      dot.textContent = '·';
      var s2 = document.createElement('span');
      s2.textContent = 'Item manual ';
      var k2 = document.createElement('kbd');
      k2.className = 'kbd';
      k2.textContent = 'Alt+N';
      s2.appendChild(k2);
      hints.appendChild(s1);
      hints.appendChild(dot);
      hints.appendChild(s2);
      empty.appendChild(title);
      empty.appendChild(hints);
      el.cartList.replaceChildren(empty);
      renderCatalog();
      renderSummary();
      return;
    }

    var rowGroups = state.cart.map(function (item, index) {
      var hasCap = !item.is_manual && typeof item.maxStock === 'number';
      var isOut = hasCap && item.maxStock <= 0;
      var isAtMax = hasCap && item.qty >= item.maxStock;
      var isAtMin = item.qty <= 1;

      var group = document.createElement('div');
      group.className = 'cart-row-group';

      // Desktop 5-Column Grid Row
      var row = document.createElement('article');
      row.className = 'cart-table-view cart-row-desktop';

      var barcodeCol = document.createElement('div');
      barcodeCol.className = 'cart-row-barcode';
      var barcodeText = item.is_manual ? 'MANUAL' : item.barcode || '—';
      barcodeCol.textContent = barcodeText;
      barcodeCol.setAttribute('title', barcodeText);

      var nameCol = document.createElement('div');
      nameCol.className = 'cart-row-name-wrap';
      var nameEl = document.createElement('span');
      nameEl.className = 'cart-row-name';
      nameEl.textContent = item.name;
      nameEl.setAttribute('title', item.name);
      nameCol.appendChild(nameEl);

      var badges = document.createElement('div');
      badges.className = 'cart-row-badges';
      if (item.appliedTierName) {
        var tierSpan = document.createElement('span');
        tierSpan.className = 'cart-tier-tag';
        tierSpan.textContent = item.appliedTierName;
        tierSpan.setAttribute('title', item.appliedTierName);
        badges.appendChild(tierSpan);
      }
      if (item.activeDiscount) {
        var promoSpan = document.createElement('span');
        promoSpan.className = 'cart-tier-tag';
        var promoText = 'Promo: ' + item.activeDiscount.name;
        promoSpan.textContent = promoText;
        promoSpan.setAttribute('title', promoText);
        badges.appendChild(promoSpan);
      }
      if (hasCap) {
        var stockSpan = document.createElement('span');
        stockSpan.className =
          'cart-stock-hint' + (isOut ? ' is-out' : isAtMax ? ' is-max' : '');
        stockSpan.textContent = isOut
          ? 'Stok habis'
          : isAtMax
            ? 'Maks: ' + item.maxStock
            : 'Stok: ' + item.maxStock;
        badges.appendChild(stockSpan);
      }
      if (badges.children.length > 0) {
        nameCol.appendChild(badges);
      }

      var qtyCol = document.createElement('div');
      qtyCol.className = 'qty-stepper-wrap';
      var stepper = document.createElement('div');
      stepper.className = 'qty-stepper fahinex-input-group';

      var decBtn = document.createElement('button');
      decBtn.type = 'button';
      decBtn.className = 'qty-step-btn' + (isAtMin ? ' is-remove' : '');
      decBtn.textContent = '−';
      decBtn.setAttribute(
        'aria-label',
        isAtMin ? 'Hapus ' + item.name + ' dari keranjang' : 'Kurangi jumlah ' + item.name
      );
      decBtn.setAttribute(
        'title',
        isAtMin ? 'Kurangi ke 0 (hapus dari keranjang)' : 'Kurangi jumlah'
      );
      decBtn.addEventListener('click', function () {
        updateCartItemQty(index, item.qty - 1);
      });

      var qtyInput = document.createElement('input');
      qtyInput.type = 'text';
      qtyInput.className = 'qty-step-input';
      qtyInput.value = String(item.qty);
      qtyInput.setAttribute('inputmode', 'numeric');
      qtyInput.setAttribute('aria-label', 'Jumlah ' + item.name);
      qtyInput.addEventListener('change', function () {
        var parsed = parseMoneyInput(qtyInput.value);
        updateCartItemQty(index, parsed > 0 ? parsed : item.qty);
      });
      qtyInput.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          var parsed = parseMoneyInput(qtyInput.value);
          updateCartItemQty(index, parsed > 0 ? parsed : item.qty);
        }
      });

      var incBtn = document.createElement('button');
      incBtn.type = 'button';
      incBtn.className = 'qty-step-btn';
      incBtn.textContent = '+';
      incBtn.setAttribute('aria-label', 'Tambah jumlah ' + item.name);
      if (isAtMax) incBtn.setAttribute('aria-disabled', 'true');
      incBtn.addEventListener('click', function () {
        updateCartItemQty(index, item.qty + 1);
      });

      stepper.appendChild(decBtn);
      stepper.appendChild(qtyInput);
      stepper.appendChild(incBtn);
      qtyCol.appendChild(stepper);

      var priceCol = document.createElement('div');
      priceCol.className = 'cart-row-price';
      priceCol.textContent = formatRp(item.price);

      var subCol = document.createElement('div');
      subCol.className = 'cart-row-subtotal';
      var subText = document.createElement('span');
      subText.textContent = formatRp(item.subtotal);
      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'cart-del-btn';
      delBtn.setAttribute('aria-label', 'Hapus ' + item.name);
      delBtn.setAttribute('title', 'Hapus barang');
      delBtn.appendChild(createTrashIcon(14));
      delBtn.addEventListener('click', function () {
        state.cart.splice(index, 1);
        renderCart();
      });
      subCol.appendChild(subText);
      subCol.appendChild(delBtn);

      row.appendChild(barcodeCol);
      row.appendChild(nameCol);
      row.appendChild(qtyCol);
      row.appendChild(priceCol);
      row.appendChild(subCol);

      // Compact Mobile Card View
      var mobileCard = document.createElement('article');
      mobileCard.className = 'cart-card-view cart-row-mobile';
      var mTop = document.createElement('div');
      mTop.className = 'cart-mobile-top';
      var mName = document.createElement('div');
      mName.className = 'cart-row-name';
      mName.textContent = item.name;
      mName.setAttribute('title', item.name);
      var mDel = document.createElement('button');
      mDel.type = 'button';
      mDel.className = 'cart-del-btn';
      mDel.setAttribute('aria-label', 'Hapus ' + item.name);
      mDel.appendChild(createTrashIcon(15));
      mDel.addEventListener('click', function () {
        state.cart.splice(index, 1);
        renderCart();
      });
      mTop.appendChild(mName);
      mTop.appendChild(mDel);

      var mBot = document.createElement('div');
      mBot.className = 'cart-mobile-bottom';
      var mPrice = document.createElement('span');
      mPrice.className = 'cart-row-price';
      mPrice.textContent = formatRp(item.price);

      var mRight = document.createElement('div');
      mRight.style.display = 'inline-flex';
      mRight.style.alignItems = 'center';
      mRight.style.gap = '0.5rem';

      var mStepper = document.createElement('div');
      mStepper.className = 'qty-stepper fahinex-input-group';

      var mDecBtn = document.createElement('button');
      mDecBtn.type = 'button';
      mDecBtn.className = 'qty-step-btn' + (isAtMin ? ' is-remove' : '');
      mDecBtn.textContent = '−';
      mDecBtn.setAttribute(
        'aria-label',
        isAtMin ? 'Hapus ' + item.name + ' dari keranjang' : 'Kurangi jumlah ' + item.name
      );
      mDecBtn.setAttribute(
        'title',
        isAtMin ? 'Kurangi ke 0 (hapus dari keranjang)' : 'Kurangi jumlah'
      );
      mDecBtn.addEventListener('click', function () {
        updateCartItemQty(index, item.qty - 1);
      });

      var mQtySpan = document.createElement('span');
      mQtySpan.className = 'mono';
      mQtySpan.style.minWidth = '1.5rem';
      mQtySpan.style.textAlign = 'center';
      mQtySpan.style.fontSize = '0.75rem';
      mQtySpan.style.fontWeight = '700';
      mQtySpan.textContent = String(item.qty);

      var mIncBtn = document.createElement('button');
      mIncBtn.type = 'button';
      mIncBtn.className = 'qty-step-btn';
      mIncBtn.textContent = '+';
      mIncBtn.setAttribute('aria-label', 'Tambah jumlah ' + item.name);
      if (isAtMax) mIncBtn.setAttribute('aria-disabled', 'true');
      mIncBtn.addEventListener('click', function () {
        updateCartItemQty(index, item.qty + 1);
      });

      mStepper.appendChild(mDecBtn);
      mStepper.appendChild(mQtySpan);
      mStepper.appendChild(mIncBtn);

      var mSub = document.createElement('span');
      mSub.className = 'mono';
      mSub.style.fontWeight = '700';
      mSub.textContent = formatRp(item.subtotal);

      mRight.appendChild(mStepper);
      mRight.appendChild(mSub);
      mBot.appendChild(mPrice);
      mBot.appendChild(mRight);

      mobileCard.appendChild(mTop);
      mobileCard.appendChild(mBot);

      group.appendChild(row);
      group.appendChild(mobileCard);
      return group;
    });

    el.cartList.replaceChildren.apply(el.cartList, rowGroups);
    renderCatalog();
    renderSummary();
  }

  async function refreshCatalog(query) {
    var invoke = getInvoke();
    if (!invoke || !state.paired) {
      renderCatalog();
      return;
    }
    try {
      var items = await invoke('offline_search_products', {
        scopeKey: state.scopeKey,
        query: String(query || ''),
        limit: OFFLINE_CATALOG_GRID_LIMIT,
      });
      state.catalog = Array.isArray(items) ? items : [];
      renderCatalog();
    } catch (err) {
      showToast('Gagal memuat katalog lokal: ' + String(err), 'error');
    }
  }

  async function loadBootstrap(scopeKeyOverride) {
    var invoke = getInvoke();
    if (!invoke) {
      updateNoIpcUi(true);
      renderHeader();
      renderCatalog();
      renderCart();
      return;
    }
    updateNoIpcUi(false);
    try {
      var results = await Promise.all([
        invoke('offline_get_bootstrap', { scopeKey: scopeKeyOverride || null }),
        invoke('get_kiosk_state').catch(function () {
          return null;
        }),
        invoke('get_desktop_config').catch(function () {
          return null;
        }),
      ]);

      var boot = results[0];
      state.kioskState = results[1];
      state.desktopConfig = results[2];

      state.paired = Boolean(boot && boot.paired);
      state.hasSyncSession = Boolean(boot && boot.has_sync_session);
      state.activeScope = (boot && boot.active_scope) || null;
      state.storeSettings = (boot && boot.store_settings) || null;
      state.outboxSummary = (boot && boot.outbox_summary) || state.outboxSummary;
      state.totalPendingAllScopes = Number(
        (boot && boot.total_pending_outbox_all_scopes) || 0
      );
      state.scopeKey =
        (state.activeScope && state.activeScope.scope_key) ||
        (state.outboxSummary && state.outboxSummary.scope_key) ||
        'default';

      loadHeldCarts();
      renderHeldCarts();

      if (el.btnReadScale && state.desktopConfig) {
        el.btnReadScale.classList.toggle('hidden', !state.desktopConfig.scale_enabled);
      }

      renderHeader();
      await refreshCatalog(el.searchInput.value);
      renderCart();
    } catch (err) {
      showToast('Gagal memuat bootstrap offline: ' + String(err), 'error');
    }
  }

  async function printReceiptNative(receipt, kickCashDrawer) {
    var invoke = getInvoke();
    if (!invoke || !window.FahinexEscPos) return;
    try {
      var bytes = window.FahinexEscPos.generateEscPosCommands(
        receipt,
        undefined,
        state.storeSettings || {},
        { kickCashDrawer: Boolean(kickCashDrawer) }
      );
      var payloadBase64 = window.FahinexEscPos.bytesToBase64(bytes);
      await invoke('print_raw_escpos', {
        payloadBase64: payloadBase64,
        overrideConfig: null,
      });
    } catch (err) {
      showToast('Struk gagal dicetak (transaksi tetap tersimpan): ' + String(err), 'warning');
    }
  }

  async function handleCheckoutCash() {
    if (state.busyCheckout || state.cart.length === 0) return;
    var invoke = getInvoke();
    if (!invoke) return;

    var subtotal = getCartSubtotal();
    var discount = Math.min(state.discount, computeMaxAllowedDiscount(subtotal));
    var finalTotal = Math.max(0, Math.round((subtotal - discount) * 100) / 100);
    var received = parseMoneyInput(el.inputCashReceived.value);
    if (received < finalTotal) {
      showToast('Uang tunai diterima kurang dari total tagihan.', 'error');
      el.inputCashReceived.focus();
      return;
    }

    var changeGiven = Math.max(0, Math.round((received - finalTotal) * 100) / 100);
    var checkoutKey = generateUuid();
    var offlineCode = window.FahinexEscPos
      ? window.FahinexEscPos.generateOfflineReceiptCode(new Date())
      : 'OFF-' + Date.now().toString(36).toUpperCase();
    var cashierName =
      (state.activeScope && (state.activeScope.full_name || state.activeScope.username)) ||
      'Kasir Offline';

    var payloadItems = state.cart.map(function (item) {
      if (item.is_manual) {
        return {
          product_id: null,
          is_manual: true,
          custom_name: item.name,
          quantity: item.qty,
          unit_price: item.price,
          subtotal: item.subtotal,
          barcode: null,
          name: item.name,
        };
      }
      return {
        product_id: item.id,
        is_manual: false,
        custom_name: null,
        quantity: item.qty,
        unit_price: item.price,
        subtotal: item.subtotal,
        barcode: item.barcode || null,
        name: item.name,
      };
    });

    state.busyCheckout = true;
    renderSummary();
    try {
      var result = await invoke('offline_checkout_cash', {
        input: {
          scope_key: state.scopeKey,
          checkout_key: checkoutKey,
          offline_receipt_code: offlineCode,
          cashier_name: cashierName,
          total_amount: subtotal,
          discount: discount,
          payment_received: received,
          change_given: changeGiven,
          items: payloadItems,
          customer_id: null,
          redeem_loyalty_reward: false,
        },
      });

      var receipt = {
        transaction_code:
          (result && result.entry && result.entry.offline_receipt_code) || offlineCode,
        cashier: cashierName,
        items: state.cart.map(function (i) {
          return {
            name: i.name,
            qty: i.qty,
            unit_price: i.price,
            subtotal: i.subtotal,
          };
        }),
        total: finalTotal,
        discount: discount,
        payment_received: received,
        change: changeGiven,
        timestamp: new Date().toISOString(),
        offline_pending: true,
      };
      state.lastReceipt = receipt;
      state.lastSaleBannerDismissed = false;

      syncCustomerDisplay({
        line1: 'TERIMA KASIH',
        line2: 'Kembali: ' + formatRp(changeGiven),
        item_name: null,
        item_price: null,
        total: finalTotal,
        paid: received,
        change: changeGiven,
        status: 'LUNAS TUNAI',
      });

      await printReceiptNative(receipt, true);

      state.cart = [];
      state.discount = 0;
      el.inputDiscount.value = '';
      el.inputCashReceived.value = '';

      await loadBootstrap(state.scopeKey);
      renderLastSaleBanner();
      focusBarcodeInput();
      showToast(
        'Lunas (' +
          receipt.transaction_code +
          ') · Kembalian ' +
          formatRp(changeGiven) +
          ' — tersimpan di perangkat.',
        'success'
      );
    } catch (err) {
      showToast('Gagal menyimpan transaksi offline: ' + String(err), 'error');
    } finally {
      state.busyCheckout = false;
      renderSummary();
    }
  }

  async function handleScannedBarcode(rawCode) {
    var code = String(rawCode || '').trim();
    if (!code) return;
    var now = Date.now();
    if (
      state.lastBarcodeScan.code === code &&
      now - state.lastBarcodeScan.at < BARCODE_DEDUP_MS
    ) {
      return;
    }
    state.lastBarcodeScan = { code: code, at: now };

    var invoke = getInvoke();
    if (!invoke || !state.paired) {
      showToast('Hubungkan / pasangkan akun terlebih dahulu untuk scan katalog.', 'warning');
      return;
    }
    try {
      var exact = await invoke('offline_lookup_barcode', {
        scopeKey: state.scopeKey,
        barcode: code,
      });
      if (exact) {
        addCatalogProductToCart(exact);
        el.searchInput.value = '';
        hideSearchDropdown();
        await refreshCatalog('');
      } else {
        showToast('Barcode "' + code + '" tidak ditemukan di katalog lokal.', 'warning');
      }
    } catch (err) {
      showToast('Gagal memproses scan barcode: ' + String(err), 'error');
    }
  }

  async function handleBarcodeOrSearchSubmit() {
    var raw = el.searchInput.value.trim();
    if (!raw) {
      await refreshCatalog('');
      return;
    }
    if (state.searchResults.length > 0 && state.searchSelectedIdx >= 0) {
      var picked = state.searchResults[state.searchSelectedIdx];
      if (picked) {
        addCatalogProductToCart(picked);
        el.searchInput.value = '';
        if (el.btnClearSearch) el.btnClearSearch.classList.add('hidden');
        hideSearchDropdown();
        return;
      }
    }
    var invoke = getInvoke();
    if (!invoke || !state.paired) {
      showToast('Hubungkan / pasangkan akun terlebih dahulu untuk scan katalog.', 'warning');
      return;
    }

    try {
      var now = Date.now();
      var exact = await invoke('offline_lookup_barcode', {
        scopeKey: state.scopeKey,
        barcode: raw,
      });
      if (exact) {
        if (
          state.lastBarcodeScan.code === raw &&
          now - state.lastBarcodeScan.at < BARCODE_DEDUP_MS
        ) {
          el.searchInput.value = '';
          return;
        }
        state.lastBarcodeScan = { code: raw, at: now };
        addCatalogProductToCart(exact);
        el.searchInput.value = '';
        if (el.btnClearSearch) el.btnClearSearch.classList.add('hidden');
        hideSearchDropdown();
        await refreshCatalog('');
        return;
      }
      await refreshCatalog(raw);
      await querySearchDropdown(raw, false);
    } catch (err) {
      showToast('Gagal mencari produk: ' + String(err), 'error');
    }
  }

  async function handleReadScaleWeight() {
    var invoke = getInvoke();
    if (!invoke) return;
    try {
      var reading = await invoke('read_scale_weight', { overrideConfig: null });
      if (el.scaleWeightBadge) {
        el.scaleWeightBadge.textContent =
          Number(reading.weight_kg).toFixed(3) +
          ' kg' +
          (reading.stable ? '' : ' (~)');
        el.scaleWeightBadge.classList.remove('hidden');
      }
      if (Number(reading.weight_kg) > 0 && state.cart.length > 0) {
        var lastIdx = state.cart.length - 1;
        var targetItem = state.cart[lastIdx];
        var nextQty = Math.max(1, Math.round(Number(reading.weight_kg)));
        updateCartItemQty(lastIdx, nextQty);
        showToast(
          'Berat ' +
            Number(reading.weight_kg).toFixed(3) +
            ' kg diterapkan ke "' +
            targetItem.name +
            '" (qty ' +
            nextQty +
            ').',
          'success'
        );
      } else {
        showToast(
          'Berat timbangan: ' + Number(reading.weight_kg).toFixed(3) + ' kg.',
          'info'
        );
      }
    } catch (err) {
      showToast('Gagal membaca timbangan: ' + String(err), 'error');
    }
  }

  function reprintOutboxEntry(entry) {
    var snap = entry && entry.receipt_snapshot;
    if (!snap) {
      showToast('Snapshot struk tidak tersedia untuk entri ini.', 'warning');
      return;
    }
    var receipt = {
      transaction_code: entry.offline_receipt_code,
      cashier: snap.cashier || 'Kasir Offline',
      items: Array.isArray(snap.items) ? snap.items : [],
      total: Number(snap.total || 0),
      discount: Number(snap.discount || 0),
      payment_received: Number(snap.payment_received || snap.total || 0),
      change: Number(snap.change || 0),
      timestamp: entry.created_at || new Date().toISOString(),
      offline_pending: entry.status !== 'synced',
    };
    void printReceiptNative(receipt, false);
    showToast('Mencetak ulang struk ' + entry.offline_receipt_code + '.', 'info');
  }

  function exportOutboxJson() {
    var entries = Array.isArray(state.outboxEntries) ? state.outboxEntries : [];
    if (entries.length === 0) {
      showToast('Tidak ada transaksi antrean untuk diekspor.', 'info');
      return;
    }
    var dateStamp = new Date().toISOString().slice(0, 10);
    var payload = JSON.stringify(
      {
        exported_at: new Date().toISOString(),
        scope_key: state.scopeKey,
        count: entries.length,
        entries: entries,
      },
      null,
      2
    );
    try {
      var blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'fahinex-outbox-' + dateStamp + '.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast('Antrean diekspor ke fahinex-outbox-' + dateStamp + '.json.', 'success');
    } catch (err) {
      showToast('Gagal mengekspor JSON antrean: ' + String(err), 'error');
    }
  }

  async function refreshOutboxDialog() {
    var invoke = getInvoke();
    if (!invoke) return;

    try {
      var results = await Promise.all([
        invoke('outbox_list_sales', {
          scopeKey: state.scopeKey,
          includeSynced: false,
        }),
        invoke('outbox_summary', { scopeKey: state.scopeKey }),
        invoke('offline_get_local_daily_report', { scopeKey: state.scopeKey }).catch(function () {
          return null;
        }),
      ]);
      var entries = Array.isArray(results[0]) ? results[0] : [];
      var summary = results[1];
      var report = results[2];
      state.outboxEntries = entries;
      state.outboxSummary = summary || state.outboxSummary;
      state.localReport = report;
      renderHeader();

      if (el.outboxDailyTxCount) {
        el.outboxDailyTxCount.textContent = String((report && report.tx_count) || 0);
      }
      if (el.outboxDailyCashTotal) {
        el.outboxDailyCashTotal.textContent = formatRp((report && report.total_cash_sales) || 0);
      }
      if (el.outboxDailyPendingCount) {
        el.outboxDailyPendingCount.textContent = String(getEffectivePendingAllScopes());
      }

      var scopeLabel =
        state.paired && state.activeScope
          ? state.activeScope.outlet_name || state.activeScope.outlet_id || 'Terhubung'
          : 'Belum terhubung';
      el.syncScopeLabel.textContent =
        scopeLabel +
        (state.authRequired
          ? ' (Login ulang diperlukan)'
          : state.hasSyncSession
            ? ' (Siap sinkron)'
            : ' (Belum login)');

      var queuedCnt = Number(state.outboxSummary.queued_count || 0);
      var syncingCnt = Number(state.outboxSummary.syncing_count || 0);
      var conflictCnt = Number(state.outboxSummary.conflict_count || 0);
      var deadCnt = Number(state.outboxSummary.dead_letter_count || 0);
      var pendingCnt = queuedCnt + syncingCnt + conflictCnt + deadCnt;
      var summaryParts = [];
      if (pendingCnt === 0) {
        summaryParts.push('Semua sudah sinkron');
      } else {
        if (queuedCnt + syncingCnt > 0) summaryParts.push(queuedCnt + syncingCnt + ' menunggu');
        if (conflictCnt > 0) summaryParts.push(conflictCnt + ' perlu dicek');
        if (deadCnt > 0) summaryParts.push(deadCnt + ' gagal sync');
      }
      if (state.activeScope && state.activeScope.catalog_incomplete) {
        var expCat = Number(state.activeScope.catalog_expected_total || 0);
        summaryParts.push(
          expCat > 0
            ? 'Katalog belum lengkap (' + state.catalog.length + '/' + expCat + ')'
            : 'Katalog belum lengkap'
        );
      }
      el.syncSummaryLabel.textContent = summaryParts.join(' · ');

      var isOfflineBrowser = typeof navigator !== 'undefined' && navigator.onLine === false;
      el.btnSyncNow.disabled =
        state.busySync || !state.paired || !state.hasSyncSession || pendingCnt === 0 || isOfflineBrowser;
      if (el.btnExportOutboxJson) {
        el.btnExportOutboxJson.disabled = entries.length === 0;
      }

      var needReauth = Boolean(state.authRequired || !state.hasSyncSession);
      el.syncLoginForm.classList.toggle('hidden', !needReauth);
      if (needReauth && el.syncUsername && state.activeScope && state.activeScope.username) {
        el.syncUsername.value = state.activeScope.username;
        el.syncUsername.readOnly = getEffectivePendingAllScopes() > 0;
      } else if (el.syncUsername) {
        el.syncUsername.readOnly = false;
      }

      if (!entries || entries.length === 0) {
        var empty = document.createElement('div');
        empty.className = 'empty-state';
        empty.textContent = 'Tidak ada transaksi tunai offline di antrean.';
        el.outboxEntriesList.replaceChildren(empty);
        return;
      }

      var cards = entries.map(function (entry) {
        var card = document.createElement('div');
        card.className = 'outbox-card';

        var head = document.createElement('div');
        head.className = 'outbox-card-head';

        var codeEl = document.createElement('span');
        codeEl.className = 'mono';
        codeEl.style.fontWeight = '700';
        codeEl.textContent = entry.offline_receipt_code;

        var statusBadge = document.createElement('span');
        statusBadge.className = 'outbox-status-badge';
        statusBadge.setAttribute('data-status', String(entry.status || 'queued'));
        statusBadge.textContent = formatOutboxStatusLabel(entry.status);
        codeEl.appendChild(statusBadge);

        var totalEl = document.createElement('span');
        totalEl.className = 'mono';
        totalEl.style.fontWeight = '700';
        totalEl.textContent = formatRp(
          (entry.receipt_snapshot && entry.receipt_snapshot.total) || 0
        );

        head.appendChild(codeEl);
        head.appendChild(totalEl);
        card.appendChild(head);

        var itemsSummary = document.createElement('div');
        itemsSummary.className = 'hint outbox-items-summary';
        var itemNames =
          entry.receipt_snapshot && Array.isArray(entry.receipt_snapshot.items)
            ? entry.receipt_snapshot.items
                .map(function (it) {
                  return it.name + ' (' + it.qty + 'x)';
                })
                .join(', ')
            : '';
        itemsSummary.textContent = itemNames;
        itemsSummary.setAttribute('title', itemNames);
        card.appendChild(itemsSummary);

        if (entry.last_error) {
          var errEl = document.createElement('div');
          errEl.className = 'hint';
          errEl.style.color = 'var(--error)';
          errEl.textContent =
            (entry.conflict_code ? '[' + entry.conflict_code + '] ' : '') + entry.last_error;
          card.appendChild(errEl);
        }

        var actions = document.createElement('div');
        actions.className = 'outbox-card-actions';

        var printBtn = document.createElement('button');
        printBtn.type = 'button';
        printBtn.className = 'btn';
        printBtn.textContent = 'Cetak Ulang';
        printBtn.addEventListener('click', function () {
          reprintOutboxEntry(entry);
        });
        actions.appendChild(printBtn);

        if (entry.status === 'conflict' || entry.status === 'dead_letter') {
          var retryBtn = document.createElement('button');
          retryBtn.type = 'button';
          retryBtn.className = 'btn';
          retryBtn.textContent = 'Antrekan Ulang';
          retryBtn.addEventListener('click', async function () {
            try {
              await invoke('outbox_requeue_entry', { checkoutKey: entry.checkout_key });
              await refreshOutboxDialog();
              showToast('Transaksi diantrekan ulang untuk sinkronisasi.', 'info');
            } catch (err) {
              showToast(String(err), 'error');
            }
          });
          actions.appendChild(retryBtn);
        }

        var delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-danger';
        delBtn.textContent = 'Hapus';
        var resetTimer = null;
        delBtn.addEventListener('click', async function () {
          if (delBtn.dataset.confirmDelete !== '1') {
            delBtn.dataset.confirmDelete = '1';
            delBtn.textContent = 'Yakin Hapus?';
            delBtn.classList.add('btn-danger-confirm');
            if (resetTimer) clearTimeout(resetTimer);
            resetTimer = setTimeout(function () {
              delBtn.dataset.confirmDelete = '0';
              delBtn.textContent = 'Hapus';
              delBtn.classList.remove('btn-danger-confirm');
            }, DELETE_CONFIRM_TIMEOUT_MS);
            return;
          }
          if (resetTimer) clearTimeout(resetTimer);
          try {
            await invoke('outbox_delete_sale', { checkoutKey: entry.checkout_key });
            await refreshOutboxDialog();
            showToast('Entri dihapus dari daftar sinkronisasi.', 'info');
          } catch (err) {
            showToast(String(err), 'error');
          }
        });
        actions.appendChild(delBtn);

        card.appendChild(actions);
        return card;
      });

      el.outboxEntriesList.replaceChildren.apply(el.outboxEntriesList, cards);
    } catch (err) {
      showToast('Gagal memuat antrean outbox: ' + String(err), 'error');
    }
  }

  async function handleSyncLogin(event) {
    event.preventDefault();
    var invoke = getInvoke();
    if (!invoke || state.busySync) return;

    var username = el.syncUsername.value.trim();
    var pin = el.syncPin.value;
    if (!username || !pin) return;

    state.busySync = true;
    el.btnSyncLogin.disabled = true;
    el.syncStatusMessage.textContent = 'Menghubungkan ke server & mengunduh katalog...';
    try {
      var res = await invoke('offline_sync_login', { username: username, pin: pin });
      state.authRequired = false;
      el.syncPin.value = '';
      el.syncStatusMessage.textContent = res.message || 'Login & sinkronisasi katalog berhasil.';
      await loadBootstrap((res.scope && res.scope.scope_key) || null);
      await refreshOutboxDialog();
      showToast('Perangkat berhasil dipasangkan dan katalog disinkronkan.', 'success');
    } catch (err) {
      el.syncStatusMessage.textContent = String(err);
      showToast('Login sinkronisasi gagal: ' + String(err), 'error');
    } finally {
      state.busySync = false;
      el.btnSyncLogin.disabled = false;
    }
  }

  async function handleSyncNow() {
    var invoke = getInvoke();
    if (!invoke || state.busySync) return;

    state.busySync = true;
    el.btnSyncNow.disabled = true;
    if (el.shiftRequiredNotice) el.shiftRequiredNotice.classList.add('hidden');
    el.syncStatusMessage.textContent = 'Menyinkronkan antrean & memperbarui katalog...';
    try {
      var report = await invoke('offline_sync_now', { scopeKey: state.scopeKey });
      el.syncStatusMessage.textContent = (report && report.message) || 'Sinkronisasi selesai.';
      if (report && report.status === 'shift_required') {
        if (el.shiftRequiredNotice) el.shiftRequiredNotice.classList.remove('hidden');
        showToast('Buka shift kasir di Mode Online terlebih dahulu.', 'warning');
      } else if (report && report.status === 'auth_required') {
        state.authRequired = true;
        state.hasSyncSession = false;
        el.syncLoginForm.classList.remove('hidden');
        showToast('Silakan login ulang untuk melanjutkan sinkronisasi.', 'warning');
      } else if (report && report.status === 'subscription_expired') {
        var expMsg =
          (report && report.message) ||
          'Masa aktif langganan berakhir. Antrean transaksi tetap aman di perangkat ini — perpanjang langganan untuk melanjutkan sinkronisasi.';
        el.syncStatusMessage.textContent = expMsg;
        showToast(expMsg, 'warning');
      } else if (report && report.status === 'synced') {
        state.authRequired = false;
        if (report.synced_count > 0) {
          showToast(report.synced_count + ' transaksi berhasil disinkronkan.', 'success');
        }
      } else if (report && report.catalog_incomplete) {
        showToast(
          (report.message || 'Katalog offline belum lengkap. Silakan sinkronkan ulang.'),
          'warning'
        );
      } else if (report && report.synced_count > 0) {
        showToast(report.synced_count + ' transaksi berhasil disinkronkan.', 'success');
      }
      await loadBootstrap(state.scopeKey);
      await refreshOutboxDialog();
    } catch (err) {
      el.syncStatusMessage.textContent = String(err);
      showToast('Sinkronisasi gagal: ' + String(err), 'error');
    } finally {
      state.busySync = false;
      el.btnSyncNow.disabled = false;
    }
  }

  async function handleSyncLogout() {
    var invoke = getInvoke();
    if (!invoke || state.busySync) return;
    var pendingAll = getEffectivePendingAllScopes();
    if (pendingAll > 0) {
      var guardMsg =
        'Sinkronkan ' + pendingAll + ' transaksi offline tertunda sebelum logout.';
      showToast(guardMsg, 'error');
      if (el.syncStatusMessage) el.syncStatusMessage.textContent = guardMsg;
      return;
    }
    state.busySync = true;
    try {
      var serverUrl = (state.desktopConfig && state.desktopConfig.server_url) || null;
      var result = await invoke('offline_sync_logout', { serverUrl: serverUrl });
      state.authRequired = false;
      state.cart = [];
      state.catalog = [];
      if (el.shiftRequiredNotice) el.shiftRequiredNotice.classList.add('hidden');
      var remaining =
        result && typeof result.pending_outbox_remaining === 'number'
          ? result.pending_outbox_remaining
          : 0;
      var msg =
        'Sesi sinkron & cache katalog dibersihkan.' +
        (remaining > 0 ? ' ' + remaining + ' transaksi antrean tetap aman di SQLite.' : '');
      if (result && result.warning) {
        msg += ' (' + result.warning + ')';
      }
      el.syncStatusMessage.textContent = msg;
      await loadBootstrap('default');
      await refreshOutboxDialog();
      showToast(msg, 'info');
    } catch (err) {
      showToast('Gagal logout: ' + String(err), 'error');
    } finally {
      state.busySync = false;
    }
  }

  async function handleToggleKiosk() {
    var invoke = getInvoke();
    if (!invoke) return;
    var currentlyEnabled = Boolean(state.kioskState && state.kioskState.kiosk_mode);
    if (
      currentlyEnabled &&
      state.kioskState &&
      state.kioskState.pin_configured &&
      typeof window.dispatchEvent === 'function' &&
      typeof CustomEvent === 'function'
    ) {
      window.dispatchEvent(new CustomEvent('fahinex-kiosk-exit-request', { detail: { action: 'kiosk' } }));
      return;
    }
    try {
      var updated = await invoke('set_kiosk_mode', {
        enabled: !currentlyEnabled,
        alwaysOnTop: state.kioskState ? state.kioskState.kiosk_always_on_top : null,
        hideDecorations: state.kioskState ? state.kioskState.kiosk_hide_decorations : null,
        shortcutGuard: state.kioskState ? state.kioskState.kiosk_shortcut_guard : null,
      });
      state.kioskState = updated;
      renderHeader();
      showToast(
        updated.kiosk_mode
          ? 'Mode Kiosk aktif (tekan Ctrl+Shift+K untuk keluar).'
          : 'Mode Kiosk dimatikan.',
        'info'
      );
    } catch (err) {
      showToast('Gagal mengubah mode Kiosk: ' + String(err), 'error');
    }
  }

  async function probeServerOnlineQuietly() {
    var invoke = getInvoke();
    if (!invoke || state.busyCheckout || state.busySync) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      state.serverOnlineDetected = false;
      renderOnlineProbeButton();
      return;
    }
    var targetUrl =
      (state.desktopConfig && state.desktopConfig.server_url) || 'http://localhost:3000';
    try {
      var health = await invoke('check_server_health', { serverUrl: targetUrl });
      state.serverOnlineDetected = Boolean(health && health.ok);
    } catch (err) {
      state.serverOnlineDetected = false;
    }
    renderOnlineProbeButton();
  }

  function startPassiveServerProbe() {
    if (serverProbeTimer) clearTimeout(serverProbeTimer);
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('online', function () {
        void probeServerOnlineQuietly();
      });
      window.addEventListener('offline', function () {
        state.serverOnlineDetected = false;
        renderOnlineProbeButton();
      });
    }
    function scheduleNext() {
      serverProbeTimer = setTimeout(async function () {
        await probeServerOnlineQuietly();
        scheduleNext();
      }, SERVER_PROBE_INTERVAL_MS);
    }
    scheduleNext();
  }

  async function handleCheckServerOnline() {
    var invoke = getInvoke();
    if (!invoke) return;
    var targetUrl =
      (state.desktopConfig && state.desktopConfig.server_url) || 'http://localhost:3000';
    try {
      var health = await invoke('check_server_health', { serverUrl: targetUrl });
      if (health && health.ok) {
        if (!confirmLeaveIfPending('mode server online')) return;
        window.location.replace(targetUrl.replace(/\/+$/, ''));
      } else {
        showToast(
          (health && health.message) || 'Server masih offline. Tetap di mode kasir offline.',
          'warning'
        );
      }
    } catch (err) {
      showToast('Server belum terjangkau: ' + String(err), 'warning');
    }
  }

  function openManualDialogWithName(initialName) {
    el.manualForm.reset();
    el.manualQty.value = '1';
    if (initialName) el.manualName.value = initialName;
    el.manualDialog.showModal();
    el.manualName.focus();
  }

  function handleReprintAction() {
    if (!state.lastReceipt) {
      showToast('Belum ada struk transaksi offline di sesi ini.', 'info');
      return;
    }
    void printReceiptNative(state.lastReceipt, false);
  }

  function handleKickDrawerAction() {
    var invoke = getInvoke();
    if (!invoke) return;
    void invoke('open_cash_drawer', { overrideConfig: null })
      .then(function () {
        showToast('Perintah buka laci kasir terkirim.', 'success');
      })
      .catch(function (err) {
        showToast('Gagal membuka laci: ' + String(err), 'error');
      });
  }

  function handleEscapeAction() {
    if (state.accountMenuOpen) {
      setAccountMenuOpen(false);
      return;
    }
    if (state.utilityMenuOpen) {
      setUtilityMenuOpen(false);
      return;
    }
    if (state.searchResults.length > 0 || state.browseAllOpen) {
      hideSearchDropdown();
      return;
    }
    if (
      typeof document.querySelector === 'function' &&
      document.querySelector('dialog[open]')
    ) {
      return;
    }
    if (state.cart.length > 0) {
      if (
        state.cart.length >= ESC_CLEAR_CONFIRM_MIN_ITEMS &&
        typeof window.confirm === 'function' &&
        !window.confirm('Kosongkan ' + state.cart.length + ' item di keranjang?')
      ) {
        return;
      }
      state.cart = [];
      renderCart();
      focusBarcodeInput();
      var invoke = getInvoke();
      var mode = state.desktopConfig && state.desktopConfig.customer_display_mode;
      if (invoke && mode && mode !== 'off') {
        void invoke('clear_customer_display').catch(function () {});
      }
    }
  }

  function wireEvents() {
    // Theme initialization
    var savedTheme = safeStorageGet(THEME_STORAGE_KEY) || 'dark';
    applyTheme(savedTheme, false);

    if (typeof window.addEventListener === 'function') {
      window.addEventListener('storage', function (e) {
        if (e && e.key === THEME_STORAGE_KEY) {
          applyTheme(safeStorageGet(THEME_STORAGE_KEY) || 'dark', false);
        }
      });
    }
    if (typeof window.matchMedia === 'function') {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      if (mq && typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', function () {
          if (state.themePreference === 'system') {
            applyTheme('system', false);
          }
        });
      }
    }

    // Utility Menu (Alat)
    if (el.btnUtilityMenu) {
      el.btnUtilityMenu.addEventListener('click', function (ev) {
        if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
        setAccountMenuOpen(false);
        setUtilityMenuOpen(!state.utilityMenuOpen);
      });
    }
    // Account Menu (#user-profile-pill)
    if (el.userProfilePill) {
      el.userProfilePill.addEventListener('click', function (ev) {
        if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
        setUtilityMenuOpen(false);
        setAccountMenuOpen(!state.accountMenuOpen);
      });
    }
    if (el.btnAccountLogout) {
      el.btnAccountLogout.addEventListener('click', function () {
        setAccountMenuOpen(false);
        void handleSyncLogout();
      });
    }
    if (el.btnToggleTheme) {
      el.btnToggleTheme.addEventListener('click', function () {
        applyTheme(state.resolvedTheme === 'dark' ? 'light' : 'dark', true);
        setUtilityMenuOpen(false);
      });
    }
    if (el.btnThemeSystem) {
      el.btnThemeSystem.addEventListener('click', function () {
        applyTheme('system', true);
        setUtilityMenuOpen(false);
      });
    }

    if (typeof window.addEventListener === 'function') {
      window.addEventListener('beforeunload', function (ev) {
        if (!hasPendingWorkBeforeLeave()) return;
        ev.preventDefault();
        ev.returnValue = '';
      });
    }

    // Outside click dismiss for Alat dropdown, Account menu & search dropdown
    document.addEventListener('pointerdown', function (ev) {
      var target = ev && ev.target;
      if (
        state.accountMenuOpen &&
        el.accountMenuContainer &&
        typeof el.accountMenuContainer.contains === 'function' &&
        !el.accountMenuContainer.contains(target)
      ) {
        setAccountMenuOpen(false);
      }
      if (
        state.utilityMenuOpen &&
        el.utilityMenuContainer &&
        typeof el.utilityMenuContainer.contains === 'function' &&
        !el.utilityMenuContainer.contains(target)
      ) {
        setUtilityMenuOpen(false);
      }
      if (
        (state.searchResults.length > 0 || state.browseAllOpen) &&
        el.barcodeScanForm &&
        typeof el.barcodeScanForm.contains === 'function' &&
        !el.barcodeScanForm.contains(target)
      ) {
        hideSearchDropdown();
      }
    });

    // Quick-Pick toggle (persisted)
    state.quickPickOpen = safeStorageGet(QUICK_PICK_STORAGE_KEY) === '1';
    syncQuickPickVisibility();
    if (el.btnToggleQuickPick) {
      el.btnToggleQuickPick.addEventListener('click', function () {
        state.quickPickOpen = !state.quickPickOpen;
        safeStorageSet(QUICK_PICK_STORAGE_KEY, state.quickPickOpen ? '1' : '0');
        syncQuickPickVisibility();
      });
    }
    if (el.btnRefreshCatalog) {
      el.btnRefreshCatalog.addEventListener('click', function () {
        void refreshCatalog(el.searchInput.value);
      });
    }

    // Main search input + autocomplete dropdown
    if (el.barcodeScanForm) {
      el.barcodeScanForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        void handleBarcodeOrSearchSubmit();
      });
    }

    el.searchInput.addEventListener('input', function () {
      var val = el.searchInput.value;
      if (el.btnClearSearch) el.btnClearSearch.classList.toggle('hidden', !val);
      state.browseAllOpen = false;
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(function () {
        void refreshCatalog(val);
      }, SEARCH_DEBOUNCE_MS);

      if (dropdownTimer) clearTimeout(dropdownTimer);
      dropdownTimer = setTimeout(function () {
        void querySearchDropdown(val, false);
      }, 140);
    });

    el.searchInput.addEventListener('keydown', function (e) {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (state.searchResults.length === 0) {
          state.browseAllOpen = true;
          void querySearchDropdown(el.searchInput.value, true);
        } else {
          state.searchSelectedIdx = (state.searchSelectedIdx + 1) % state.searchResults.length;
          renderSearchDropdown();
        }
      } else if (e.key === 'ArrowUp' && state.searchResults.length > 0) {
        e.preventDefault();
        state.searchSelectedIdx =
          (state.searchSelectedIdx - 1 + state.searchResults.length) % state.searchResults.length;
        renderSearchDropdown();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        void handleBarcodeOrSearchSubmit();
      } else if (e.key === 'Escape' && (state.searchResults.length > 0 || state.browseAllOpen)) {
        e.preventDefault();
        hideSearchDropdown();
      }
    });

    if (el.btnClearSearch) {
      el.btnClearSearch.addEventListener('click', function () {
        el.searchInput.value = '';
        el.btnClearSearch.classList.add('hidden');
        hideSearchDropdown();
        void refreshCatalog('');
        el.searchInput.focus();
      });
    }

    if (el.btnToggleBarcodeDropdown) {
      el.btnToggleBarcodeDropdown.addEventListener('click', function () {
        if (state.browseAllOpen && state.searchResults.length > 0) {
          hideSearchDropdown();
          return;
        }
        state.browseAllOpen = true;
        void querySearchDropdown(el.searchInput.value, true);
        el.searchInput.focus();
      });
    }

    el.btnSearchSubmit.addEventListener('click', function () {
      void handleBarcodeOrSearchSubmit();
    });

    // Cart hold, clear
    if (el.btnHoldCart) {
      el.btnHoldCart.addEventListener('click', handleHoldCurrentCart);
    }

    el.btnClearCart.addEventListener('click', function () {
      state.cart = [];
      renderCart();
      var invoke = getInvoke();
      var mode = state.desktopConfig && state.desktopConfig.customer_display_mode;
      if (invoke && mode && mode !== 'off') {
        void invoke('clear_customer_display').catch(function () {});
      }
    });

    if (el.btnReadScale) {
      el.btnReadScale.addEventListener('click', function () {
        void handleReadScaleWeight();
      });
    }

    if (
      window.__TAURI__ &&
      window.__TAURI__.event &&
      typeof window.__TAURI__.event.listen === 'function'
    ) {
      void window.__TAURI__.event.listen('fahinex://barcode-scanned', function (ev) {
        var code = ev && ev.payload && ev.payload.code;
        if (code) {
          void handleScannedBarcode(code);
        }
      });
      void window.__TAURI__.event.listen('fahinex://outbox-updated', function () {
        void loadBootstrap(state.scopeKey);
        if (el.outboxDialog && el.outboxDialog.open) {
          void refreshOutboxDialog();
        }
      });
    }

    // Discount & Cash Inputs (formatted ribuan id-ID)
    if (el.discountDetails) {
      el.discountDetails.addEventListener('toggle', renderSummary);
    }
    el.inputDiscount.addEventListener('input', function () {
      var parsed = parseMoneyInput(el.inputDiscount.value);
      el.inputDiscount.value = formatMoneyInput(parsed);
      renderSummary();
    });
    if (el.btnClearDiscount) {
      el.btnClearDiscount.addEventListener('click', function () {
        el.inputDiscount.value = '';
        renderSummary();
      });
    }

    var discountPresets = document.querySelectorAll('.btn-discount-preset');
    for (var d = 0; d < discountPresets.length; d += 1) {
      discountPresets[d].addEventListener('click', function (ev) {
        var subtotal = getCartSubtotal();
        if (subtotal <= 0) return;
        var nom = Number(ev.currentTarget.getAttribute('data-discount-nominal') || 0);
        var pct = Number(ev.currentTarget.getAttribute('data-discount-pct') || 0);
        var amount = nom > 0 ? nom : Math.round((subtotal * pct) / PERCENT_DIVISOR);
        var clamped = Math.min(computeMaxAllowedDiscount(subtotal), amount);
        el.inputDiscount.value = formatMoneyInput(clamped);
        renderSummary();
      });
    }

    el.inputCashReceived.addEventListener('input', function () {
      var parsed = parseMoneyInput(el.inputCashReceived.value);
      el.inputCashReceived.value = formatMoneyInput(parsed);
      renderSummary();
    });

    el.inputCashReceived.addEventListener('keydown', function (e) {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' && !el.btnPayCash.disabled) {
        e.preventDefault();
        void handleCheckoutCash();
      }
    });

    el.btnPayCash.addEventListener('click', function () {
      void handleCheckoutCash();
    });

    el.btnOpenManual.addEventListener('click', function () {
      openManualDialogWithName('');
    });

    el.btnCloseManual.addEventListener('click', function () {
      el.manualDialog.close();
      focusBarcodeInput();
    });

    el.btnCancelManual.addEventListener('click', function () {
      el.manualDialog.close();
      focusBarcodeInput();
    });

    if (el.manualDialog && typeof el.manualDialog.addEventListener === 'function') {
      el.manualDialog.addEventListener('close', focusBarcodeInput);
      attachDialogBackdropFallback(el.manualDialog);
    }

    el.manualForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = el.manualName.value.trim();
      var qty = Math.max(1, Math.floor(Number(el.manualQty.value) || 1));
      var unitPrice = Math.max(0, Math.round(Number(el.manualPrice.value) || 0));
      if (!name || unitPrice <= 0) {
        showToast('Nama dan harga item manual wajib valid.', 'error');
        return;
      }
      state.lastSaleBannerDismissed = true;
      state.cart.push({
        id: 'custom-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
        is_manual: true,
        barcode: '',
        name: name,
        qty: qty,
        price: unitPrice,
        subtotal: Math.round(qty * unitPrice * 100) / 100,
        basePrice: unitPrice,
        pricingTiers: [],
        activeDiscount: null,
        maxStock: null,
      });
      el.manualDialog.close();
      renderCart();
      focusBarcodeInput();
    });

    el.btnOpenOutbox.addEventListener('click', function () {
      el.outboxDialog.showModal();
      void refreshOutboxDialog();
    });

    el.btnCloseOutbox.addEventListener('click', function () {
      el.outboxDialog.close();
      focusBarcodeInput();
    });

    if (el.outboxDialog && typeof el.outboxDialog.addEventListener === 'function') {
      el.outboxDialog.addEventListener('close', focusBarcodeInput);
      attachDialogBackdropFallback(el.outboxDialog);
    }

    if (el.btnLastSaleReprint) {
      el.btnLastSaleReprint.addEventListener('click', handleReprintAction);
    }
    if (el.btnDismissLastSale) {
      el.btnDismissLastSale.addEventListener('click', function () {
        state.lastSaleBannerDismissed = true;
        renderLastSaleBanner();
        focusBarcodeInput();
      });
    }

    el.syncLoginForm.addEventListener('submit', handleSyncLogin);
    if (el.btnOpenOnlineForShift) {
      el.btnOpenOnlineForShift.addEventListener('click', function () {
        void handleCheckServerOnline();
      });
    }
    el.btnSyncNow.addEventListener('click', function () {
      void handleSyncNow();
    });
    if (el.btnExportOutboxJson) {
      el.btnExportOutboxJson.addEventListener('click', exportOutboxJson);
    }

    el.btnReprintLast.addEventListener('click', function () {
      setUtilityMenuOpen(false);
      handleReprintAction();
    });

    el.btnKickDrawer.addEventListener('click', function () {
      setUtilityMenuOpen(false);
      handleKickDrawerAction();
    });

    el.btnKioskToggle.addEventListener('click', function () {
      setUtilityMenuOpen(false);
      void handleToggleKiosk();
    });

    el.btnCheckOnline.addEventListener('click', function () {
      void handleCheckServerOnline();
    });

    el.btnOpenLauncher.addEventListener('click', async function () {
      setUtilityMenuOpen(false);
      var invoke = getInvoke();
      if (!invoke) return;
      if (!confirmLeaveIfPending('Pengaturan Desktop')) return;
      if (
        state.kioskState &&
        state.kioskState.kiosk_mode &&
        state.kioskState.pin_configured &&
        typeof window.dispatchEvent === 'function' &&
        typeof CustomEvent === 'function'
      ) {
        window.dispatchEvent(
          new CustomEvent('fahinex-kiosk-exit-request', { detail: { action: 'settings' } })
        );
        return;
      }
      try {
        await invoke('open_desktop_launcher');
      } catch (err) {
        showToast('Gagal membuka pengaturan desktop: ' + String(err), 'error');
      }
    });

    // Footer shortcut buttons
    if (el.btnFooterF7) {
      el.btnFooterF7.addEventListener('click', function () {
        el.searchInput.focus();
        el.searchInput.select();
      });
    }
    if (el.btnFooterF9) {
      el.btnFooterF9.addEventListener('click', function () {
        el.inputCashReceived.focus();
        el.inputCashReceived.select();
      });
    }
    if (el.btnFooterAlta) {
      el.btnFooterAlta.addEventListener('click', function () {
        var subtotal = getCartSubtotal();
        var exactTotal = Math.max(0, Math.round((subtotal - state.discount) * 100) / 100);
        el.inputCashReceived.value = formatMoneyInput(exactTotal);
        renderSummary();
        el.inputCashReceived.focus();
      });
    }
    if (el.btnFooterAltn) {
      el.btnFooterAltn.addEventListener('click', function () {
        openManualDialogWithName('');
      });
    }
    if (el.btnFooterF10) {
      el.btnFooterF10.addEventListener('click', handleReprintAction);
    }
    if (el.btnFooterEsc) {
      el.btnFooterEsc.addEventListener('click', handleEscapeAction);
    }

    document.addEventListener('fahinex-kiosk-state-changed', function (e) {
      var nextState = e && e.detail;
      if (nextState && typeof nextState === 'object') {
        state.kioskState = nextState;
        renderHeader();
      }
    });

    document.addEventListener('keydown', function (e) {
      if (e.isComposing || e.keyCode === 229) return;
      var activeTag =
        document.activeElement && document.activeElement.tagName
          ? String(document.activeElement.tagName).toUpperCase()
          : '';
      var isTyping = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';

      if (e.key === 'F7') {
        e.preventDefault();
        el.searchInput.focus();
        el.searchInput.select();
      } else if (e.key === 'F9') {
        e.preventDefault();
        el.inputCashReceived.focus();
        el.inputCashReceived.select();
      } else if (e.key === 'F10') {
        e.preventDefault();
        handleReprintAction();
      } else if (e.key === 'Escape') {
        handleEscapeAction();
      } else if (e.altKey && (e.key === 'a' || e.key === 'A')) {
        e.preventDefault();
        var subtotal = getCartSubtotal();
        var exactTotal = Math.max(0, Math.round((subtotal - state.discount) * 100) / 100);
        el.inputCashReceived.value = formatMoneyInput(exactTotal);
        renderSummary();
      } else if (e.altKey && (e.key === 'n' || e.key === 'N')) {
        e.preventDefault();
        openManualDialogWithName('');
      } else if (e.altKey && (e.key === 'p' || e.key === 'P')) {
        e.preventDefault();
        void handleCheckoutCash();
      } else if (e.key === '*' && !isTyping) {
        e.preventDefault();
        handleKickDrawerAction();
      }
    });
  }

  wireEvents();
  startClock();
  renderOnlineProbeButton();
  void loadBootstrap(null).then(function () {
    focusBarcodeInput();
    startPassiveServerProbe();
  });
})();
