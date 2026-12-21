(function () {
  'use strict';

  var MAX_OFFLINE_MANUAL_DISCOUNT_PCT = 25;
  var PERCENT_DIVISOR = 100;
  var SEARCH_DEBOUNCE_MS = 180;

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
    catalog: [],
    discounts: [],
    cart: [],
    discount: 0,
    lastReceipt: null,
    kioskState: null,
    desktopConfig: null,
    loyaltyProgram: null,
    selectedCustomer: null,
    customerResults: [],
    stockItems: [],
    localReport: null,
    activeTab: 'panel-pos',
    secondaryDisplayOpen: false,
    lastBarcodeScan: { code: '', at: 0 },
    busyCheckout: false,
    busySync: false,
  };

  var LOW_STOCK_THRESHOLD = 5;
  var BARCODE_DEDUP_MS = 400;

  var searchTimer = null;
  var toastTimer = null;

  var el = {
    storeTitle: document.getElementById('store-title'),
    scopeSubtitle: document.getElementById('scope-subtitle'),
    offlineModeBadge: document.getElementById('offline-mode-badge'),
    outboxCount: document.getElementById('outbox-count'),
    btnOpenOutbox: document.getElementById('btn-open-outbox'),
    btnReprintLast: document.getElementById('btn-reprint-last'),
    btnKickDrawer: document.getElementById('btn-kick-drawer'),
    btnKioskToggle: document.getElementById('btn-kiosk-toggle'),
    btnCheckOnline: document.getElementById('btn-check-online'),
    btnOpenLauncher: document.getElementById('btn-open-launcher'),
    tabBtnPos: document.getElementById('tab-btn-pos'),
    tabBtnStock: document.getElementById('tab-btn-stock'),
    tabBtnReport: document.getElementById('tab-btn-report'),
    tabBtnDiag: document.getElementById('tab-btn-diag'),
    panelPos: document.getElementById('panel-pos'),
    panelStock: document.getElementById('panel-stock'),
    panelReport: document.getElementById('panel-report'),
    panelDiag: document.getElementById('panel-diag'),
    searchInput: document.getElementById('barcode-search-input'),
    btnSearchSubmit: document.getElementById('btn-search-submit'),
    btnReadScale: document.getElementById('btn-read-scale'),
    scaleWeightBadge: document.getElementById('scale-weight-badge'),
    btnOpenManual: document.getElementById('btn-open-manual'),
    catalogMeta: document.getElementById('catalog-meta'),
    catalogList: document.getElementById('catalog-list'),
    cartList: document.getElementById('cart-list'),
    btnClearCart: document.getElementById('btn-clear-cart'),
    customerSearchInput: document.getElementById('customer-search-input'),
    btnSearchCustomer: document.getElementById('btn-search-customer'),
    customerResultsList: document.getElementById('customer-results-list'),
    selectedCustomerBox: document.getElementById('selected-customer-box'),
    selectedCustomerName: document.getElementById('selected-customer-name'),
    selectedCustomerStamps: document.getElementById('selected-customer-stamps'),
    btnClearCustomer: document.getElementById('btn-clear-customer'),
    loyaltyEarnPreview: document.getElementById('loyalty-earn-preview'),
    summarySubtotal: document.getElementById('summary-subtotal'),
    inputDiscount: document.getElementById('input-discount'),
    summaryTotal: document.getElementById('summary-total'),
    inputCashReceived: document.getElementById('input-cash-received'),
    btnExactCash: document.getElementById('btn-exact-cash'),
    summaryChange: document.getElementById('summary-change'),
    btnPayCash: document.getElementById('btn-pay-cash'),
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
    btnDoneOutbox: document.getElementById('btn-done-outbox'),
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
    return typeof invoke === 'function' ? invoke : null;
  }

  function formatRp(amount) {
    return 'Rp ' + Math.round(Number(amount) || 0).toLocaleString('id-ID');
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
      'Fahinex POS Offline';
    el.storeTitle.textContent = storeName;

    if (state.paired && state.activeScope) {
      var outletLabel = state.activeScope.outlet_name || state.activeScope.outlet_id;
      var userLabel = state.activeScope.full_name || state.activeScope.username || 'Kasir';
      el.scopeSubtitle.textContent =
        outletLabel + ' · ' + userLabel + ' (' + state.scopeKey + ')';
      el.offlineModeBadge.textContent = 'Mode Offline · Katalog Lokal';
    } else {
      el.scopeSubtitle.textContent =
        'Belum dipasangkan (scope: default) — item manual tersedia';
      el.offlineModeBadge.textContent = 'Offline Cold-Start · Tunai';
    }

    var pendingTotal =
      Number(state.outboxSummary.queued_count || 0) +
      Number(state.outboxSummary.syncing_count || 0) +
      Number(state.outboxSummary.conflict_count || 0) +
      Number(state.outboxSummary.dead_letter_count || 0);
    el.outboxCount.textContent = String(pendingTotal);

    if (state.kioskState) {
      el.btnKioskToggle.textContent = state.kioskState.kiosk_mode
        ? 'Keluar Kiosk'
        : 'Mode Kiosk';
    }
  }

  function renderCatalog() {
    if (!state.paired) {
      var info = document.createElement('div');
      info.className = 'empty-state';
      info.textContent =
        'Perangkat belum dipasangkan ke server. Anda tetap dapat mencatat transaksi Tunai menggunakan tombol "+ Item Manual (Alt+N)" atau login di menu Antrean & Sinkron.';
      el.catalogList.replaceChildren(info);
      el.catalogMeta.textContent = 'Unpaired (default)';
      return;
    }

    el.catalogMeta.textContent = state.catalog.length + ' produk';
    if (state.catalog.length === 0) {
      var empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'Tidak ada produk yang cocok di katalog lokal.';
      el.catalogList.replaceChildren(empty);
      return;
    }

    var nodes = state.catalog.map(function (prod) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'product-tile';
      var stock = Math.max(0, Math.floor(Number(prod.effective_stock || 0)));
      if (stock <= 0) {
        btn.disabled = true;
      }

      var title = document.createElement('span');
      title.className = 'product-tile-name';
      title.textContent = prod.name;

      var foot = document.createElement('span');
      foot.className = 'product-tile-foot';

      var priceSpan = document.createElement('span');
      priceSpan.className = 'product-tile-price mono';
      var preview = computeUnitPrice(
        1,
        Number(prod.sell_price),
        prod.pricing_tiers,
        prod.active_discount
      );
      priceSpan.textContent = formatRp(preview.unitPrice);

      var stockSpan = document.createElement('span');
      stockSpan.className = 'product-tile-stock mono';
      stockSpan.textContent = 'Stok: ' + stock;

      foot.appendChild(priceSpan);
      foot.appendChild(stockSpan);
      btn.appendChild(title);
      btn.appendChild(foot);

      btn.addEventListener('click', function () {
        addCatalogProductToCart(prod);
      });
      return btn;
    });

    el.catalogList.replaceChildren.apply(el.catalogList, nodes);
  }

  function syncCustomerDisplay(payload) {
    var invoke = getInvoke();
    var mode = state.desktopConfig && state.desktopConfig.customer_display_mode;
    if (!invoke || !mode || mode === 'off') return;
    void invoke('update_customer_display', { payload: payload }).catch(function () {});
  }

  function renderLoyaltyBox() {
    if (!el.selectedCustomerBox || !el.loyaltyEarnPreview) return;
    if (state.selectedCustomer) {
      el.selectedCustomerBox.classList.remove('hidden');
      if (el.selectedCustomerName) {
        el.selectedCustomerName.textContent =
          state.selectedCustomer.name +
          (state.selectedCustomer.phone ? ' (' + state.selectedCustomer.phone + ')' : '');
      }
      if (el.selectedCustomerStamps) {
        var target =
          (state.loyaltyProgram && Number(state.loyaltyProgram.stamps_target)) || 10;
        el.selectedCustomerStamps.textContent =
          String(state.selectedCustomer.stamp_balance || 0) +
          '/' +
          String(target) +
          ' stempel';
      }
    } else {
      el.selectedCustomerBox.classList.add('hidden');
    }

    var subtotal = getCartSubtotal();
    var finalTotal = Math.max(0, Math.round((subtotal - state.discount) * 100) / 100);
    if (state.loyaltyProgram && state.loyaltyProgram.enabled) {
      var minSpend = Number(state.loyaltyProgram.min_spend_per_stamp || 10000);
      var estStamps = minSpend > 0 ? Math.floor(finalTotal / minSpend) : 0;
      el.loyaltyEarnPreview.textContent = state.selectedCustomer
        ? 'Estimasi +' +
          estStamps +
          ' stempel saat sinkron (penukaran hadiah hanya online).'
        : state.loyaltyProgram.program_name +
          ' aktif · Min ' +
          formatRp(minSpend) +
          '/stempel (penukaran hadiah hanya online).';
    } else {
      el.loyaltyEarnPreview.textContent =
        'Kaitkan member untuk catat stempel saat sinkron (penukaran hadiah hanya online).';
    }
  }

  function renderSummary() {
    var subtotal = getCartSubtotal();
    var maxAllowed = computeMaxAllowedDiscount(subtotal);
    var requestedDiscount = Math.max(0, Number(el.inputDiscount.value) || 0);
    if (requestedDiscount > maxAllowed) {
      state.discount = maxAllowed;
      el.inputDiscount.value = String(maxAllowed);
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
    var received = Math.max(0, Number(el.inputCashReceived.value) || 0);
    var change = Math.max(0, Math.round((received - finalTotal) * 100) / 100);

    el.summarySubtotal.textContent = formatRp(subtotal);
    el.summaryTotal.textContent = formatRp(finalTotal);
    el.summaryChange.textContent = formatRp(change);
    el.btnPayCash.disabled =
      state.busyCheckout || state.cart.length === 0 || received < finalTotal;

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

  function renderCart() {
    if (state.cart.length === 0) {
      state.discount = 0;
      el.inputDiscount.value = '0';
      var empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'Keranjang kosong. Scan barcode, pilih produk, atau tambah item manual.';
      el.cartList.replaceChildren(empty);
      renderSummary();
      return;
    }

    var cards = state.cart.map(function (item, index) {
      var card = document.createElement('div');
      card.className = 'cart-item';

      var top = document.createElement('div');
      top.className = 'cart-item-top';

      var titleWrap = document.createElement('div');
      var nameEl = document.createElement('div');
      nameEl.className = 'cart-item-name';
      nameEl.textContent = item.name;
      titleWrap.appendChild(nameEl);

      if (item.appliedTierName || item.activeDiscount || item.is_manual) {
        var metaEl = document.createElement('div');
        metaEl.className = 'cart-item-meta';
        var tags = [];
        if (item.is_manual) tags.push('Manual');
        if (item.appliedTierName) tags.push('Grosir: ' + item.appliedTierName);
        if (item.activeDiscount) tags.push('Promo: ' + item.activeDiscount.name);
        metaEl.textContent = tags.join(' · ');
        titleWrap.appendChild(metaEl);
      }

      var removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'qty-btn';
      removeBtn.textContent = '×';
      removeBtn.setAttribute('aria-label', 'Hapus ' + item.name);
      removeBtn.addEventListener('click', function () {
        state.cart.splice(index, 1);
        renderCart();
      });

      top.appendChild(titleWrap);
      top.appendChild(removeBtn);

      var bottom = document.createElement('div');
      bottom.className = 'cart-item-bottom';

      var qtyCtrl = document.createElement('div');
      qtyCtrl.className = 'qty-controls';

      var decBtn = document.createElement('button');
      decBtn.type = 'button';
      decBtn.className = 'qty-btn';
      decBtn.textContent = '−';
      decBtn.setAttribute('aria-label', 'Kurangi jumlah ' + item.name);
      decBtn.addEventListener('click', function () {
        updateCartItemQty(index, item.qty - 1);
      });

      var qtyVal = document.createElement('span');
      qtyVal.className = 'qty-val mono';
      qtyVal.textContent = String(item.qty);

      var incBtn = document.createElement('button');
      incBtn.type = 'button';
      incBtn.className = 'qty-btn';
      incBtn.textContent = '+';
      incBtn.setAttribute('aria-label', 'Tambah jumlah ' + item.name);
      incBtn.addEventListener('click', function () {
        updateCartItemQty(index, item.qty + 1);
      });

      qtyCtrl.appendChild(decBtn);
      qtyCtrl.appendChild(qtyVal);
      qtyCtrl.appendChild(incBtn);

      var priceWrap = document.createElement('div');
      priceWrap.className = 'mono';
      priceWrap.style.textAlign = 'right';
      priceWrap.textContent = formatRp(item.price) + ' = ' + formatRp(item.subtotal);

      bottom.appendChild(qtyCtrl);
      bottom.appendChild(priceWrap);

      card.appendChild(top);
      card.appendChild(bottom);
      return card;
    });

    el.cartList.replaceChildren.apply(el.cartList, cards);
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
        limit: 40,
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
      showToast('Runtime Tauri tidak tersedia.', 'error');
      return;
    }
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
      state.scopeKey =
        (state.activeScope && state.activeScope.scope_key) ||
        (state.outboxSummary && state.outboxSummary.scope_key) ||
        'default';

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
    var received = Math.max(0, Number(el.inputCashReceived.value) || 0);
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
      state.discount = 0;
      state.selectedCustomer = null;
      state.customerResults = [];
      if (el.customerResultsList) {
        el.customerResultsList.classList.add('hidden');
        el.customerResultsList.replaceChildren();
      }
      if (el.customerSearchInput) el.customerSearchInput.value = '';
      el.inputDiscount.value = '0';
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
        await refreshCatalog('');
        return;
      }
      await refreshCatalog(raw);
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
      cell.textContent = 'Perangkat belum dipasangkan. Login lewat menu Antrean & Sinkron.';
      row.appendChild(cell);
      el.stockTableBody.replaceChildren(row);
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
        el.reportPendingSync.textContent =
          String(report.queued_count || 0) +
          ' antre · ' +
          String(report.synced_count || 0) +
          ' synced';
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

    if (panelId === 'panel-stock') {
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

      el.syncScopeLabel.textContent =
        state.scopeKey +
        (state.authRequired
          ? ' (Sesi kedaluwarsa — login ulang)'
          : state.hasSyncSession
            ? ' (Sesi sinkron aktif)'
            : ' (Belum login)');
      el.syncSummaryLabel.textContent =
        String(state.outboxSummary.queued_count || 0) +
        ' antre · ' +
        String(state.outboxSummary.conflict_count || 0) +
        ' konflik · ' +
        String(state.outboxSummary.dead_letter_count || 0) +
        ' gagal';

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
        delBtn.className = 'danger';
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
    state.busySync = true;
    try {
      await invoke('offline_sync_logout');
      state.authRequired = false;
      state.cart = [];
      state.catalog = [];
      state.discounts = [];
      el.openShiftForm.classList.add('hidden');
      el.syncStatusMessage.textContent =
        'Sesi sinkron & katalog dihapus. Antrean transaksi tetap aman di SQLite.';
      await loadBootstrap('default');
      await refreshOutboxDialog();
      showToast('Logout berhasil. Katalog lokal dibersihkan, antrean tetap terjaga.', 'info');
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

  function wireEvents() {
    el.searchInput.addEventListener('input', function () {
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(function () {
        void refreshCatalog(el.searchInput.value);
      }, SEARCH_DEBOUNCE_MS);
    });

    el.searchInput.addEventListener('keydown', function (e) {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        void handleBarcodeOrSearchSubmit();
      }
    });

    el.btnSearchSubmit.addEventListener('click', function () {
      void handleBarcodeOrSearchSubmit();
    });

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
        if (searchTimer) clearTimeout(searchTimer);
        searchTimer = setTimeout(function () {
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
    }

    el.inputDiscount.addEventListener('input', renderSummary);
    el.inputCashReceived.addEventListener('input', renderSummary);

    el.btnExactCash.addEventListener('click', function () {
      var subtotal = getCartSubtotal();
      var total = Math.max(0, Math.round((subtotal - state.discount) * 100) / 100);
      el.inputCashReceived.value = String(total);
      renderSummary();
    });

    var presets = document.querySelectorAll('.btn-cash-preset');
    for (var i = 0; i < presets.length; i += 1) {
      presets[i].addEventListener('click', function (ev) {
        var amount = Number(ev.currentTarget.getAttribute('data-amount') || 0);
        el.inputCashReceived.value = String(amount);
        renderSummary();
      });
    }

    el.btnPayCash.addEventListener('click', function () {
      void handleCheckoutCash();
    });

    el.btnOpenManual.addEventListener('click', function () {
      el.manualForm.reset();
      el.manualQty.value = '1';
      el.manualDialog.showModal();
      el.manualName.focus();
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

    el.btnDoneOutbox.addEventListener('click', function () {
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
      if (!state.lastReceipt) {
        showToast('Belum ada struk transaksi offline di sesi ini.', 'info');
        return;
      }
      void printReceiptNative(state.lastReceipt, false);
    });

    el.btnKickDrawer.addEventListener('click', async function () {
      var invoke = getInvoke();
      if (!invoke) return;
      try {
        await invoke('open_cash_drawer', { overrideConfig: null });
        showToast('Perintah buka laci kasir terkirim.', 'success');
      } catch (err) {
        showToast('Gagal membuka laci: ' + String(err), 'error');
      }
    });

    el.btnKioskToggle.addEventListener('click', function () {
      void handleToggleKiosk();
    });

    el.btnCheckOnline.addEventListener('click', function () {
      void handleCheckServerOnline();
    });

    el.btnOpenLauncher.addEventListener('click', async function () {
      var invoke = getInvoke();
      if (!invoke) return;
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

    document.addEventListener('fahinex-kiosk-state-changed', function (e) {
      var nextState = e && e.detail;
      if (nextState && typeof nextState === 'object') {
        state.kioskState = nextState;
        renderHeader();
      }
    });

    document.addEventListener('keydown', function (e) {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'F7') {
        e.preventDefault();
        el.searchInput.focus();
        el.searchInput.select();
      } else if (e.key === 'F9') {
        e.preventDefault();
        el.inputCashReceived.focus();
        el.inputCashReceived.select();
      } else if (e.altKey && (e.key === 'a' || e.key === 'A')) {
        e.preventDefault();
        el.btnExactCash.click();
      } else if (e.altKey && (e.key === 'n' || e.key === 'N')) {
        e.preventDefault();
        el.btnOpenManual.click();
      } else if (e.altKey && (e.key === 'p' || e.key === 'P')) {
        e.preventDefault();
        void handleCheckoutCash();
      }
    });
  }

  wireEvents();
  void loadBootstrap(null);
})();
