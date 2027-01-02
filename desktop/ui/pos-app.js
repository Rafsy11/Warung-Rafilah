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
  var AUTO_SYNC_TOAST_DEDUP_MS = 3000;
  var NUMERIC_WARNING_THROTTLE_MS = 1500;
  var MAX_MANUAL_ITEM_QTY = 10000;
  var ESC_CLEAR_CONFIRM_MIN_ITEMS = 2;
  var HELD_CARTS_PREFIX = 'fahinex_offline_held_carts:';
  var LAYOUT_MODE_PREFIX = 'fahinex_offline_layout_mode:';
  var MAX_THUMB_CACHE_ENTRIES = 200;
  var MONOGRAM_TONES = [
    'catalog-monogram-teal',
    'catalog-monogram-sky',
    'catalog-monogram-emerald',
    'catalog-monogram-amber',
    'catalog-monogram-rose',
    'catalog-monogram-violet',
    'catalog-monogram-indigo',
    'catalog-monogram-orange',
  ];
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
    layoutMode: 'retail',
    thumbCache: new Map(),
    searchResults: [],
    searchSelectedIdx: -1,
    searchError: null,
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
  var lastNumericWarningAt = 0;
  var lastAutoSyncToastAt = 0;
  var startedFromFailover = false;
  try {
    var initParams = new URLSearchParams(window.location.search || '');
    startedFromFailover = initParams.get('from') === 'failover';
    if (
      startedFromFailover &&
      window.history &&
      typeof window.history.replaceState === 'function'
    ) {
      window.history.replaceState(null, '', window.location.pathname || 'pos.html');
    }
  } catch (e) {}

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
    btnReprintLast: document.getElementById('btn-reprint-last'),
    btnKickDrawer: document.getElementById('btn-kick-drawer'),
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
    btnLayoutRetail: document.getElementById('btn-layout-retail'),
    btnLayoutCatalog: document.getElementById('btn-layout-catalog'),
    cartTableSection: document.getElementById('cart-table-section'),
    cartTableHeader: document.getElementById('cart-table-header'),
    catalogViewPanel: document.getElementById('catalog-view-panel'),
    catalogViewCategories: document.getElementById('catalog-view-categories'),
    catalogViewMeta: document.getElementById('catalog-view-meta'),
    catalogViewGrid: document.getElementById('catalog-view-grid'),
    catalogOrderCart: document.getElementById('catalog-order-cart'),
    catalogOrderCartTitle: document.getElementById('catalog-order-cart-title'),
    catalogOrderCartBody: document.getElementById('catalog-order-cart-body'),
    btnCatalogClearCart: document.getElementById('btn-catalog-clear-cart'),
    btnReadScale: document.getElementById('btn-read-scale'),
    scaleWeightBadge: document.getElementById('scale-weight-badge'),
    btnOpenManual: document.getElementById('btn-open-manual'),
    btnHoldCart: document.getElementById('btn-hold-cart'),
    heldCartsStrip: document.getElementById('held-carts-quick-strip'),
    heldCartsLabel: document.getElementById('held-carts-label'),
    heldCartsList: document.getElementById('held-carts-list'),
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
    summaryTaxRow: document.getElementById('summary-tax-row'),
    summaryTaxLabel: document.getElementById('summary-tax-label'),
    summaryTaxDisplay: document.getElementById('summary-tax-display'),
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
    manualError: document.getElementById('manual-item-error'),
    btnCloseManual: document.getElementById('btn-close-manual'),
    btnCancelManual: document.getElementById('btn-cancel-manual'),
    outboxDialog: document.getElementById('outbox-dialog'),
    outboxDialogStatus: document.getElementById('outbox-dialog-status'),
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

  var leavingConfirmed = false;

  function setInlineStatus(targetEl, message, tone) {
    if (!targetEl) return;
    if (!message) {
      targetEl.textContent = '';
      targetEl.className = 'dialog-inline-status hidden';
      return;
    }
    var cls = 'dialog-inline-status';
    if (tone === 'error') cls += ' is-error';
    else if (tone === 'warning') cls += ' is-warning';
    else if (tone === 'success') cls += ' is-success';
    targetEl.className = cls;
    targetEl.textContent = String(message);
  }

  function showDialogOrToast(dialogEl, statusEl, message, tone) {
    if (dialogEl && dialogEl.open && statusEl) {
      setInlineStatus(statusEl, message, tone);
      return;
    }
    showToast(message, tone);
  }

  function hasPendingWorkBeforeLeave() {
    return state.cart.length > 0 || state.heldCarts.length > 0;
  }

  function confirmLeaveIfPending(targetLabel) {
    if (!hasPendingWorkBeforeLeave()) {
      leavingConfirmed = true;
      return true;
    }
    var parts = [];
    if (state.cart.length > 0) parts.push(state.cart.length + ' item di keranjang aktif');
    if (state.heldCarts.length > 0) parts.push(state.heldCarts.length + ' transaksi ditahan');
    if (typeof window.confirm !== 'function') {
      leavingConfirmed = true;
      return true;
    }
    var ok = window.confirm(
      'Ada ' +
        parts.join(' dan ') +
        '. Meninggalkan halaman kasir offline ke ' +
        (targetLabel || 'halaman lain') +
        ' dapat menghilangkan keranjang aktif. Lanjutkan?'
    );
    leavingConfirmed = ok;
    return ok;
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

  function hasInvalidNumericChar(str, allowDecimal) {
    if (!str) return false;
    if (/[-−]/.test(str)) return true;
    if (allowDecimal) {
      if (/[^0-9.,]/.test(str)) return true;
      return str.split(/[.,]/).length > 2;
    }
    return /[^0-9]/.test(str);
  }

  function warnInvalidNumericInput(hasMinus) {
    var now = Date.now();
    if (now - lastNumericWarningAt < NUMERIC_WARNING_THROTTLE_MS) return;
    lastNumericWarningAt = now;
    showToast(
      hasMinus
        ? 'Nilai tidak boleh negatif. Masukkan angka saja.'
        : 'Input hanya menerima angka (tanpa huruf atau simbol).',
      'warning'
    );
  }

  function sanitizeDesktopNumeric(raw, prev, allowDecimal) {
    var rawStr = raw == null ? '' : String(raw);
    var prevStr = prev == null ? '' : String(prev);
    if (!rawStr) return '';
    if (!hasInvalidNumericChar(rawStr, allowDecimal)) {
      return rawStr;
    }
    warnInvalidNumericInput(/[-−]/.test(rawStr));
    if (!hasInvalidNumericChar(prevStr, allowDecimal)) {
      return prevStr;
    }
    return allowDecimal
      ? prevStr.replace(/[^0-9.,]/g, '')
      : prevStr.replace(/[^0-9]/g, '');
  }

  function attachNumericInputGuard(inputEl, options) {
    if (!inputEl) return;
    var allowDecimal = Boolean(options && options.allowDecimal);
    var allowDotSeparator = Boolean(options && options.allowDotSeparator);
    var onValid = options && options.onValid;
    var prevValue = String(inputEl.value || '');

    function syncPrev() {
      var cur = String(inputEl.value || '');
      var check = allowDotSeparator ? cur.replace(/\./g, '') : cur;
      if (!hasInvalidNumericChar(check, allowDecimal)) {
        prevValue = cur;
      }
    }

    inputEl.addEventListener('focus', syncPrev);
    inputEl.addEventListener('beforeinput', syncPrev);
    inputEl.addEventListener('input', function () {
      var raw = String(inputEl.value || '');
      var checkRaw = allowDotSeparator ? raw.replace(/\./g, '') : raw;
      var checkPrev = allowDotSeparator ? prevValue.replace(/\./g, '') : prevValue;
      var sanitized = sanitizeDesktopNumeric(checkRaw, checkPrev, allowDecimal);
      if (sanitized !== checkRaw) {
        inputEl.value = allowDotSeparator ? prevValue : sanitized;
        return;
      }
      prevValue = raw;
      if (typeof onValid === 'function') {
        onValid(raw);
        prevValue = String(inputEl.value || '');
      }
    });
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
  function isTierActiveNow(tier) {
    if (!tier) return false;
    var nowMs = Date.now();
    if (tier.starts_at) {
      var startMs = Date.parse(tier.starts_at);
      if (Number.isFinite(startMs) && startMs > nowMs) return false;
    }
    if (tier.expires_at) {
      var endMs = Date.parse(tier.expires_at);
      if (Number.isFinite(endMs) && endMs < nowMs) return false;
    }
    return true;
  }

  function getTierPrice(qty, basePrice, tiers) {
    if (!Array.isArray(tiers) || tiers.length === 0) {
      return { price: basePrice, name: undefined };
    }
    var activePrice = basePrice;
    var activeName = undefined;
    var maxMinQty = -1;
    for (var i = 0; i < tiers.length; i += 1) {
      var tier = tiers[i];
      if (!isTierActiveNow(tier)) continue;
      var minQty = Number(tier.min_qty);
      if (qty >= minQty && minQty > maxMinQty) {
        maxMinQty = minQty;
        activePrice = Number(tier.tier_price);
        activeName = tier.name;
      }
    }
    return { price: activePrice, name: activeName };
  }

  function isDiscountActiveNow(disc) {
    if (!disc) return false;
    var nowMs = Date.now();
    if (disc.starts_at) {
      var startMs = Date.parse(disc.starts_at);
      if (Number.isFinite(startMs) && startMs > nowMs) return false;
    }
    if (disc.expires_at) {
      var endMs = Date.parse(disc.expires_at);
      if (Number.isFinite(endMs) && endMs < nowMs) return false;
    }
    return true;
  }

  function getActiveUserRole() {
    return String((state.activeScope && state.activeScope.user_role) || '')
      .trim()
      .toLowerCase();
  }

  function isWarehouseRole() {
    return getActiveUserRole() === 'warehouse';
  }

  function computeUnitPrice(qty, basePrice, tiers, activeDiscount) {
    var tierRes = getTierPrice(qty, basePrice, tiers);
    var finalPrice = tierRes.price;

    if (activeDiscount && isDiscountActiveNow(activeDiscount)) {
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
    var role = getActiveUserRole();
    if (role === 'owner' || role === 'admin') {
      return totalAmount;
    }
    var pctCap =
      Math.round(((totalAmount * MAX_OFFLINE_MANUAL_DISCOUNT_PCT) / PERCENT_DIVISOR) * 100) / 100;
    return Math.min(totalAmount, pctCap);
  }

  async function reconcileItemsWithSqlite(rawItems) {
    var invoke = getInvoke();
    var productMap = {};
    var ids = [];
    for (var i = 0; i < rawItems.length; i += 1) {
      var raw = rawItems[i];
      if (raw && !raw.is_manual && raw.id) ids.push(String(raw.id));
    }
    if (invoke && ids.length > 0) {
      try {
        var found = await invoke('offline_get_products_by_ids', {
          scopeKey: state.scopeKey,
          ids: ids,
        });
        if (Array.isArray(found)) {
          for (var k = 0; k < found.length; k += 1) {
            if (found[k] && found[k].id) productMap[found[k].id] = found[k];
          }
        }
      } catch (e) {}
    }

    var reconciled = [];
    var skippedOutOfStock = 0;
    var skippedUnpriced = 0;
    for (var idx = 0; idx < rawItems.length; idx += 1) {
      var item = rawItems[idx];
      if (!item || !item.name) continue;
      var qty = Math.max(1, Math.floor(Number(item.qty) || 1));
      if (item.is_manual) {
        var manualPrice = Math.max(0, Math.round(Number(item.price || item.basePrice || 0)));
        if (manualPrice <= 0) {
          skippedUnpriced += 1;
          continue;
        }
        reconciled.push({
          id: item.id || 'custom-' + Date.now() + '-' + idx,
          is_manual: true,
          barcode: '',
          name: item.name,
          qty: qty,
          price: manualPrice,
          subtotal: Math.round(qty * manualPrice * 100) / 100,
          basePrice: manualPrice,
          pricingTiers: [],
          activeDiscount: null,
          maxStock: null,
        });
        continue;
      }

      var matched = productMap[item.id] || null;
      if (!matched && invoke && item.barcode) {
        try {
          matched = await invoke('offline_lookup_barcode', {
            scopeKey: state.scopeKey,
            barcode: String(item.barcode),
          });
        } catch (e) {}
      }
      if (!matched && Array.isArray(state.catalog)) {
        for (var j = 0; j < state.catalog.length; j += 1) {
          var prod = state.catalog[j];
          if (prod && (prod.id === item.id || (item.barcode && prod.barcode === item.barcode))) {
            matched = prod;
            break;
          }
        }
      }

      if (matched) {
        var sellPrice = Number(matched.sell_price);
        var effStock = Math.max(0, Math.floor(Number(matched.effective_stock || 0)));
        if (!Number.isFinite(sellPrice) || sellPrice <= 0) {
          skippedUnpriced += 1;
          continue;
        }
        if (effStock <= 0) {
          skippedOutOfStock += 1;
          continue;
        }
        var clampedQty = Math.min(qty, effStock);
        var tiers = Array.isArray(matched.pricing_tiers) ? matched.pricing_tiers : [];
        var activeDisc = matched.active_discount || null;
        var priced = computeUnitPrice(clampedQty, sellPrice, tiers, activeDisc);
        reconciled.push({
          id: matched.id,
          is_manual: false,
          barcode: matched.barcode || item.barcode || '',
          name: matched.name || item.name,
          qty: clampedQty,
          price: priced.unitPrice,
          subtotal: Math.round(clampedQty * priced.unitPrice * 100) / 100,
          basePrice: sellPrice,
          pricingTiers: tiers,
          activeDiscount: activeDisc,
          appliedTierName: priced.appliedTierName,
          maxStock: effStock,
        });
      } else {
        var fallbackPrice = Number(item.basePrice != null ? item.basePrice : item.base_price != null ? item.base_price : item.price || 0);
        if (!Number.isFinite(fallbackPrice) || fallbackPrice <= 0) {
          skippedUnpriced += 1;
          continue;
        }
        var maxStock = typeof item.maxStock === 'number'
          ? Math.max(0, Math.floor(item.maxStock))
          : typeof item.max_stock === 'number'
            ? Math.max(0, Math.floor(item.max_stock))
            : null;
        if (maxStock !== null && maxStock <= 0) {
          skippedOutOfStock += 1;
          continue;
        }
        var safeQty = maxStock !== null ? Math.min(qty, maxStock) : qty;
        reconciled.push({
          id: item.id,
          is_manual: false,
          barcode: item.barcode || '',
          name: item.name,
          qty: safeQty,
          price: Math.round(Number(item.price || fallbackPrice)),
          subtotal: Math.round(safeQty * Math.round(Number(item.price || fallbackPrice)) * 100) / 100,
          basePrice: fallbackPrice,
          pricingTiers: Array.isArray(item.pricingTiers) ? item.pricingTiers : [],
          activeDiscount: item.activeDiscount || null,
          maxStock: maxStock,
        });
      }
    }
    return {
      items: reconciled,
      skipped: skippedOutOfStock + skippedUnpriced,
      skippedOutOfStock: skippedOutOfStock,
      skippedUnpriced: skippedUnpriced,
    };
  }

  function formatSkippedItemsSummary(rec) {
    var parts = [];
    if (rec && rec.skippedOutOfStock > 0) {
      parts.push(rec.skippedOutOfStock + ' stok habis');
    }
    if (rec && rec.skippedUnpriced > 0) {
      parts.push(rec.skippedUnpriced + ' harga kosong');
    }
    return parts.join(', ');
  }

  function getCartSubtotal() {
    var total = 0;
    for (var i = 0; i < state.cart.length; i += 1) {
      total += Number(state.cart[i].subtotal || 0);
    }
    return Math.round(total * 100) / 100;
  }

  function calculateOfflineTax(netAfterDiscount) {
    var safeNet = Math.max(0, Math.round((Number(netAfterDiscount) || 0) * 100) / 100);
    var settings = state.storeSettings || {};
    var enabled = Boolean(settings.tax_enabled);
    var rawRate = Number(settings.tax_rate_pct || 0);
    var ratePct = Number.isFinite(rawRate) ? Math.min(50, Math.max(0, rawRate)) : 0;
    ratePct = Math.round(ratePct * 100) / 100;
    var inclusive = settings.tax_inclusive !== false;
    var label = String(settings.tax_label || 'PPN').trim().slice(0, 24) || 'PPN';
    if (!enabled || ratePct <= 0 || safeNet <= 0) {
      return {
        taxEnabled: false,
        taxLabel: '',
        taxRatePct: 0,
        taxInclusive: inclusive,
        taxBaseAmount: safeNet,
        taxAmount: 0,
        grandTotal: safeNet,
      };
    }
    if (inclusive) {
      var baseAmt = Math.round(safeNet / (1 + ratePct / 100));
      var incTaxAmt = Math.max(0, Math.round((safeNet - baseAmt) * 100) / 100);
      return {
        taxEnabled: true,
        taxLabel: label,
        taxRatePct: ratePct,
        taxInclusive: true,
        taxBaseAmount: baseAmt,
        taxAmount: incTaxAmt,
        grandTotal: safeNet,
      };
    }
    var excTaxAmt = Math.round((safeNet * ratePct) / 100);
    return {
      taxEnabled: true,
      taxLabel: label,
      taxRatePct: ratePct,
      taxInclusive: false,
      taxBaseAmount: safeNet,
      taxAmount: excTaxAmt,
      grandTotal: Math.round((safeNet + excTaxAmt) * 100) / 100,
    };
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
      restoreBtn.addEventListener('click', async function () {
        if (state.cart.length > 0) {
          showToast('Selesaikan atau tahan keranjang aktif terlebih dahulu.', 'warning');
          return;
        }
        var rawItems = Array.isArray(entry.items) ? entry.items.slice() : [];
        var rec = await reconcileItemsWithSqlite(rawItems);
        state.cart = rec.items;
        var nextSubtotal = getCartSubtotal();
        state.discount = Math.min(computeMaxAllowedDiscount(nextSubtotal), Number(entry.discount || 0));
        el.inputDiscount.value = formatMoneyInput(state.discount);
        state.heldCarts = state.heldCarts.filter(function (h) {
          return h.id !== entry.id;
        });
        saveHeldCarts();
        renderHeldCarts();
        renderCart();
        if (rec.skipped > 0) {
          showToast(
            'Transaksi "' + entry.label + '" dipulihkan (' + formatSkippedItemsSummary(rec) + ' dilewati).',
            'warning'
          );
        } else {
          showToast('Transaksi "' + entry.label + '" dipulihkan.', 'info');
        }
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
    var holdTax = calculateOfflineTax(Math.max(0, subtotal - state.discount));
    var total = holdTax.grandTotal;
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
    if (el.inputCashReceived) el.inputCashReceived.value = '';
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
    var basePrice = Number(product.sell_price);
    if (!Number.isFinite(basePrice) || basePrice <= 0) {
      showToast(
        'Harga jual "' + product.name + '" belum ditetapkan. Atur harga di Mode Online terlebih dahulu.',
        'error'
      );
      return false;
    }
    var maxStock = Math.max(0, Math.floor(Number(product.effective_stock || 0)));
    if (maxStock <= 0) {
      showToast('Stok "' + product.name + '" habis (0).', 'warning');
      return false;
    }
    state.lastSaleBannerDismissed = true;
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
  }

  function getProductMonogram(name) {
    var cleaned = String(name || '')
      .replace(/[^A-Za-z0-9\s]+/g, ' ')
      .trim();
    if (!cleaned) return 'PR';
    var parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
    }
    return parts[0].slice(0, 2).toUpperCase() || 'PR';
  }

  function getProductMonogramTone(seed) {
    var text = String(seed || '').trim().toLowerCase();
    if (!text) return MONOGRAM_TONES[0];
    var hash = 2166136261;
    for (var i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return MONOGRAM_TONES[(hash >>> 0) % MONOGRAM_TONES.length];
  }

  function resolveEffectiveLayoutMode() {
    var override = safeStorageGet(LAYOUT_MODE_PREFIX + state.scopeKey);
    if (override === 'retail' || override === 'catalog') {
      return override;
    }
    if (state.storeSettings && state.storeSettings.pos_layout_mode === 'catalog') {
      return 'catalog';
    }
    return 'retail';
  }

  function applyLayoutMode(nextMode, persistOverride) {
    var mode = nextMode === 'catalog' ? 'catalog' : 'retail';
    state.layoutMode = mode;
    if (persistOverride) {
      safeStorageSet(LAYOUT_MODE_PREFIX + state.scopeKey, mode);
    }
    if (el.panelPos) {
      el.panelPos.setAttribute('data-layout', mode);
    }
    if (el.btnLayoutRetail) {
      el.btnLayoutRetail.setAttribute('aria-pressed', mode === 'retail' ? 'true' : 'false');
    }
    if (el.btnLayoutCatalog) {
      el.btnLayoutCatalog.setAttribute('aria-pressed', mode === 'catalog' ? 'true' : 'false');
    }
    if (el.btnClearCart) {
      el.btnClearCart.classList.toggle('hidden', mode === 'catalog' || state.cart.length === 0);
    }
    if (el.cartTableHeader) {
      el.cartTableHeader.classList.toggle('hidden', mode === 'catalog');
    }
    if (el.catalogViewPanel) {
      el.catalogViewPanel.classList.toggle('hidden', mode !== 'catalog');
    }
    if (el.catalogOrderCart) {
      el.catalogOrderCart.classList.toggle('hidden', mode !== 'catalog');
    }
    if (el.cartList) {
      if (mode === 'catalog' && el.catalogOrderCartBody && el.cartList.parentNode !== el.catalogOrderCartBody) {
        el.catalogOrderCartBody.appendChild(el.cartList);
      } else if (mode === 'retail' && el.cartTableSection && el.cartList.parentNode !== el.cartTableSection) {
        el.cartTableSection.appendChild(el.cartList);
      }
    }
    renderCatalogView();
  }

  function pruneThumbCache() {
    while (state.thumbCache.size > MAX_THUMB_CACHE_ENTRIES) {
      var oldestKey = state.thumbCache.keys().next().value;
      if (!oldestKey) break;
      state.thumbCache.delete(oldestKey);
    }
  }

  async function hydrateCatalogThumbnails(visibleProducts) {
    var invoke = getInvoke();
    if (!invoke || !state.paired || !Array.isArray(visibleProducts) || visibleProducts.length === 0) {
      return;
    }
    var missing = [];
    for (var i = 0; i < visibleProducts.length && missing.length < 48; i += 1) {
      var p = visibleProducts[i];
      if (!p || !p.id || !p.image_version) continue;
      var cacheKey = state.scopeKey + ':' + p.id + ':' + p.image_version;
      if (!state.thumbCache.has(cacheKey)) {
        missing.push({ product_id: p.id, image_version: p.image_version });
      }
    }
    if (missing.length === 0) return;

    try {
      var map = await invoke('offline_get_product_thumbnails', {
        scopeKey: state.scopeKey,
        items: missing,
      });
      if (!map || typeof map !== 'object') return;
      var updated = false;
      for (var j = 0; j < missing.length; j += 1) {
        var req = missing[j];
        var dataUrl = map[req.product_id];
        if (typeof dataUrl === 'string' && dataUrl.indexOf('data:image/') === 0) {
          state.thumbCache.set(state.scopeKey + ':' + req.product_id + ':' + req.image_version, dataUrl);
          updated = true;
        }
      }
      pruneThumbCache();
      if (updated && state.layoutMode === 'catalog') {
        renderCatalogViewGridOnly();
      }
    } catch (_err) {
      // Keep monogram fallback on thumbnail IPC errors
    }
  }

  function renderCatalogViewCategories() {
    if (!el.catalogViewCategories) return;
    var counts = { Semua: state.catalog.length };
    var cats = ['Semua'];
    for (var i = 0; i < state.catalog.length; i += 1) {
      var c = String((state.catalog[i] && state.catalog[i].category) || '').trim() || 'Umum';
      if (counts[c] === undefined) {
        counts[c] = 0;
        cats.push(c);
      }
      counts[c] += 1;
    }
    if (counts[state.catalogCategory] === undefined) {
      state.catalogCategory = 'Semua';
    }
    var pills = cats.map(function (cat) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'cat-pill chip-ellipsis-expand';
      b.setAttribute('aria-pressed', cat === state.catalogCategory ? 'true' : 'false');
      b.setAttribute('title', cat);
      b.textContent = cat + ' (' + counts[cat] + ')';
      b.addEventListener('click', function () {
        state.catalogCategory = cat;
        renderCatalogView();
      });
      return b;
    });
    el.catalogViewCategories.replaceChildren.apply(el.catalogViewCategories, pills);
  }

  function getFilteredCatalogViewProducts() {
    if (state.catalogCategory === 'Semua') return state.catalog;
    return state.catalog.filter(function (p) {
      var cat = String((p && p.category) || '').trim() || 'Umum';
      return cat === state.catalogCategory;
    });
  }

  function renderCatalogViewGridOnly() {
    if (!el.catalogViewGrid) return;
    if (!state.paired) {
      var info = document.createElement('div');
      info.className = 'empty-state';
      info.textContent =
        'Belum terhubung ke akun toko — gunakan "Item Manual (Alt+N)" atau login di menu Sinkron.';
      el.catalogViewGrid.replaceChildren(info);
      if (el.catalogViewMeta) el.catalogViewMeta.textContent = 'Belum terhubung';
      return;
    }
    var filtered = getFilteredCatalogViewProducts();
    if (el.catalogViewMeta) {
      el.catalogViewMeta.classList.remove('catalog-meta-warning');
      var catalogIncomplete = Boolean(state.activeScope && state.activeScope.catalog_incomplete);
      if (catalogIncomplete) {
        var expectedTotal = Number(state.activeScope.catalog_expected_total || 0);
        el.catalogViewMeta.textContent =
          expectedTotal > 0
            ? 'Katalog belum lengkap (' + state.catalog.length + '/' + expectedTotal + ')'
            : 'Katalog belum lengkap (' + state.catalog.length + ' produk)';
        el.catalogViewMeta.classList.add('catalog-meta-warning');
      } else {
        el.catalogViewMeta.textContent = filtered.length + ' produk';
      }
    }
    if (filtered.length === 0) {
      var empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'Tidak ada produk di kategori ini.';
      el.catalogViewGrid.replaceChildren(empty);
      return;
    }
    var inCartById = getInCartQtyById();
    var nodes = filtered.map(function (prod) {
      var card = document.createElement('article');
      card.className = 'catalog-v-card';
      var rawPrice = Number(prod.sell_price || 0);
      var unpriced = !Number.isFinite(rawPrice) || rawPrice <= 0;
      var stock = Math.max(0, Math.floor(Number(prod.effective_stock || 0)));
      var inCartQty = inCartById[prod.id] || 0;
      var remaining = Math.max(0, stock - inCartQty);
      var outOfStock = stock <= 0;
      var atMax = !outOfStock && remaining <= 0;
      var unavailable = outOfStock || atMax || unpriced;
      card.setAttribute('data-in-cart', inCartQty > 0 ? 'true' : 'false');
      card.setAttribute('data-unavailable', unavailable ? 'true' : 'false');

      var addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'catalog-v-add-btn';
      addBtn.disabled = unavailable;

      var media = document.createElement('div');
      media.className = 'catalog-v-media';
      var thumbKey = prod.image_version
        ? state.scopeKey + ':' + prod.id + ':' + prod.image_version
        : null;
      var cachedUrl = thumbKey ? state.thumbCache.get(thumbKey) : null;
      if (cachedUrl) {
        var img = document.createElement('img');
        img.src = cachedUrl;
        img.alt = prod.name;
        img.loading = 'lazy';
        img.decoding = 'async';
        media.appendChild(img);
      } else {
        var mono = document.createElement('div');
        mono.className = 'catalog-v-monogram ' + getProductMonogramTone(prod.category || prod.name);
        mono.setAttribute('aria-hidden', 'true');
        mono.textContent = getProductMonogram(prod.name);
        media.appendChild(mono);
      }

      var body = document.createElement('div');
      body.className = 'catalog-v-body';

      var nameEl = document.createElement('span');
      nameEl.className = 'catalog-v-name';
      nameEl.textContent = prod.name;

      var priceEl = document.createElement('span');
      priceEl.className = 'catalog-v-price';
      if (unpriced) {
        priceEl.textContent = 'Belum ada harga';
      } else {
        var preview = computeUnitPrice(1, rawPrice, prod.pricing_tiers, prod.active_discount);
        priceEl.textContent = formatRp(preview.unitPrice);
      }

      var stockEl = document.createElement('span');
      stockEl.className = 'catalog-v-stock';
      if (outOfStock) {
        stockEl.className += ' is-out';
        stockEl.textContent = 'Habis';
      } else if (atMax) {
        stockEl.className += ' is-max';
        stockEl.textContent = 'Maks (' + stock + ')';
      } else {
        stockEl.textContent = 'Sisa ' + remaining;
      }

      body.appendChild(nameEl);
      body.appendChild(priceEl);
      body.appendChild(stockEl);
      addBtn.appendChild(media);
      addBtn.appendChild(body);
      addBtn.addEventListener('click', function () {
        addCatalogProductToCart(prod);
      });
      addBtn.addEventListener('contextmenu', function (ev) {
        if (inCartQty <= 0) return;
        if (typeof ev.preventDefault === 'function') ev.preventDefault();
        decrementProductById(prod.id);
      });
      card.appendChild(addBtn);

      if (inCartQty > 0) {
        var badge = document.createElement('span');
        badge.className = 'catalog-v-qty-badge';
        badge.textContent = inCartQty + 'x';
        card.appendChild(badge);

        var decBtn = document.createElement('button');
        decBtn.type = 'button';
        decBtn.className = 'catalog-v-dec-btn';
        decBtn.setAttribute('aria-label', 'Kurangi 1 ' + prod.name);
        decBtn.textContent = '−';
        decBtn.addEventListener('click', function (ev) {
          ev.stopPropagation();
          decrementProductById(prod.id);
        });
        card.appendChild(decBtn);
      }
      return card;
    });
    el.catalogViewGrid.replaceChildren.apply(el.catalogViewGrid, nodes);
  }

  function renderCatalogView() {
    if (state.layoutMode !== 'catalog') return;
    renderCatalogViewCategories();
    renderCatalogViewGridOnly();
    void hydrateCatalogThumbnails(getFilteredCatalogViewProducts());
  }

  function renderCatalog() {
    if (state.layoutMode === 'catalog') {
      renderCatalogView();
    }
  }

  function bindHorizontalWheelScroll(node) {
    if (!node || typeof node.addEventListener !== 'function') return;
    node.addEventListener(
      'wheel',
      function (ev) {
        if (ev.ctrlKey || node.scrollWidth <= node.clientWidth) return;
        if (Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) return;
        ev.preventDefault();
        var delta = ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaY;
        node.scrollLeft += delta;
      },
      { passive: false }
    );
  }

  function hideSearchDropdown() {
    state.searchResults = [];
    state.searchSelectedIdx = -1;
    state.searchError = null;
    state.browseAllOpen = false;
    if (el.searchDropdown) el.searchDropdown.classList.add('hidden');
    if (el.searchInput) el.searchInput.setAttribute('aria-expanded', 'false');
    if (el.btnToggleBarcodeDropdown) el.btnToggleBarcodeDropdown.setAttribute('aria-expanded', 'false');
  }

  function renderSearchDropdown() {
    if (!el.searchDropdown || !el.searchDropdownList) return;
    var query = el.searchInput.value.trim();
    if (state.searchError === 'unpaired' || state.searchError === 'error') {
      el.searchDropdown.classList.remove('hidden');
      el.searchInput.setAttribute('aria-expanded', 'true');
      if (el.btnToggleBarcodeDropdown) el.btnToggleBarcodeDropdown.setAttribute('aria-expanded', 'true');
      if (el.searchDropdownTitle) {
        el.searchDropdownTitle.textContent =
          state.searchError === 'unpaired' ? 'Belum terhubung' : 'Pencarian gagal';
      }
      var errBox = document.createElement('div');
      errBox.className = 'search-option';
      errBox.setAttribute('aria-disabled', 'true');
      var errLeft = document.createElement('div');
      errLeft.className = 'search-option-left';
      var errTitle = document.createElement('div');
      errTitle.style.fontWeight = '600';
      errTitle.style.fontSize = '0.75rem';
      errTitle.style.overflowWrap = 'anywhere';
      errTitle.textContent =
        state.searchError === 'unpaired'
          ? 'Belum terhubung ke akun toko'
          : 'Gagal membaca katalog lokal';
      var errSub = document.createElement('div');
      errSub.className = 'search-option-meta';
      errSub.textContent =
        state.searchError === 'unpaired'
          ? 'Login melalui menu Sinkron untuk mencari katalog, atau gunakan Item Manual (Alt+N).'
          : 'Terjadi kesalahan saat mencari produk lokal. Coba ulangi atau sinkronkan ulang data.';
      errLeft.appendChild(errTitle);
      errLeft.appendChild(errSub);
      errBox.appendChild(errLeft);
      el.searchDropdownList.replaceChildren(errBox);
      return;
    }

    var showEmptyHint =
      !state.searchError &&
      !state.browseAllOpen &&
      query.length >= KASIR_SEARCH_MIN_CHARS &&
      state.searchResults.length === 0;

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

      var rawOptPrice = Number(prod.sell_price || 0);
      var optUnpriced = !Number.isFinite(rawOptPrice) || rawOptPrice <= 0;
      var stock = Math.max(0, Math.floor(Number(prod.effective_stock || 0)));
      var remaining = Math.max(0, stock - (inCartById[prod.id] || 0));
      if (remaining <= 0 || optUnpriced) {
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
        (optUnpriced
          ? 'Belum ada harga'
          : stock <= 0
            ? 'Stok habis'
            : remaining <= 0
              ? 'Maks di keranjang'
              : 'Sisa: ' + remaining);
      left.appendChild(nameEl);
      left.appendChild(metaEl);

      var priceEl = document.createElement('span');
      priceEl.className = 'mono search-option-price';
      priceEl.textContent = optUnpriced
        ? 'Belum ada harga'
        : formatRp(
            computeUnitPrice(1, rawOptPrice, prod.pricing_tiers, prod.active_discount).unitPrice
          );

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
    var trimmed = String(query || '').trim();
    if (!forceBrowse && trimmed.length < KASIR_SEARCH_MIN_CHARS) {
      hideSearchDropdown();
      return;
    }
    if (!state.paired) {
      state.searchResults = [];
      state.searchSelectedIdx = -1;
      state.searchError = 'unpaired';
      renderSearchDropdown();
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
      state.searchError = null;
      state.searchResults = Array.isArray(rows) ? rows : [];
      state.searchSelectedIdx = state.searchResults.length > 0 && !forceBrowse ? 0 : -1;
      renderSearchDropdown();
    } catch (e) {
      state.searchResults = [];
      state.searchSelectedIdx = -1;
      state.searchError = 'error';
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

    var netBeforeTax = Math.max(0, Math.round((subtotal - state.discount) * 100) / 100);
    var taxCalc = calculateOfflineTax(netBeforeTax);
    var finalTotal = taxCalc.grandTotal;
    var received = parseMoneyInput(el.inputCashReceived.value);
    var change = received - finalTotal;

    if (el.summaryDiscountRow) {
      el.summaryDiscountRow.classList.toggle('hidden', state.discount <= 0);
    }
    if (el.summaryDiscountDisplay) {
      el.summaryDiscountDisplay.textContent = '- ' + formatRp(state.discount);
    }
    if (el.summaryTaxRow) {
      el.summaryTaxRow.classList.toggle('hidden', !(taxCalc.taxEnabled && taxCalc.taxAmount > 0));
    }
    if (el.summaryTaxLabel && taxCalc.taxEnabled && taxCalc.taxAmount > 0) {
      el.summaryTaxLabel.textContent =
        taxCalc.taxLabel +
        ' ' +
        taxCalc.taxRatePct +
        '%' +
        (taxCalc.taxInclusive ? ' (Termasuk)' : '');
    }
    if (el.summaryTaxDisplay && taxCalc.taxEnabled && taxCalc.taxAmount > 0) {
      el.summaryTaxDisplay.textContent =
        (taxCalc.taxInclusive ? '' : '+ ') + formatRp(taxCalc.taxAmount);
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

    var warehouseBlocked = isWarehouseRole();
    var canPay =
      !warehouseBlocked &&
      !state.busyCheckout &&
      state.cart.length > 0 &&
      subtotal > 0 &&
      received >= finalTotal;
    el.btnPayCash.disabled = !canPay;
    if (el.btnPayCashLabel) {
      el.btnPayCashLabel.textContent = warehouseBlocked
        ? 'Akun Gudang (Tidak Dapat Transaksi)'
        : state.busyCheckout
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
    if (el.btnClearCart) {
      el.btnClearCart.classList.toggle('hidden', state.layoutMode === 'catalog' || !hasItems);
    }
  }

  function renderCart() {
    syncCartActionControls();
    renderLastSaleBanner();

    if (state.cart.length === 0) {
      state.discount = 0;
      el.inputDiscount.value = '';
      if (el.inputCashReceived) el.inputCashReceived.value = '';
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
      if (el.catalogOrderCartTitle) {
        el.catalogOrderCartTitle.textContent = 'Keranjang Pesanan (0)';
      }
      if (el.btnCatalogClearCart) {
        el.btnCatalogClearCart.classList.add('hidden');
      }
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
      attachNumericInputGuard(qtyInput, { allowDecimal: false });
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

      var mQtyInput = document.createElement('input');
      mQtyInput.type = 'text';
      mQtyInput.className = 'qty-step-input';
      mQtyInput.value = String(item.qty);
      mQtyInput.setAttribute('inputmode', 'numeric');
      mQtyInput.setAttribute('aria-label', 'Jumlah ' + item.name);
      attachNumericInputGuard(mQtyInput, { allowDecimal: false });
      mQtyInput.addEventListener('change', function () {
        var parsed = parseMoneyInput(mQtyInput.value);
        updateCartItemQty(index, parsed > 0 ? parsed : item.qty);
      });
      mQtyInput.addEventListener('keydown', function (ev) {
        if (ev.isComposing || ev.keyCode === 229) return;
        if (ev.key === 'Enter') {
          ev.preventDefault();
          var parsed = parseMoneyInput(mQtyInput.value);
          updateCartItemQty(index, parsed > 0 ? parsed : item.qty);
        } else if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          mQtyInput.value = String(item.qty);
          mQtyInput.blur();
        }
      });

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
      mStepper.appendChild(mQtyInput);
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
    if (el.catalogOrderCartTitle) {
      var qtySum = state.cart.reduce(function (s, it) {
        return s + Number(it.qty || 0);
      }, 0);
      el.catalogOrderCartTitle.textContent = 'Keranjang Pesanan (' + qtySum + ')';
    }
    if (el.btnCatalogClearCart) {
      el.btnCatalogClearCart.classList.toggle('hidden', state.cart.length === 0);
    }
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
      applyLayoutMode(resolveEffectiveLayoutMode(), false);
      await refreshCatalog(el.searchInput.value);
      renderCart();
    } catch (err) {
      showToast('Gagal memuat data lokal: ' + String(err), 'error');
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
    if (isWarehouseRole()) {
      showToast('Akun Gudang tidak memiliki izin transaksi kasir offline.', 'error');
      return;
    }
    var invoke = getInvoke();
    if (!invoke) return;

    var subtotal = getCartSubtotal();
    var discount = Math.min(state.discount, computeMaxAllowedDiscount(subtotal));
    var taxCalc = calculateOfflineTax(Math.max(0, Math.round((subtotal - discount) * 100) / 100));
    var finalTotal = taxCalc.grandTotal;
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
        tax_label: taxCalc.taxAmount > 0 ? taxCalc.taxLabel : '',
        tax_rate_pct: taxCalc.taxAmount > 0 ? taxCalc.taxRatePct : 0,
        tax_inclusive: taxCalc.taxInclusive,
        tax_base_amount: taxCalc.taxAmount > 0 ? taxCalc.taxBaseAmount : finalTotal,
        tax_amount: taxCalc.taxAmount,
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
        var catalogIncomplete = Boolean(state.activeScope && state.activeScope.catalog_incomplete);
        showToast(
          catalogIncomplete
            ? 'Barcode tidak ada di katalog lokal (sinkron katalog belum lengkap). Sinkronkan ulang saat online.'
            : 'Barcode "' + code + '" tidak ditemukan di katalog lokal.',
          'warning'
        );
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
      tax_label: snap.tax_label || '',
      tax_rate_pct: Number(snap.tax_rate_pct || 0),
      tax_inclusive: snap.tax_inclusive !== false,
      tax_base_amount:
        snap.tax_base_amount != null ? Number(snap.tax_base_amount) : Number(snap.total || 0),
      tax_amount: Number(snap.tax_amount || 0),
      payment_received: Number(snap.payment_received || snap.total || 0),
      change: Number(snap.change || 0),
      timestamp: entry.created_at || new Date().toISOString(),
      offline_pending: entry.status !== 'synced',
    };
    void printReceiptNative(receipt, false);
    showDialogOrToast(
      el.outboxDialog,
      el.outboxDialogStatus,
      'Mencetak ulang struk ' + entry.offline_receipt_code + '.',
      'info'
    );
  }

  function exportOutboxJson() {
    var entries = Array.isArray(state.outboxEntries) ? state.outboxEntries : [];
    if (entries.length === 0) {
      showDialogOrToast(
        el.outboxDialog,
        el.outboxDialogStatus,
        'Tidak ada transaksi antrean untuk diekspor.',
        'info'
      );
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
      showDialogOrToast(
        el.outboxDialog,
        el.outboxDialogStatus,
        'Antrean diekspor ke fahinex-outbox-' + dateStamp + '.json.',
        'success'
      );
    } catch (err) {
      showDialogOrToast(
        el.outboxDialog,
        el.outboxDialogStatus,
        'Gagal mengekspor JSON antrean: ' + String(err),
        'error'
      );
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
      var subState = String((state.activeScope && state.activeScope.subscription_state) || '')
        .trim()
        .toLowerCase();
      var subLabel =
        subState === 'suspended'
          ? ' · Akun ditangguhkan'
          : subState === 'expired'
            ? ' · Langganan berakhir'
            : '';
      el.syncScopeLabel.textContent =
        scopeLabel +
        subLabel +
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
        state.busySync || !state.paired || !state.hasSyncSession || isOfflineBrowser;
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
              showDialogOrToast(
                el.outboxDialog,
                el.outboxDialogStatus,
                'Transaksi diantrekan ulang untuk sinkronisasi.',
                'info'
              );
            } catch (err) {
              showDialogOrToast(el.outboxDialog, el.outboxDialogStatus, String(err), 'error');
            }
          });
          actions.appendChild(retryBtn);

          var delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'btn btn-danger';
          delBtn.textContent = 'Hapus';
          delBtn.addEventListener('click', async function () {
            if (entry.status !== 'conflict' && entry.status !== 'dead_letter') return;
            var statusText = formatOutboxStatusLabel(entry.status);
            if (
              typeof window.confirm === 'function' &&
              !window.confirm(
                'Hapus permanen transaksi ' +
                  entry.offline_receipt_code +
                  ' (' +
                  statusText +
                  ')? Data yang dihapus tidak akan masuk ke laporan cloud.'
              )
            ) {
              return;
            }
            try {
              await invoke('outbox_delete_sale', { checkoutKey: entry.checkout_key });
              await refreshOutboxDialog();
              showDialogOrToast(
                el.outboxDialog,
                el.outboxDialogStatus,
                'Transaksi bermasalah dihapus dari daftar Transaksi Tertunda.',
                'info'
              );
            } catch (err) {
              showDialogOrToast(el.outboxDialog, el.outboxDialogStatus, String(err), 'error');
            }
          });
          actions.appendChild(delBtn);
        }

        card.appendChild(actions);
        return card;
      });

      el.outboxEntriesList.replaceChildren.apply(el.outboxEntriesList, cards);
    } catch (err) {
      showToast('Gagal memuat Transaksi Tertunda: ' + String(err), 'error');
    }
  }

  function cleanSyncLoginError(err) {
    var msg = String(err || '').trim();
    var prefixes = [
      'AUTH:',
      'FORBIDDEN:',
      'SUBSCRIPTION_EXPIRED:',
      'TENANT_SUSPENDED:',
      'OFFLINE:',
      'SERVER_ERROR:',
      'Login sinkronisasi gagal:',
      'Login gagal:',
    ];
    var changed = true;
    while (changed && msg) {
      changed = false;
      for (var i = 0; i < prefixes.length; i += 1) {
        if (msg.indexOf(prefixes[i]) === 0) {
          msg = msg.slice(prefixes[i].length).trim();
          changed = true;
        }
      }
    }
    return msg || 'Terjadi kesalahan saat login sinkronisasi.';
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
      el.syncStatusMessage.textContent = '';
      var subState = String((res && res.scope && res.scope.subscription_state) || '')
        .trim()
        .toLowerCase();
      var isRestricted = Boolean(
        (res && res.subscription_blocked) || subState === 'expired' || subState === 'suspended'
      );
      await loadBootstrap((res.scope && res.scope.scope_key) || null);
      await refreshOutboxDialog();
      showDialogOrToast(
        el.outboxDialog,
        el.outboxDialogStatus,
        (res && res.message) ||
          (subState === 'suspended'
            ? 'Login berhasil, tetapi akun toko sedang ditangguhkan.'
            : subState === 'expired'
              ? 'Login berhasil, tetapi masa aktif langganan telah berakhir.'
              : 'Perangkat berhasil dipasangkan dan katalog disinkronkan.'),
        isRestricted ? 'warning' : 'success'
      );
    } catch (err) {
      el.syncStatusMessage.textContent = '';
      showDialogOrToast(
        el.outboxDialog,
        el.outboxDialogStatus,
        'Login sinkronisasi gagal: ' + cleanSyncLoginError(err),
        'error'
      );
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
      el.syncStatusMessage.textContent = '';
      var status = report && report.status;
      if (status === 'shift_required') {
        if (el.shiftRequiredNotice) el.shiftRequiredNotice.classList.remove('hidden');
        showDialogOrToast(
          el.outboxDialog,
          el.outboxDialogStatus,
          (report && report.message) || 'Buka shift kasir di Mode Online terlebih dahulu.',
          'warning'
        );
      } else if (status === 'auth_required') {
        state.authRequired = true;
        state.hasSyncSession = false;
        el.syncLoginForm.classList.remove('hidden');
        showDialogOrToast(
          el.outboxDialog,
          el.outboxDialogStatus,
          (report && report.message) || 'Silakan login ulang untuk melanjutkan sinkronisasi.',
          'warning'
        );
      } else if (status === 'subscription_expired') {
        var expMsg =
          (report && report.message) ||
          'Masa aktif langganan berakhir. Antrean transaksi tetap aman di perangkat ini — perpanjang langganan untuk melanjutkan sinkronisasi.';
        showDialogOrToast(el.outboxDialog, el.outboxDialogStatus, expMsg, 'warning');
      } else if (status === 'tenant_suspended') {
        var suspMsg =
          (report && report.message) ||
          'Akun toko sedang ditangguhkan sementara. Antrean transaksi tetap aman di perangkat ini.';
        showDialogOrToast(el.outboxDialog, el.outboxDialogStatus, suspMsg, 'warning');
      } else if (status === 'forbidden') {
        showDialogOrToast(
          el.outboxDialog,
          el.outboxDialogStatus,
          (report && report.message) ||
            'Akses ditolak. Akun ini tidak memiliki izin untuk sinkronisasi tersebut.',
          'error'
        );
      } else if (status === 'partial') {
        var syncedCnt = Number((report && report.synced_count) || 0);
        var conflictCnt = Number((report && report.conflict_count) || 0);
        var retriedCnt = Number((report && report.retried_count) || 0);
        var partialMsg =
          report && report.catalog_incomplete && syncedCnt === 0 && conflictCnt === 0
            ? report.message || 'Katalog offline belum lengkap. Silakan sinkronkan ulang.'
            : 'Sinkronisasi sebagian: ' +
              syncedCnt +
              ' berhasil, ' +
              conflictCnt +
              ' konflik' +
              (retriedCnt > 0 ? ', ' + retriedCnt + ' dijadwalkan ulang' : '') +
              (report && report.catalog_incomplete ? ' (katalog belum lengkap)' : '') +
              '.';
        showDialogOrToast(el.outboxDialog, el.outboxDialogStatus, partialMsg, 'warning');
      } else if (status === 'offline') {
        showDialogOrToast(
          el.outboxDialog,
          el.outboxDialogStatus,
          (report && report.message) || 'Tidak dapat terhubung ke server. Periksa koneksi jaringan.',
          'warning'
        );
      } else if (status === 'error') {
        showDialogOrToast(
          el.outboxDialog,
          el.outboxDialogStatus,
          (report && report.message) || 'Terjadi gangguan pada server saat sinkronisasi.',
          'error'
        );
      } else if (status === 'synced') {
        state.authRequired = false;
        showDialogOrToast(
          el.outboxDialog,
          el.outboxDialogStatus,
          report.synced_count > 0
            ? report.synced_count + ' transaksi berhasil disinkronkan.'
            : (report && report.message) || 'Sinkronisasi selesai.',
          'success'
        );
      } else if (status === 'idle') {
        showDialogOrToast(
          el.outboxDialog,
          el.outboxDialogStatus,
          (report && report.message) || 'Tidak ada antrean transaksi yang perlu disinkronkan.',
          'info'
        );
      } else if (report && report.catalog_incomplete) {
        showDialogOrToast(
          el.outboxDialog,
          el.outboxDialogStatus,
          report.message || 'Katalog offline belum lengkap. Silakan sinkronkan ulang.',
          'warning'
        );
      } else if (report && report.synced_count > 0) {
        showDialogOrToast(
          el.outboxDialog,
          el.outboxDialogStatus,
          report.synced_count + ' transaksi berhasil disinkronkan.',
          'success'
        );
      } else {
        showDialogOrToast(
          el.outboxDialog,
          el.outboxDialogStatus,
          (report && report.message) || 'Sinkronisasi selesai.',
          'info'
        );
      }
      await loadBootstrap(state.scopeKey);
    } catch (err) {
      el.syncStatusMessage.textContent = '';
      showDialogOrToast(
        el.outboxDialog,
        el.outboxDialogStatus,
        'Sinkronisasi gagal: ' + cleanSyncLoginError(err),
        'error'
      );
    } finally {
      state.busySync = false;
      await refreshOutboxDialog();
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
        (remaining > 0 ? ' ' + remaining + ' transaksi tertunda tetap aman di perangkat ini.' : '');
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

  function getConfiguredServerUrl() {
    var raw = state.desktopConfig && state.desktopConfig.server_url;
    return raw ? String(raw).trim() : '';
  }

  async function probeServerOnlineQuietly() {
    var invoke = getInvoke();
    if (!invoke || state.busyCheckout || state.busySync) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      state.serverOnlineDetected = false;
      renderOnlineProbeButton();
      return;
    }
    var targetUrl = getConfiguredServerUrl();
    if (!targetUrl) {
      state.serverOnlineDetected = false;
      renderOnlineProbeButton();
      return;
    }
    try {
      var health = await invoke('check_server_health', { serverUrl: targetUrl });
      var nextOnline = Boolean(health && health.ok);
      var becameOnline = nextOnline && !state.serverOnlineDetected;
      state.serverOnlineDetected = nextOnline;
      if (becameOnline && !state.busyCheckout && !state.busySync) {
        if (getScopePendingCount() > 0) {
          void handleSyncNowQuietly();
        }
      }
    } catch (err) {
      state.serverOnlineDetected = false;
    }
    renderOnlineProbeButton();
  }

  async function handleSyncNowQuietly() {
    var invoke = getInvoke();
    if (!invoke || state.busySync || !state.scopeKey) return;
    state.busySync = true;
    try {
      var report = await invoke('offline_sync_now', { scopeKey: state.scopeKey });
      var syncedCount = Number((report && report.synced_count) || 0);
      if (syncedCount > 0 && Date.now() - lastAutoSyncToastAt > AUTO_SYNC_TOAST_DEDUP_MS) {
        lastAutoSyncToastAt = Date.now();
        showToast(
          syncedCount + ' transaksi offline berhasil disinkronkan otomatis.',
          'success'
        );
      }
      await loadBootstrap(state.scopeKey);
      if (el.outboxDialog && el.outboxDialog.open) {
        await refreshOutboxDialog();
      }
    } catch (err) {
      // Quiet auto-sync retry will run on the next healthy poll
    } finally {
      state.busySync = false;
    }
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
    void probeServerOnlineQuietly();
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
    var targetUrl = getConfiguredServerUrl();
    if (!targetUrl) {
      showDialogOrToast(
        el.outboxDialog,
        el.outboxDialogStatus,
        'Alamat server toko belum tersedia. Buka Pengaturan Perangkat untuk memeriksa koneksi.',
        'warning'
      );
      return;
    }
    try {
      var health = await invoke('check_server_health', { serverUrl: targetUrl });
      if (health && health.ok) {
        if (!confirmLeaveIfPending('mode server online')) return;
        window.location.replace(targetUrl.replace(/\/+$/, ''));
      } else {
        leavingConfirmed = false;
        showDialogOrToast(
          el.outboxDialog,
          el.outboxDialogStatus,
          (health && health.message) || 'Server masih offline. Tetap di mode kasir offline.',
          'warning'
        );
      }
    } catch (err) {
      leavingConfirmed = false;
      showDialogOrToast(
        el.outboxDialog,
        el.outboxDialogStatus,
        'Server belum terjangkau: ' + String(err),
        'warning'
      );
    }
  }

  function openManualDialogWithName(initialName) {
    el.manualForm.reset();
    setInlineStatus(el.manualError, '', 'info');
    el.manualQty.value = '1';
    if (initialName) el.manualName.value = initialName;
    if (!el.manualDialog.open) {
      el.manualDialog.showModal();
    }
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

    if (typeof window.addEventListener === 'function') {
      window.addEventListener('beforeunload', function (ev) {
        if (leavingConfirmed || !hasPendingWorkBeforeLeave()) return;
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

    // Dual-mode layout toggle & smooth wheel horizontal scrolling
    bindHorizontalWheelScroll(el.catalogViewCategories);
    bindHorizontalWheelScroll(el.heldCartsStrip);
    if (el.btnLayoutRetail) {
      el.btnLayoutRetail.addEventListener('click', function () {
        applyLayoutMode('retail', true);
      });
    }
    if (el.btnLayoutCatalog) {
      el.btnLayoutCatalog.addEventListener('click', function () {
        applyLayoutMode('catalog', true);
      });
    }
    function clearActiveCartWithConfirm() {
      if (state.cart.length === 0) return;
      if (
        typeof window.confirm === 'function' &&
        !window.confirm('Kosongkan ' + state.cart.length + ' item di keranjang?')
      ) {
        return;
      }
      state.cart = [];
      state.discount = 0;
      if (el.inputDiscount) el.inputDiscount.value = '';
      renderCart();
      focusBarcodeInput();
      var invoke = getInvoke();
      var mode = state.desktopConfig && state.desktopConfig.customer_display_mode;
      if (invoke && mode && mode !== 'off') {
        void invoke('clear_customer_display').catch(function () {});
      }
    }

    if (el.btnCatalogClearCart) {
      el.btnCatalogClearCart.addEventListener('click', clearActiveCartWithConfirm);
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

    el.btnClearCart.addEventListener('click', clearActiveCartWithConfirm);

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
      void window.__TAURI__.event.listen('fahinex://outbox-updated', function (ev) {
        var payload = ev && ev.payload;
        var activeEl = document.activeElement;
        var editingCartInput =
          activeEl &&
          el.cartList &&
          typeof el.cartList.contains === 'function' &&
          el.cartList.contains(activeEl) &&
          String(activeEl.tagName || '').toUpperCase() === 'INPUT';
        if (payload && payload.status === 'auth_required') {
          state.authRequired = true;
          state.hasSyncSession = false;
          showToast(
            payload.message || 'Sesi sinkronisasi berakhir. Silakan login ulang.',
            'warning'
          );
        } else if (payload && payload.status === 'shift_required') {
          showToast(
            payload.message || 'Buka shift kasir di Mode Online untuk menyinkronkan antrean.',
            'warning'
          );
        } else if (payload && payload.status === 'subscription_expired') {
          showToast(
            payload.message ||
              'Masa aktif langganan berakhir. Antrean transaksi tetap aman di perangkat ini.',
            'warning'
          );
        } else if (payload && payload.status === 'tenant_suspended') {
          showToast(
            payload.message ||
              'Akun toko sedang ditangguhkan sementara. Antrean transaksi tetap aman di perangkat ini.',
            'warning'
          );
        } else if (payload && payload.status === 'forbidden') {
          showToast(
            payload.message ||
              'Akses ditolak. Akun ini tidak memiliki izin untuk sinkronisasi.',
            'error'
          );
        } else if (payload && payload.status === 'error') {
          showToast(
            payload.message || 'Terjadi gangguan server saat sinkronisasi latar belakang.',
            'error'
          );
        } else if (payload && Number(payload.synced_count || 0) > 0) {
          var bgSyncedCount = Number(payload.synced_count);
          if (Date.now() - lastAutoSyncToastAt > AUTO_SYNC_TOAST_DEDUP_MS) {
            lastAutoSyncToastAt = Date.now();
            showToast(
              bgSyncedCount + ' transaksi offline berhasil disinkronkan otomatis.',
              'success'
            );
          }
        }
        if (!editingCartInput) {
          void loadBootstrap(state.scopeKey);
        }
        if (el.outboxDialog && el.outboxDialog.open) {
          void refreshOutboxDialog();
        }
      });
    }

    // Discount & Cash Inputs (formatted ribuan id-ID)
    if (el.discountDetails) {
      el.discountDetails.addEventListener('toggle', renderSummary);
    }
    attachNumericInputGuard(el.inputDiscount, {
      allowDecimal: false,
      allowDotSeparator: true,
      onValid: function (raw) {
        var parsed = parseMoneyInput(raw);
        el.inputDiscount.value = formatMoneyInput(parsed);
        renderSummary();
      },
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

    attachNumericInputGuard(el.inputCashReceived, {
      allowDecimal: false,
      allowDotSeparator: true,
      onValid: function (raw) {
        var parsed = parseMoneyInput(raw);
        el.inputCashReceived.value = formatMoneyInput(parsed);
        renderSummary();
      },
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

    attachNumericInputGuard(el.manualQty, { allowDecimal: false });
    attachNumericInputGuard(el.manualPrice, { allowDecimal: false });

    el.manualForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = el.manualName.value.trim();
      var qtyNum = Number(el.manualQty.value);
      var unitPrice = Math.round(Number(el.manualPrice.value) || 0);
      if (
        !name ||
        !Number.isFinite(qtyNum) ||
        qtyNum < 1 ||
        qtyNum > MAX_MANUAL_ITEM_QTY ||
        unitPrice <= 0
      ) {
        setInlineStatus(
          el.manualError,
          'Nama, jumlah (1-' + MAX_MANUAL_ITEM_QTY + '), dan harga item manual wajib valid (> Rp 0).',
          'error'
        );
        return;
      }
      var qty = Math.floor(qtyNum);
      setInlineStatus(el.manualError, '', 'info');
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
      setInlineStatus(el.outboxDialogStatus, '', 'info');
      if (!el.outboxDialog.open) {
        el.outboxDialog.showModal();
      }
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
        leavingConfirmed = false;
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
        var exactTotal = calculateOfflineTax(Math.max(0, Math.round((subtotal - state.discount) * 100) / 100)).grandTotal;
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
      var modalOpen =
        typeof document.querySelector === 'function' &&
        Boolean(document.querySelector('dialog[open]'));
      if (modalOpen && e.key !== 'Escape') return;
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
        var exactTotal = calculateOfflineTax(Math.max(0, Math.round((subtotal - state.discount) * 100) / 100)).grandTotal;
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

  async function restoreStagedOnlineCart() {
    var invoke = getInvoke();
    if (!invoke || state.cart.length > 0) return;
    try {
      var handoff = await invoke('offline_take_cart_handoff', { scopeKey: state.scopeKey });
      if (!handoff || !Array.isArray(handoff.items) || handoff.items.length === 0) return;

      var rec = await reconcileItemsWithSqlite(handoff.items);
      if (rec.items.length === 0) {
        if (rec.skipped > 0) {
          showToast(
            'Keranjang online tidak dapat dipulihkan (' + formatSkippedItemsSummary(rec) + ').',
            'warning'
          );
        }
        return;
      }
      state.cart = rec.items;
      var subtotal = getCartSubtotal();
      var clampedDiscount = Math.min(
        computeMaxAllowedDiscount(subtotal),
        Math.max(0, Number(handoff.discount) || 0)
      );
      state.discount = clampedDiscount;
      if (el.inputDiscount) el.inputDiscount.value = formatMoneyInput(clampedDiscount);
      state.lastSaleBannerDismissed = true;
      renderCart();
      showToast(
        rec.skipped > 0
          ? 'Keranjang aktif (' + rec.items.length + ' item) dipulihkan; ' + formatSkippedItemsSummary(rec) + ' dilewati.'
          : 'Keranjang aktif (' + rec.items.length + ' item) dipulihkan dari Mode Online.',
        rec.skipped > 0 ? 'warning' : 'info'
      );
    } catch (err) {}
  }

  wireEvents();
  startClock();
  renderOnlineProbeButton();
  void loadBootstrap(null).then(async function () {
    await restoreStagedOnlineCart();
    if (startedFromFailover) {
      showToast(
        'Server tidak terjangkau — dialihkan otomatis ke Mode Kasir Offline.',
        'warning'
      );
    }
    focusBarcodeInput();
    startPassiveServerProbe();
  });
})();
