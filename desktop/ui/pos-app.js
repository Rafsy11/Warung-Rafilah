(function () {
  'use strict';

  var MAX_OFFLINE_MANUAL_DISCOUNT_PCT = 25;
  var PERCENT_DIVISOR = 100;
  var SEARCH_DEBOUNCE_MS = 180;
  var KASIR_SEARCH_MIN_CHARS = 2;
  var KASIR_DROPDOWN_LIMIT = 20;
  var LOW_STOCK_THRESHOLD = 5;
  var BARCODE_DEDUP_MS = 400;
  var MAX_SEGMENT_DOTS = 10;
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
    catalog: [],
    catalogCategory: 'Semua',
    quickPickOpen: false,
    searchResults: [],
    searchSelectedIdx: -1,
    browseAllOpen: false,
    discounts: [],
    cart: [],
    selectedCartIds: [],
    heldCarts: [],
    discount: 0,
    lastReceipt: null,
    kioskState: null,
    desktopConfig: null,
    loyaltyProgram: null,
    selectedCustomer: null,
    customerResults: [],
    loyaltyExpanded: false,
    stockItems: [],
    localReport: null,
    activeTab: 'panel-pos',
    utilityMenuOpen: false,
    accountMenuOpen: false,
    themePreference: 'dark',
    resolvedTheme: 'dark',
    secondaryDisplayOpen: false,
    lastBarcodeScan: { code: '', at: 0 },
    busyCheckout: false,
    busySync: false,
  };

  var searchTimer = null;
  var dropdownTimer = null;
  var stockSearchTimer = null;
  var toastTimer = null;
  var clockTimer = null;

  var el = {
    storeTitle: document.getElementById('store-title'),
    scopeSubtitle: document.getElementById('scope-subtitle'),
    offlineModeBadge: document.getElementById('offline-mode-badge'),
    headerClock: document.getElementById('pos-header-clock'),
    outboxCount: document.getElementById('outbox-count'),
    btnOpenOutbox: document.getElementById('btn-open-outbox'),
    btnCheckOnline: document.getElementById('btn-check-online'),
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
    btnAccountLogin: document.getElementById('btn-account-login'),
    btnAccountSync: document.getElementById('btn-account-sync'),
    btnAccountLogout: document.getElementById('btn-account-logout'),
    userProfilePill: document.getElementById('user-profile-pill'),
    userInitials: document.getElementById('user-initials'),
    userDisplayName: document.getElementById('user-display-name'),
    tabBtnPos: document.getElementById('tab-btn-pos'),
    tabBtnStock: document.getElementById('tab-btn-stock'),
    tabBtnReport: document.getElementById('tab-btn-report'),
    tabBtnDiag: document.getElementById('tab-btn-diag'),
    panelPos: document.getElementById('panel-pos'),
    panelStock: document.getElementById('panel-stock'),
    panelReport: document.getElementById('panel-report'),
    panelDiag: document.getElementById('panel-diag'),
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
    btnBulkRemoveCart: document.getElementById('btn-bulk-remove-cart'),
    bulkRemoveLabel: document.getElementById('bulk-remove-label'),
    heldCartsStrip: document.getElementById('held-carts-quick-strip'),
    heldCartsLabel: document.getElementById('held-carts-label'),
    heldCartsList: document.getElementById('held-carts-list'),
    checkboxSelectAllCart: document.getElementById('checkbox-select-all-cart'),
    catalogMeta: document.getElementById('catalog-meta'),
    catalogList: document.getElementById('catalog-list'),
    cartList: document.getElementById('cart-list'),
    btnClearCart: document.getElementById('btn-clear-cart'),
    loyaltyDisclosureBtn: document.getElementById('pos-loyalty-disclosure-btn'),
    loyaltyExpandedPanel: document.getElementById('pos-loyalty-expanded-panel'),
    btnCloseLoyalty: document.getElementById('btn-close-loyalty'),
    customerSearchInput: document.getElementById('customer-search-input'),
    btnSearchCustomer: document.getElementById('btn-search-customer'),
    customerResultsList: document.getElementById('customer-results-list'),
    selectedCustomerBox: document.getElementById('selected-customer-box'),
    selectedCustomerName: document.getElementById('selected-customer-name'),
    selectedCustomerStamps: document.getElementById('selected-customer-stamps'),
    selectedCustomerStampDots: document.getElementById('selected-customer-stamp-dots'),
    btnClearCustomer: document.getElementById('btn-clear-customer'),
    loyaltyEarnPreview: document.getElementById('loyalty-earn-preview'),
    summarySubtotalRow: document.getElementById('summary-subtotal-row'),
    summarySubtotal: document.getElementById('summary-subtotal'),
    summaryDiscountRow: document.getElementById('summary-discount-row'),
    summaryDiscountDisplay: document.getElementById('summary-discount-display'),
    discountSummaryLabel: document.getElementById('discount-summary-label'),
    discountSummaryVal: document.getElementById('discount-summary-val'),
    discountDetails: document.getElementById('pos-discount-details'),
    inputDiscount: document.getElementById('input-discount'),
    btnClearDiscount: document.getElementById('btn-clear-discount'),
    offlinePromoPills: document.getElementById('offline-promo-pills'),
    summaryTotal: document.getElementById('summary-total'),
    inputCashReceived: document.getElementById('input-cash-received'),
    quickCashGrid: document.getElementById('quick-cash-grid'),
    btnExactCash: document.getElementById('btn-exact-cash'),
    summaryChange: document.getElementById('summary-change'),
    cashShortfallHint: document.getElementById('cash-shortfall-hint'),
    btnPayCash: document.getElementById('btn-pay-cash'),
    btnPayCashLabel: document.getElementById('btn-pay-cash-label'),
    btnFooterF7: document.getElementById('btn-footer-f7'),
    btnFooterAltn: document.getElementById('btn-footer-altn'),
    btnFooterF10: document.getElementById('btn-footer-f10'),
    btnFooterEsc: document.getElementById('btn-footer-esc'),
    toastBar: document.getElementById('toast-bar'),
    manualDialog: document.getElementById('manual-item-dialog'),
    manualForm: document.getElementById('manual-item-form'),
    manualName: document.getElementById('manual-name'),
    manualQty: document.getElementById('manual-qty'),
    manualPrice: document.getElementById('manual-price'),
    btnCloseManual: document.getElementById('btn-close-manual'),
    btnCancelManual: document.getElementById('btn-cancel-manual'),
    outboxDialog: document.getElementById('outbox-dialog'),
    btnCloseOutbox: document.getElementById('btn-close-outbox'),
    syncScopeLabel: document.getElementById('sync-scope-label'),
    syncSummaryLabel: document.getElementById('sync-summary-label'),
    syncLoginForm: document.getElementById('sync-login-form'),
    syncUsername: document.getElementById('sync-username'),
    syncPin: document.getElementById('sync-pin'),
    btnSyncLogin: document.getElementById('btn-sync-login'),
    openShiftForm: document.getElementById('open-shift-form'),
    shiftStartingCash: document.getElementById('shift-starting-cash'),
    btnOpenShift: document.getElementById('btn-open-shift'),
    btnSyncNow: document.getElementById('btn-sync-now'),
    btnSyncLogout: document.getElementById('btn-sync-logout'),
    syncStatusMessage: document.getElementById('sync-status-message'),
    outboxEntriesList: document.getElementById('outbox-entries-list'),
    stockSearchInput: document.getElementById('stock-search-input'),
    btnRefreshStock: document.getElementById('btn-refresh-stock'),
    stockTotalSku: document.getElementById('stock-total-sku'),
    stockLowCount: document.getElementById('stock-low-count'),
    stockTableBody: document.getElementById('stock-table-body'),
    reportDateWib: document.getElementById('report-date-wib'),
    reportTxCount: document.getElementById('report-tx-count'),
    reportTotalSales: document.getElementById('report-total-sales'),
    reportTotalDiscount: document.getElementById('report-total-discount'),
    reportPendingSync: document.getElementById('report-pending-sync'),
    btnRefreshReport: document.getElementById('btn-refresh-report'),
    reportTableBody: document.getElementById('report-table-body'),
    diagKioskStatus: document.getElementById('diag-kiosk-status'),
    diagAutostartStatus: document.getElementById('diag-autostart-status'),
    diagHwSummary: document.getElementById('diag-hw-summary'),
    diagCrashCount: document.getElementById('diag-crash-count'),
    diagLogPath: document.getElementById('diag-log-path'),
    diagCrashList: document.getElementById('diag-crash-list'),
    diagLogLines: document.getElementById('diag-log-lines'),
    btnDiagToggleDisplay: document.getElementById('btn-diag-toggle-display'),
    btnDiagTareScale: document.getElementById('btn-diag-tare-scale'),
    btnDiagRefresh: document.getElementById('btn-diag-refresh'),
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
    if (
      state.activeTab === 'panel-pos' &&
      el.searchInput &&
      typeof el.searchInput.focus === 'function'
    ) {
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
      el.btnSyncLogout,
      el.btnOpenShift,
      el.btnCheckOnline,
      el.btnReprintLast,
      el.btnKickDrawer,
      el.btnKioskToggle,
      el.btnOpenLauncher,
      el.btnReadScale,
      el.btnAccountLogin,
      el.btnAccountSync,
      el.btnAccountLogout,
      el.btnDiagRefresh,
      el.btnDiagTareScale,
      el.btnDiagToggleDisplay,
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

  function showToast(message, tone) {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    el.toastBar.dataset.tone = tone || 'info';
    el.toastBar.textContent = message;
    el.toastBar.classList.remove('hidden');
    toastTimer = setTimeout(function () {
      el.toastBar.classList.add('hidden');
    }, 4200);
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
    var maxAllowed = pctCap;

    for (var i = 0; i < state.discounts.length; i += 1) {
      var d = state.discounts[i];
      if (!d || d.is_active === false || d.discount_type !== 'global') continue;
      if (Number(d.min_purchase_amount || 0) > totalAmount) continue;
      var promoAmt =
        d.value_type === 'percentage'
          ? Math.round(((totalAmount * Number(d.discount_value)) / PERCENT_DIVISOR) * 100) / 100
          : Number(d.discount_value);
      if (promoAmt > maxAllowed) {
        maxAllowed = promoAmt;
      }
    }

    return Math.min(totalAmount, maxAllowed);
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
    el.heldCartsLabel.textContent = 'Antrean (' + state.heldCarts.length + '):';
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
      restoreBtn.textContent =
        entry.label + ' · ' + itemCount + ' item · ' + formatRp(entry.total);
      restoreBtn.addEventListener('click', function () {
        if (state.cart.length > 0) {
          showToast('Selesaikan atau tahan keranjang aktif terlebih dahulu.', 'warning');
          return;
        }
        state.cart = Array.isArray(entry.items) ? entry.items.slice() : [];
        state.discount = Number(entry.discount || 0);
        el.inputDiscount.value = formatMoneyInput(state.discount);
        state.selectedCartIds = [];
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
    state.selectedCartIds = [];
    el.inputDiscount.value = '';
    renderHeldCarts();
    renderCart();
    showToast('Transaksi diparkir sementara.', 'info');
  }

  function addCatalogProductToCart(product) {
    var maxStock = Math.max(0, Math.floor(Number(product.effective_stock || 0)));
    if (maxStock <= 0) {
      showToast('Stok "' + product.name + '" habis (0).', 'warning');
      return;
    }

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

  function renderHeader() {
    var storeName =
      (state.storeSettings && state.storeSettings.store_name) ||
      (state.activeScope && state.activeScope.tenant_name) ||
      'Fahinex POS';
    el.storeTitle.textContent = storeName;

    var userLabel = 'Kasir';
    var outletLabel = '';
    if (state.paired && state.activeScope) {
      outletLabel = state.activeScope.outlet_name || state.activeScope.outlet_id || '';
      userLabel = state.activeScope.full_name || state.activeScope.username || 'Kasir';
      el.scopeSubtitle.textContent = outletLabel + ' · ' + userLabel;
      if (el.userProfilePill) {
        el.userProfilePill.setAttribute('title', outletLabel + ' · ' + userLabel);
      }
      el.offlineModeBadge.textContent = 'Offline · Lokal';
    } else {
      el.scopeSubtitle.textContent = 'Belum dipasangkan · Mode manual';
      if (el.userProfilePill) {
        el.userProfilePill.setAttribute('title', 'Belum dipasangkan — klik untuk menu akun');
      }
      el.offlineModeBadge.textContent = 'Offline';
    }

    var pendingTotal = getScopePendingCount();
    var pendingAll = getEffectivePendingAllScopes();
    var hasConflict =
      Number(state.outboxSummary.conflict_count || 0) +
        Number(state.outboxSummary.dead_letter_count || 0) >
      0;

    if (el.accountFullName) {
      el.accountFullName.textContent = state.paired ? userLabel : 'Belum Login';
    }
    if (el.accountMetaLine) {
      if (state.paired && state.activeScope) {
        var uname = state.activeScope.username ? '@' + state.activeScope.username : '';
        el.accountMetaLine.textContent = [uname, outletLabel].filter(Boolean).join(' · ');
      } else {
        el.accountMetaLine.textContent = 'Mode kasir offline lokal (manual)';
      }
    }
    if (el.accountEmailLine) {
      var email = state.activeScope && state.activeScope.user_email;
      el.accountEmailLine.textContent = email || '';
      el.accountEmailLine.classList.toggle('hidden', !email);
    }
    if (el.accountPlanBadge) {
      var planLabel = state.activeScope && state.activeScope.plan_label;
      el.accountPlanBadge.textContent = planLabel || '';
      el.accountPlanBadge.classList.toggle('hidden', !planLabel);
    }
    if (el.accountPendingBadge) {
      el.accountPendingBadge.textContent = pendingAll + ' transaksi belum sinkron';
      el.accountPendingBadge.classList.toggle('hidden', pendingAll <= 0);
    }
    if (el.btnAccountLogin) {
      el.btnAccountLogin.classList.toggle('hidden', state.paired && state.hasSyncSession && !state.authRequired);
    }
    if (el.btnAccountSync) {
      el.btnAccountSync.disabled =
        !state.paired ||
        !state.hasSyncSession ||
        pendingTotal <= 0 ||
        (typeof navigator !== 'undefined' && navigator.onLine === false);
    }
    if (el.btnAccountLogout) {
      el.btnAccountLogout.classList.toggle('hidden', !state.paired && !state.hasSyncSession);
    }

    if (el.userDisplayName) {
      el.userDisplayName.textContent = userLabel;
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
      b.className = 'cat-pill';
      b.setAttribute('aria-pressed', cat === state.catalogCategory ? 'true' : 'false');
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
        'Perangkat belum dipasangkan ke server. Gunakan tombol "Item Manual (Alt+N)" atau login di menu Antrean.';
      el.catalogList.replaceChildren(info);
      el.catalogMeta.textContent = 'Belum dipasangkan';
      return;
    }

    var filtered =
      state.catalogCategory === 'Semua'
        ? state.catalog
        : state.catalog.filter(function (p) {
            return String((p && p.category) || '').trim() === state.catalogCategory;
          });

    el.catalogMeta.textContent = filtered.length + ' produk';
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
      var missTitle = document.createElement('div');
      missTitle.style.fontWeight = '600';
      missTitle.style.fontSize = '0.75rem';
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
      left.style.minWidth = '0';
      var nameEl = document.createElement('div');
      nameEl.style.fontWeight = '600';
      nameEl.style.fontSize = '0.75rem';
      nameEl.textContent = prod.name;
      var metaEl = document.createElement('div');
      metaEl.className = 'search-option-meta';
      metaEl.textContent =
        (prod.barcode || 'Tanpa barcode') +
        ' · ' +
        (stock <= 0 ? 'Stok habis' : remaining <= 0 ? 'Maks di keranjang' : 'Sisa: ' + remaining);
      left.appendChild(nameEl);
      left.appendChild(metaEl);

      var priceEl = document.createElement('span');
      priceEl.className = 'mono';
      priceEl.style.fontSize = '0.75rem';
      priceEl.style.fontWeight = '600';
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

  function renderLoyaltyBox() {
    if (!el.selectedCustomerBox || !el.loyaltyEarnPreview) return;

    var hasMember = Boolean(state.selectedCustomer);
    if (el.loyaltyDisclosureBtn) {
      el.loyaltyDisclosureBtn.classList.toggle('hidden', hasMember || state.loyaltyExpanded);
      el.loyaltyDisclosureBtn.setAttribute(
        'aria-expanded',
        !hasMember && state.loyaltyExpanded ? 'true' : 'false'
      );
    }
    if (el.loyaltyExpandedPanel) {
      el.loyaltyExpandedPanel.classList.toggle('hidden', hasMember || !state.loyaltyExpanded);
    }

    if (hasMember) {
      el.selectedCustomerBox.classList.remove('hidden');
      if (el.selectedCustomerName) {
        el.selectedCustomerName.textContent =
          state.selectedCustomer.name +
          (state.selectedCustomer.phone ? ' (' + state.selectedCustomer.phone + ')' : '');
      }
      var target =
        (state.loyaltyProgram && Number(state.loyaltyProgram.stamps_target)) || 10;
      var current = Number(state.selectedCustomer.stamp_balance || 0);
      var subtotal = getCartSubtotal();
      var finalTotal = Math.max(0, Math.round((subtotal - state.discount) * 100) / 100);
      var minSpend =
        (state.loyaltyProgram && Number(state.loyaltyProgram.min_spend_per_stamp)) || 10000;
      var incoming = state.loyaltyProgram && state.loyaltyProgram.enabled && minSpend > 0
        ? Math.floor(finalTotal / minSpend)
        : 0;
      if (el.selectedCustomerStamps) {
        el.selectedCustomerStamps.textContent =
          String(current) +
          '/' +
          String(target) +
          ' stempel' +
          (incoming > 0 ? ' (+' + incoming + ')' : '');
      }
      if (el.selectedCustomerStampDots) {
        if (target <= MAX_SEGMENT_DOTS) {
          var dotsWrap = document.createElement('div');
          dotsWrap.className = 'stamp-dots-grid';
          dotsWrap.style.gridTemplateColumns = 'repeat(' + target + ', minmax(0, 1fr))';
          for (var d = 0; d < target; d += 1) {
            var dot = document.createElement('span');
            dot.className = 'stamp-dot';
            if (d < current) dot.className += ' is-filled';
            else if (d < current + incoming) dot.className += ' is-incoming';
            dotsWrap.appendChild(dot);
          }
          el.selectedCustomerStampDots.replaceChildren(dotsWrap);
        } else {
          var track = document.createElement('div');
          track.className = 'stamp-bar-track';
          var fill = document.createElement('div');
          fill.className = 'stamp-bar-fill';
          fill.style.width = Math.min(100, Math.round(((current + incoming) / target) * 100)) + '%';
          track.appendChild(fill);
          el.selectedCustomerStampDots.replaceChildren(track);
        }
      }
    } else {
      el.selectedCustomerBox.classList.add('hidden');
    }

    var netSubtotal = getCartSubtotal();
    var netTotal = Math.max(0, Math.round((netSubtotal - state.discount) * 100) / 100);
    if (state.loyaltyProgram && state.loyaltyProgram.enabled) {
      var minSp = Number(state.loyaltyProgram.min_spend_per_stamp || 10000);
      var estStamps = minSp > 0 ? Math.floor(netTotal / minSp) : 0;
      el.loyaltyEarnPreview.textContent = hasMember
        ? 'Estimasi +' +
          estStamps +
          ' stempel saat sinkron (penukaran hadiah hanya online).'
        : state.loyaltyProgram.program_name +
          ' aktif · Min ' +
          formatRp(minSp) +
          '/stempel (penukaran hadiah hanya online).';
    } else {
      el.loyaltyEarnPreview.textContent =
        'Kaitkan member untuk catat stempel saat sinkron (penukaran hadiah hanya online).';
    }
  }

  function renderOfflinePromoPills() {
    if (!el.offlinePromoPills) return;
    var subtotal = getCartSubtotal();
    var globals = [];
    for (var i = 0; i < state.discounts.length; i += 1) {
      var d = state.discounts[i];
      if (d && d.is_active !== false && d.discount_type === 'global') {
        globals.push(d);
      }
    }
    var pills = globals.slice(0, 3).map(function (promo) {
      var meetsMin = !promo.min_purchase_amount || subtotal >= Number(promo.min_purchase_amount);
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'promo-pill-btn';
      b.disabled = !meetsMin;
      b.textContent =
        promo.name +
        ' (' +
        (promo.value_type === 'percentage'
          ? promo.discount_value + '%'
          : formatRp(promo.discount_value)) +
        ')';
      b.addEventListener('click', function () {
        var amount =
          promo.value_type === 'percentage'
            ? Math.round((subtotal * Number(promo.discount_value)) / PERCENT_DIVISOR)
            : Number(promo.discount_value);
        el.inputDiscount.value = formatMoneyInput(Math.min(computeMaxAllowedDiscount(subtotal), amount));
        renderSummary();
      });
      return b;
    });
    el.offlinePromoPills.replaceChildren.apply(el.offlinePromoPills, pills);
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
          'Diskon offline maksimal ' +
            MAX_OFFLINE_MANUAL_DISCOUNT_PCT +
            '% atau sesuai promo global aktif.',
          'warning'
        );
      }
    } else {
      state.discount = requestedDiscount;
    }

    var finalTotal = Math.max(0, Math.round((subtotal - state.discount) * 100) / 100);
    var received = parseMoneyInput(el.inputCashReceived.value);
    var change = received - finalTotal;

    el.summarySubtotal.textContent = formatRp(subtotal);
    if (el.summarySubtotalRow) {
      el.summarySubtotalRow.classList.toggle('hidden', subtotal <= 0);
    }
    if (el.summaryDiscountRow) {
      el.summaryDiscountRow.classList.toggle('hidden', state.discount <= 0);
    }
    if (el.summaryDiscountDisplay) {
      el.summaryDiscountDisplay.textContent = '- ' + formatRp(state.discount);
    }
    if (el.discountSummaryLabel) {
      el.discountSummaryLabel.textContent =
        state.discount > 0 ? 'Diskon diterapkan' : 'Tambahkan diskon';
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
    renderOfflinePromoPills();
    renderLoyaltyBox();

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

  function syncCartSelectionControls() {
    var activeIds = state.cart.map(function (it) {
      return it.id;
    });
    state.selectedCartIds = state.selectedCartIds.filter(function (id) {
      return activeIds.indexOf(id) >= 0;
    });
    var hasItems = state.cart.length > 0;
    if (el.btnHoldCart) el.btnHoldCart.classList.toggle('hidden', !hasItems);
    if (el.btnClearCart) el.btnClearCart.classList.toggle('hidden', !hasItems);
    if (el.checkboxSelectAllCart) {
      el.checkboxSelectAllCart.classList.toggle('hidden', !hasItems);
      el.checkboxSelectAllCart.checked =
        hasItems && state.selectedCartIds.length === state.cart.length;
    }
    if (el.btnBulkRemoveCart && el.bulkRemoveLabel) {
      var count = state.selectedCartIds.length;
      el.btnBulkRemoveCart.classList.toggle('hidden', count === 0);
      el.bulkRemoveLabel.textContent = 'Hapus (' + count + ')';
    }
  }

  function renderCart() {
    syncCartSelectionControls();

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
      var isSelected = state.selectedCartIds.indexOf(item.id) >= 0;
      var hasCap = !item.is_manual && typeof item.maxStock === 'number';
      var isOut = hasCap && item.maxStock <= 0;
      var isAtMax = hasCap && item.qty >= item.maxStock;
      var isAtMin = item.qty <= 1;

      var group = document.createElement('div');
      group.className = 'cart-row-group' + (isSelected ? ' is-selected' : '');

      // Desktop 6-Column Grid Row
      var row = document.createElement('article');
      row.className = 'cart-table-view cart-row-desktop';

      var checkCol = document.createElement('div');
      checkCol.className = 'col-check';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'cart-checkbox';
      cb.checked = isSelected;
      cb.setAttribute('aria-label', 'Pilih ' + item.name);
      cb.addEventListener('change', function () {
        var pos = state.selectedCartIds.indexOf(item.id);
        if (cb.checked && pos < 0) state.selectedCartIds.push(item.id);
        else if (!cb.checked && pos >= 0) state.selectedCartIds.splice(pos, 1);
        syncCartSelectionControls();
        group.classList.toggle('is-selected', cb.checked);
      });
      checkCol.appendChild(cb);

      var barcodeCol = document.createElement('div');
      barcodeCol.className = 'cart-row-barcode';
      barcodeCol.textContent = item.is_manual ? 'MANUAL' : item.barcode || '—';

      var nameCol = document.createElement('div');
      nameCol.className = 'cart-row-name-wrap';
      var nameEl = document.createElement('span');
      nameEl.className = 'cart-row-name';
      nameEl.textContent = item.name;
      nameCol.appendChild(nameEl);

      var badges = document.createElement('div');
      badges.className = 'cart-row-badges';
      if (item.appliedTierName) {
        var tierSpan = document.createElement('span');
        tierSpan.className = 'cart-tier-tag';
        tierSpan.textContent = item.appliedTierName;
        badges.appendChild(tierSpan);
      }
      if (item.activeDiscount) {
        var promoSpan = document.createElement('span');
        promoSpan.className = 'cart-tier-tag';
        promoSpan.textContent = 'Promo: ' + item.activeDiscount.name;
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
      decBtn.className = 'qty-step-btn';
      decBtn.textContent = '−';
      decBtn.setAttribute('aria-label', 'Kurangi jumlah ' + item.name);
      if (isAtMin) decBtn.setAttribute('aria-disabled', 'true');
      decBtn.addEventListener('click', function () {
        if (!isAtMin) updateCartItemQty(index, item.qty - 1);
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

      row.appendChild(checkCol);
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
      mPrice.textContent = formatRp(item.price) + ' × ' + item.qty;
      var mSub = document.createElement('span');
      mSub.className = 'mono';
      mSub.style.fontWeight = '700';
      mSub.textContent = formatRp(item.subtotal);
      mBot.appendChild(mPrice);
      mBot.appendChild(mSub);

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
        limit: 60,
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

      if (state.paired) {
        var extra = await Promise.all([
          invoke('offline_list_discounts', { scopeKey: state.scopeKey }).catch(function () {
            return [];
          }),
          invoke('offline_get_loyalty_program', { scopeKey: state.scopeKey }).catch(function () {
            return null;
          }),
        ]);
        state.discounts = extra[0] || [];
        state.loyaltyProgram = extra[1] || null;
      } else {
        state.discounts = [];
        state.loyaltyProgram = null;
        state.selectedCustomer = null;
      }

      if (el.btnReadScale && state.desktopConfig) {
        el.btnReadScale.classList.toggle('hidden', !state.desktopConfig.scale_enabled);
      }

      renderHeader();
      await refreshCatalog(el.searchInput.value);
      renderCart();
      if (state.activeTab === 'panel-stock') {
        await refreshStockTab();
      } else if (state.activeTab === 'panel-report') {
        await refreshReportTab();
      } else if (state.activeTab === 'panel-diag') {
        await refreshDiagnosticsTab();
      }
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
          customer_id: state.selectedCustomer ? state.selectedCustomer.id : null,
          redeem_loyalty_reward: false,
        },
      });

      var receipt = {
        transaction_code:
          (result && result.entry && result.entry.offline_receipt_code) || offlineCode,
        cashier: cashierName,
        customer_name: state.selectedCustomer ? state.selectedCustomer.name : undefined,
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
      state.selectedCartIds = [];
      state.discount = 0;
      state.selectedCustomer = null;
      state.loyaltyExpanded = false;
      state.customerResults = [];
      if (el.customerResultsList) {
        el.customerResultsList.classList.add('hidden');
        el.customerResultsList.replaceChildren();
      }
      if (el.customerSearchInput) el.customerSearchInput.value = '';
      el.inputDiscount.value = '';
      el.inputCashReceived.value = '';

      await loadBootstrap(state.scopeKey);
      showToast(
        'Transaksi Tunai (' + receipt.transaction_code + ') disimpan ke antrean SQLite.',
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

  async function handleSearchCustomers() {
    var invoke = getInvoke();
    if (!invoke || !el.customerResultsList) return;
    if (!state.paired) {
      showToast('Pasangkan perangkat terlebih dahulu untuk mencari member.', 'warning');
      return;
    }
    var query = el.customerSearchInput ? el.customerSearchInput.value.trim() : '';
    try {
      var rows = await invoke('offline_search_customers', {
        scopeKey: state.scopeKey,
        query: query,
        limit: 12,
      });
      state.customerResults = Array.isArray(rows) ? rows : [];
      if (state.customerResults.length === 0) {
        var empty = document.createElement('div');
        empty.className = 'hint';
        empty.style.padding = '0.5rem 0.625rem';
        empty.textContent = 'Member tidak ditemukan di cache lokal.';
        el.customerResultsList.replaceChildren(empty);
        el.customerResultsList.classList.remove('hidden');
        return;
      }

      var btns = state.customerResults.map(function (cust) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'customer-result-btn';
        var left = document.createElement('span');
        left.textContent = cust.name + (cust.phone ? ' · ' + cust.phone : '');
        var right = document.createElement('span');
        right.className = 'mono';
        right.textContent = String(cust.stamp_balance || 0) + ' stempel';
        b.appendChild(left);
        b.appendChild(right);
        b.addEventListener('click', function () {
          state.selectedCustomer = cust;
          state.loyaltyExpanded = false;
          el.customerResultsList.classList.add('hidden');
          el.customerResultsList.replaceChildren();
          renderLoyaltyBox();
        });
        return b;
      });
      el.customerResultsList.replaceChildren.apply(el.customerResultsList, btns);
      el.customerResultsList.classList.remove('hidden');
    } catch (err) {
      showToast('Gagal mencari member lokal: ' + String(err), 'error');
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

  async function refreshStockTab() {
    var invoke = getInvoke();
    if (!invoke || !el.stockTableBody) return;
    if (!state.paired) {
      var row = document.createElement('tr');
      var cell = document.createElement('td');
      cell.colSpan = 5;
      cell.className = 'empty-state-cell';
      cell.textContent = 'Perangkat belum dipasangkan. Login lewat menu Antrean untuk memuat stok lokal.';
      row.appendChild(cell);
      el.stockTableBody.replaceChildren(row);
      if (el.stockTotalSku) el.stockTotalSku.textContent = '0 SKU';
      if (el.stockLowCount) el.stockLowCount.textContent = '0 menipis';
      return;
    }
    try {
      var q = el.stockSearchInput ? el.stockSearchInput.value.trim() : '';
      var items = await invoke('offline_search_products', {
        scopeKey: state.scopeKey,
        query: q,
        limit: 200,
      });
      state.stockItems = Array.isArray(items) ? items : [];
      var lowCount = 0;
      var rows = state.stockItems.map(function (p) {
        var stock = Math.max(0, Math.floor(Number(p.effective_stock || 0)));
        if (stock <= LOW_STOCK_THRESHOLD) lowCount += 1;

        var tr = document.createElement('tr');
        var th = document.createElement('th');
        th.textContent = p.name;
        var tdBarcode = document.createElement('td');
        tdBarcode.className = 'mono';
        tdBarcode.textContent = p.barcode || '—';
        var tdCat = document.createElement('td');
        tdCat.textContent = p.category || '—';
        var tdPrice = document.createElement('td');
        tdPrice.className = 'mono';
        tdPrice.textContent = formatRp(Number(p.sell_price || 0));
        var tdStock = document.createElement('td');
        tdStock.className = 'mono';
        tdStock.textContent = String(stock) + (p.unit ? ' ' + p.unit : '');
        if (stock <= LOW_STOCK_THRESHOLD) {
          tdStock.style.color = stock === 0 ? 'var(--error)' : 'var(--warning)';
          tdStock.style.fontWeight = '700';
        }
        tr.appendChild(th);
        tr.appendChild(tdBarcode);
        tr.appendChild(tdCat);
        tr.appendChild(tdPrice);
        tr.appendChild(tdStock);
        return tr;
      });
      if (rows.length === 0) {
        var emptyTr = document.createElement('tr');
        var emptyTd = document.createElement('td');
        emptyTd.colSpan = 5;
        emptyTd.className = 'empty-state-cell';
        emptyTd.textContent = 'Tidak ada produk yang cocok.';
        emptyTr.appendChild(emptyTd);
        rows.push(emptyTr);
      }
      el.stockTableBody.replaceChildren.apply(el.stockTableBody, rows);
      if (el.stockTotalSku) el.stockTotalSku.textContent = state.stockItems.length + ' SKU';
      if (el.stockLowCount) el.stockLowCount.textContent = lowCount + ' menipis';
    } catch (err) {
      showToast('Gagal memuat daftar stok lokal: ' + String(err), 'error');
    }
  }

  async function refreshReportTab() {
    var invoke = getInvoke();
    if (!invoke || !el.reportTableBody) return;
    try {
      var report = await invoke('offline_get_local_daily_report', { scopeKey: state.scopeKey });
      state.localReport = report;
      if (!report) return;
      if (el.reportDateWib) el.reportDateWib.textContent = 'Tanggal WIB: ' + report.date_wib;
      if (el.reportTxCount) el.reportTxCount.textContent = String(report.tx_count || 0);
      if (el.reportTotalSales) el.reportTotalSales.textContent = formatRp(report.total_cash_sales || 0);
      if (el.reportTotalDiscount) el.reportTotalDiscount.textContent = formatRp(report.total_discount || 0);
      if (el.reportPendingSync) {
        var qCount = Number(report.queued_count || 0);
        el.reportPendingSync.textContent =
          qCount > 0 ? qCount + ' menunggu sinkron' : 'Semua tersinkron';
      }

      var txs = Array.isArray(report.transactions) ? report.transactions : [];
      var rows = txs.map(function (tx) {
        var tr = document.createElement('tr');
        var thCode = document.createElement('th');
        thCode.className = 'mono';
        thCode.textContent = tx.offline_receipt_code;
        var tdTime = document.createElement('td');
        tdTime.className = 'mono';
        tdTime.textContent = tx.created_at
          ? new Date(tx.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
          : '—';
        var tdCashier = document.createElement('td');
        tdCashier.textContent = tx.cashier || 'Kasir';
        var tdItems = document.createElement('td');
        tdItems.className = 'mono';
        tdItems.textContent = String(tx.items_count || 0);
        var tdTotal = document.createElement('td');
        tdTotal.className = 'mono';
        tdTotal.textContent = formatRp(tx.payable_amount || 0);
        var tdStatus = document.createElement('td');
        tdStatus.className = 'mono';
        tdStatus.textContent = tx.status;

        tr.appendChild(thCode);
        tr.appendChild(tdTime);
        tr.appendChild(tdCashier);
        tr.appendChild(tdItems);
        tr.appendChild(tdTotal);
        tr.appendChild(tdStatus);
        return tr;
      });
      if (rows.length === 0) {
        var emptyTr = document.createElement('tr');
        var emptyTd = document.createElement('td');
        emptyTd.colSpan = 6;
        emptyTd.className = 'empty-state-cell';
        emptyTd.textContent = 'Belum ada transaksi lokal hari ini.';
        emptyTr.appendChild(emptyTd);
        rows.push(emptyTr);
      }
      el.reportTableBody.replaceChildren.apply(el.reportTableBody, rows);
    } catch (err) {
      showToast('Gagal memuat laporan harian lokal: ' + String(err), 'error');
    }
  }

  async function refreshDiagnosticsTab() {
    var invoke = getInvoke();
    if (!invoke) return;
    try {
      var res = await Promise.all([
        invoke('get_kiosk_state').catch(function () {
          return null;
        }),
        invoke('get_autostart_status').catch(function () {
          return false;
        }),
        invoke('get_log_diagnostics', { maxLines: 40 }).catch(function () {
          return null;
        }),
      ]);
      var kiosk = res[0];
      var autostart = res[1];
      var diag = res[2];
      if (kiosk) state.kioskState = kiosk;

      if (el.diagKioskStatus) {
        el.diagKioskStatus.textContent = kiosk
          ? (kiosk.kiosk_mode ? 'Kiosk Aktif' : 'Normal') +
            (kiosk.pin_configured ? ' · PIN Terpasang' : ' · Tanpa PIN')
          : '—';
      }
      if (el.diagAutostartStatus) {
        el.diagAutostartStatus.textContent = autostart ? 'Aktif' : 'Nonaktif';
      }
      if (el.diagHwSummary && state.desktopConfig) {
        el.diagHwSummary.textContent =
          'Timbangan: ' +
          (state.desktopConfig.scale_enabled ? state.desktopConfig.scale_port || 'Aktif' : 'Off') +
          ' | Display: ' +
          (state.desktopConfig.customer_display_mode || 'off') +
          ' | Barcode: ' +
          (state.desktopConfig.barcode_hid_mode || 'wedge');
      }
      if (diag) {
        var crashes = Array.isArray(diag.crash_files) ? diag.crash_files : [];
        if (el.diagCrashCount) el.diagCrashCount.textContent = String(crashes.length);
        if (el.diagLogPath) {
          el.diagLogPath.textContent =
            diag.active_log_path + ' (' + diag.active_log_bytes + ' byte)';
        }
        if (el.diagCrashList) {
          el.diagCrashList.textContent =
            crashes.length > 0 ? 'Crash dump: ' + crashes.join(', ') : 'Crash dump: Tidak ada';
        }
        if (el.diagLogLines) {
          el.diagLogLines.textContent =
            diag.recent_lines && diag.recent_lines.length > 0
              ? diag.recent_lines.join('\n')
              : '(Belum ada catatan log)';
        }
      }
    } catch (err) {
      showToast('Gagal memuat diagnostik: ' + String(err), 'error');
    }
  }

  function switchTab(panelId) {
    state.activeTab = panelId;
    var tabPairs = [
      { btn: el.tabBtnPos, panel: el.panelPos, id: 'panel-pos' },
      { btn: el.tabBtnStock, panel: el.panelStock, id: 'panel-stock' },
      { btn: el.tabBtnReport, panel: el.panelReport, id: 'panel-report' },
      { btn: el.tabBtnDiag, panel: el.panelDiag, id: 'panel-diag' },
    ];
    for (var i = 0; i < tabPairs.length; i += 1) {
      var item = tabPairs[i];
      var selected = item.id === panelId;
      if (item.btn) {
        item.btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      }
      if (item.panel) {
        item.panel.hidden = !selected;
        item.panel.classList.toggle('hidden', !selected);
      }
    }

    if (el.btnFooterAltn) {
      el.btnFooterAltn.classList.toggle('hidden', panelId !== 'panel-pos');
    }

    if (panelId === 'panel-pos') {
      focusBarcodeInput();
    } else if (panelId === 'panel-stock') {
      void refreshStockTab();
    } else if (panelId === 'panel-report') {
      void refreshReportTab();
    } else if (panelId === 'panel-diag') {
      void refreshDiagnosticsTab();
    }
  }

  async function refreshOutboxDialog() {
    var invoke = getInvoke();
    if (!invoke) return;

    try {
      var entries = await invoke('outbox_list_sales', {
        scopeKey: state.scopeKey,
        includeSynced: false,
      });
      var summary = await invoke('outbox_summary', { scopeKey: state.scopeKey });
      state.outboxSummary = summary || state.outboxSummary;
      renderHeader();

      var scopeLabel =
        state.paired && state.activeScope
          ? state.activeScope.outlet_name || state.activeScope.outlet_id || 'Terhubung'
          : 'Belum dipasangkan';
      el.syncScopeLabel.textContent =
        scopeLabel +
        (state.authRequired
          ? ' (Sesi kedaluwarsa — login ulang)'
          : state.hasSyncSession
            ? ' (Sesi sinkron aktif)'
            : ' (Belum login)');

      var queuedCnt = Number(state.outboxSummary.queued_count || 0);
      var syncingCnt = Number(state.outboxSummary.syncing_count || 0);
      var conflictCnt = Number(state.outboxSummary.conflict_count || 0);
      var deadCnt = Number(state.outboxSummary.dead_letter_count || 0);
      var pendingCnt = queuedCnt + syncingCnt + conflictCnt + deadCnt;
      if (pendingCnt === 0) {
        el.syncSummaryLabel.textContent = 'Tidak ada antrean';
      } else {
        var summaryParts = [];
        if (queuedCnt + syncingCnt > 0) summaryParts.push(queuedCnt + syncingCnt + ' antre');
        if (conflictCnt > 0) summaryParts.push(conflictCnt + ' konflik');
        if (deadCnt > 0) summaryParts.push(deadCnt + ' gagal');
        el.syncSummaryLabel.textContent = summaryParts.join(' · ');
      }

      var isOfflineBrowser = typeof navigator !== 'undefined' && navigator.onLine === false;
      el.btnSyncNow.disabled =
        state.busySync || !state.paired || !state.hasSyncSession || pendingCnt === 0 || isOfflineBrowser;

      el.syncLoginForm.classList.toggle('hidden', state.hasSyncSession && !state.authRequired);
      el.btnSyncLogout.classList.toggle('hidden', !state.hasSyncSession && !state.paired);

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
        codeEl.textContent = entry.offline_receipt_code + ' [' + entry.status + ']';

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
        itemsSummary.className = 'hint';
        var itemNames =
          entry.receipt_snapshot && Array.isArray(entry.receipt_snapshot.items)
            ? entry.receipt_snapshot.items
                .map(function (it) {
                  return it.name + ' (' + it.qty + 'x)';
                })
                .join(', ')
            : '';
        itemsSummary.textContent = itemNames;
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
        delBtn.addEventListener('click', async function () {
          try {
            await invoke('outbox_delete_sale', { checkoutKey: entry.checkout_key });
            await refreshOutboxDialog();
            showToast('Entri dihapus dari antrean.', 'info');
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

  async function handleOpenShift(event) {
    event.preventDefault();
    var invoke = getInvoke();
    if (!invoke || state.busySync) return;

    var startingCash = Math.max(0, Number(el.shiftStartingCash.value) || 0);
    state.busySync = true;
    el.btnOpenShift.disabled = true;
    try {
      await invoke('offline_open_shift', { startingCash: startingCash });
      el.openShiftForm.classList.add('hidden');
      el.syncStatusMessage.textContent = 'Shift dibuka di server. Menjalankan sinkronisasi...';
      await handleSyncNow();
    } catch (err) {
      el.syncStatusMessage.textContent = String(err);
      showToast('Gagal membuka shift: ' + String(err), 'error');
    } finally {
      state.busySync = false;
      el.btnOpenShift.disabled = false;
    }
  }

  async function handleSyncNow() {
    var invoke = getInvoke();
    if (!invoke || state.busySync) return;

    state.busySync = true;
    el.btnSyncNow.disabled = true;
    el.syncStatusMessage.textContent = 'Menyinkronkan antrean & memperbarui katalog...';
    try {
      var report = await invoke('offline_sync_now', { scopeKey: state.scopeKey });
      el.syncStatusMessage.textContent = (report && report.message) || 'Sinkronisasi selesai.';
      if (report && report.status === 'shift_required') {
        el.openShiftForm.classList.remove('hidden');
        showToast('Buka shift kasir di server terlebih dahulu.', 'warning');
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
    if (pendingAll > 0 && typeof window.confirm === 'function') {
      var confirmed = window.confirm(
        'Masih ada ' +
          pendingAll +
          ' transaksi offline yang belum tersinkron di semua cabang. Logout akan menghapus cache katalog & sesi, namun antrean transaksi tetap disimpan di SQLite. Lanjutkan logout?'
      );
      if (!confirmed) return;
    }
    state.busySync = true;
    try {
      var serverUrl = (state.desktopConfig && state.desktopConfig.server_url) || null;
      var result = await invoke('offline_sync_logout', { serverUrl: serverUrl });
      state.authRequired = false;
      state.cart = [];
      state.selectedCartIds = [];
      state.catalog = [];
      state.discounts = [];
      el.openShiftForm.classList.add('hidden');
      var remaining = result && typeof result.pending_outbox_remaining === 'number'
        ? result.pending_outbox_remaining
        : pendingAll;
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

  function openLoyaltyPanel() {
    if (state.selectedCustomer) return;
    state.loyaltyExpanded = true;
    renderLoyaltyBox();
    if (el.customerSearchInput && typeof el.customerSearchInput.focus === 'function') {
      el.customerSearchInput.focus();
    }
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
    if (state.loyaltyExpanded) {
      state.loyaltyExpanded = false;
      renderLoyaltyBox();
      return;
    }
    if (
      typeof document.querySelector === 'function' &&
      document.querySelector('dialog[open]')
    ) {
      return;
    }
    if (state.cart.length > 0) {
      state.cart = [];
      state.selectedCartIds = [];
      renderCart();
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
    if (el.btnAccountLogin) {
      el.btnAccountLogin.addEventListener('click', function () {
        setAccountMenuOpen(false);
        el.outboxDialog.showModal();
        void refreshOutboxDialog();
      });
    }
    if (el.btnAccountSync) {
      el.btnAccountSync.addEventListener('click', function () {
        setAccountMenuOpen(false);
        el.outboxDialog.showModal();
        void handleSyncNow();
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

    // Cart selection, hold, clear
    if (el.checkboxSelectAllCart) {
      el.checkboxSelectAllCart.addEventListener('change', function () {
        state.selectedCartIds = el.checkboxSelectAllCart.checked
          ? state.cart.map(function (it) {
              return it.id;
            })
          : [];
        renderCart();
      });
    }
    if (el.btnBulkRemoveCart) {
      el.btnBulkRemoveCart.addEventListener('click', function () {
        if (state.selectedCartIds.length === 0) return;
        state.cart = state.cart.filter(function (it) {
          return state.selectedCartIds.indexOf(it.id) < 0;
        });
        state.selectedCartIds = [];
        renderCart();
      });
    }
    if (el.btnHoldCart) {
      el.btnHoldCart.addEventListener('click', handleHoldCurrentCart);
    }

    el.btnClearCart.addEventListener('click', function () {
      state.cart = [];
      state.selectedCartIds = [];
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

    // Loyalty disclosure & search
    if (el.loyaltyDisclosureBtn) {
      el.loyaltyDisclosureBtn.addEventListener('click', openLoyaltyPanel);
    }
    if (el.btnCloseLoyalty) {
      el.btnCloseLoyalty.addEventListener('click', function () {
        state.loyaltyExpanded = false;
        renderLoyaltyBox();
      });
    }
    if (el.btnSearchCustomer) {
      el.btnSearchCustomer.addEventListener('click', function () {
        void handleSearchCustomers();
      });
    }
    if (el.customerSearchInput) {
      el.customerSearchInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          void handleSearchCustomers();
        }
      });
    }
    if (el.btnClearCustomer) {
      el.btnClearCustomer.addEventListener('click', function () {
        state.selectedCustomer = null;
        renderLoyaltyBox();
      });
    }

    // Tabs
    var tabBtns = [
      { btn: el.tabBtnPos, id: 'panel-pos' },
      { btn: el.tabBtnStock, id: 'panel-stock' },
      { btn: el.tabBtnReport, id: 'panel-report' },
      { btn: el.tabBtnDiag, id: 'panel-diag' },
    ];
    tabBtns.forEach(function (entry, idx) {
      if (!entry.btn) return;
      entry.btn.addEventListener('click', function () {
        switchTab(entry.id);
      });
      entry.btn.addEventListener('keydown', function (e) {
        var nextIdx = -1;
        if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabBtns.length;
        else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabBtns.length) % tabBtns.length;
        if (nextIdx >= 0 && tabBtns[nextIdx].btn) {
          e.preventDefault();
          tabBtns[nextIdx].btn.focus();
          switchTab(tabBtns[nextIdx].id);
        }
      });
    });

    if (el.btnRefreshStock) {
      el.btnRefreshStock.addEventListener('click', function () {
        void refreshStockTab();
      });
    }
    if (el.stockSearchInput) {
      el.stockSearchInput.addEventListener('input', function () {
        if (stockSearchTimer) clearTimeout(stockSearchTimer);
        stockSearchTimer = setTimeout(function () {
          void refreshStockTab();
        }, SEARCH_DEBOUNCE_MS);
      });
    }
    if (el.btnRefreshReport) {
      el.btnRefreshReport.addEventListener('click', function () {
        void refreshReportTab();
      });
    }
    if (el.btnDiagRefresh) {
      el.btnDiagRefresh.addEventListener('click', function () {
        void refreshDiagnosticsTab();
      });
    }
    if (el.btnDiagToggleDisplay) {
      el.btnDiagToggleDisplay.addEventListener('click', async function () {
        var invoke = getInvoke();
        if (!invoke) return;
        try {
          var opened = await invoke('toggle_secondary_display', {
            open: !state.secondaryDisplayOpen,
          });
          state.secondaryDisplayOpen = Boolean(opened);
          showToast(
            state.secondaryDisplayOpen
              ? 'Layar pelanggan kedua dibuka.'
              : 'Layar pelanggan kedua ditutup.',
            'info'
          );
        } catch (err) {
          showToast('Gagal mengatur layar pelanggan: ' + String(err), 'error');
        }
      });
    }
    if (el.btnDiagTareScale) {
      el.btnDiagTareScale.addEventListener('click', async function () {
        var invoke = getInvoke();
        if (!invoke) return;
        try {
          await invoke('tare_scale', { overrideConfig: null });
          showToast('Perintah Tare dikirim ke timbangan.', 'success');
        } catch (err) {
          showToast('Gagal tare timbangan: ' + String(err), 'error');
        }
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
    });

    el.btnCancelManual.addEventListener('click', function () {
      el.manualDialog.close();
    });

    el.manualForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = el.manualName.value.trim();
      var qty = Math.max(1, Math.floor(Number(el.manualQty.value) || 1));
      var unitPrice = Math.max(0, Math.round(Number(el.manualPrice.value) || 0));
      if (!name || unitPrice <= 0) {
        showToast('Nama dan harga item manual wajib valid.', 'error');
        return;
      }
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
    });

    el.btnOpenOutbox.addEventListener('click', function () {
      el.outboxDialog.showModal();
      void refreshOutboxDialog();
    });

    el.btnCloseOutbox.addEventListener('click', function () {
      el.outboxDialog.close();
    });

    el.syncLoginForm.addEventListener('submit', handleSyncLogin);
    el.openShiftForm.addEventListener('submit', handleOpenShift);
    el.btnSyncNow.addEventListener('click', function () {
      void handleSyncNow();
    });
    el.btnSyncLogout.addEventListener('click', function () {
      void handleSyncLogout();
    });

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
        switchTab('panel-pos');
        el.searchInput.focus();
        el.searchInput.select();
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

      if (e.key === 'F1') {
        e.preventDefault();
        switchTab('panel-pos');
      } else if (e.key === 'F2') {
        e.preventDefault();
        switchTab('panel-stock');
      } else if (e.key === 'F3') {
        e.preventDefault();
        switchTab('panel-report');
      } else if (e.key === 'F4') {
        e.preventDefault();
        switchTab('panel-diag');
      } else if (e.key === 'F7') {
        e.preventDefault();
        switchTab('panel-pos');
        el.searchInput.focus();
        el.searchInput.select();
      } else if (e.key === 'F9') {
        e.preventDefault();
        switchTab('panel-pos');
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
      } else if (e.altKey && (e.key === 'm' || e.key === 'M')) {
        e.preventDefault();
        openLoyaltyPanel();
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
  void loadBootstrap(null).then(function () {
    focusBarcodeInput();
  });
})();
