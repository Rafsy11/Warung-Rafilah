(function () {
  'use strict';

  var params = new URLSearchParams(window.location.search);
  var isSetupMode = params.get('setup') === '1';

  var el = {
    version: document.getElementById('app-version'),
    statusBar: document.getElementById('status-bar'),
    statusText: document.getElementById('status-text'),
    statusCode: document.getElementById('status-code'),
    noIpcBanner: document.getElementById('no-ipc-banner'),
    summaryPrinterMeta: document.getElementById('summary-printer-meta'),
    hwOs: document.getElementById('hw-os'),
    hwRam: document.getElementById('hw-ram'),
    hwCpu: document.getElementById('hw-cpu'),
    hwMode: document.getElementById('hw-mode'),
    form: document.getElementById('launcher-form'),
    serverUrl: document.getElementById('server-url'),
    printerTransport: document.getElementById('printer-transport'),
    spoolerFields: document.getElementById('spooler-fields'),
    tcpFields: document.getElementById('tcp-fields'),
    serialFields: document.getElementById('serial-fields'),
    printerName: document.getElementById('printer-name'),
    printerTcpHost: document.getElementById('printer-tcp-host'),
    printerTcpPort: document.getElementById('printer-tcp-port'),
    printerSerialPort: document.getElementById('printer-serial-port'),
    printerBaudRate: document.getElementById('printer-baud-rate'),
    kioskMode: document.getElementById('kiosk-mode'),
    kioskAlwaysOnTop: document.getElementById('kiosk-always-on-top'),
    kioskHideDecorations: document.getElementById('kiosk-hide-decorations'),
    kioskShortcutGuard: document.getElementById('kiosk-shortcut-guard'),
    kioskPinStatus: document.getElementById('kiosk-pin-status'),
    kioskCurrentPin: document.getElementById('kiosk-current-pin'),
    kioskNewPin: document.getElementById('kiosk-new-pin'),
    btnSetKioskPin: document.getElementById('btn-set-kiosk-pin'),
    btnClearKioskPin: document.getElementById('btn-clear-kiosk-pin'),
    autostartEnabled: document.getElementById('autostart-enabled'),
    scaleEnabled: document.getElementById('scale-enabled'),
    scalePort: document.getElementById('scale-port'),
    scaleBaudRate: document.getElementById('scale-baud-rate'),
    scaleProtocol: document.getElementById('scale-protocol'),
    btnTestScale: document.getElementById('btn-test-scale'),
    btnTareScale: document.getElementById('btn-tare-scale'),
    scaleTestResult: document.getElementById('scale-test-result'),
    customerDisplayMode: document.getElementById('customer-display-mode'),
    customerDisplayPort: document.getElementById('customer-display-port'),
    customerDisplayBaudRate: document.getElementById('customer-display-baud-rate'),
    btnToggleSecondaryDisplay: document.getElementById('btn-toggle-secondary-display'),
    btnTestCustomerDisplay: document.getElementById('btn-test-customer-display'),
    barcodeHidMode: document.getElementById('barcode-hid-mode'),
    barcodeSerialPort: document.getElementById('barcode-serial-port'),
    barcodeBaudRate: document.getElementById('barcode-baud-rate'),
    barcodeHidVidPid: document.getElementById('barcode-hid-vid-pid'),
    barcodeDeviceSelect: document.getElementById('barcode-device-select'),
    btnRefreshBarcodeDevices: document.getElementById('btn-refresh-barcode-devices'),
    btnRefreshLogs: document.getElementById('btn-refresh-logs'),
    logDiagMeta: document.getElementById('log-diag-meta'),
    logDiagLines: document.getElementById('log-diag-lines'),
    autoUpdateEnabled: document.getElementById('auto-update-enabled'),
    btnTestConnection: document.getElementById('btn-test-connection'),
    btnToggleTheme: document.getElementById('btn-toggle-theme'),
    themeIconSun: document.getElementById('theme-icon-sun'),
    themeIconMoon: document.getElementById('theme-icon-moon'),
    saveActionBar: document.getElementById('save-action-bar'),
    dirtyNotice: document.getElementById('dirty-notice'),
    updateStatus: document.getElementById('update-status'),
    btnOpenOfflinePos: document.getElementById('btn-open-offline-pos'),
    btnRefresh: document.getElementById('btn-refresh-printers'),
    btnTestPrint: document.getElementById('btn-test-print'),
    btnTestDrawer: document.getElementById('btn-test-drawer'),
    btnToggleKiosk: document.getElementById('btn-toggle-kiosk'),
    btnCheckUpdate: document.getElementById('btn-check-update'),
    btnInstallUpdate: document.getElementById('btn-install-update'),
    btnSave: document.getElementById('btn-save'),
    btnRetry: document.getElementById('btn-retry'),
    setupHint: document.getElementById('setup-hint'),
  };

  var loadedConfig = {};
  var secondaryDisplayOpen = false;
  var kioskPinConfigured = false;
  var THEME_STORAGE_KEY = 'theme';
  var isDirty = false;

  function showToast(message, tone) {
    if (window.FahinexToast && typeof window.FahinexToast.show === 'function') {
      window.FahinexToast.show(message, tone || 'info');
    }
  }

  function applyTheme(pref, persist) {
    var normalized = pref === 'light' || pref === 'system' ? pref : 'dark';
    var sysDark =
      typeof window.matchMedia === 'function' &&
      Boolean(window.matchMedia('(prefers-color-scheme: dark)').matches);
    var resolved = normalized === 'system' ? (sysDark ? 'dark' : 'light') : normalized;
    if (persist) {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, normalized);
      } catch (e) {}
    }
    if (document.documentElement && document.documentElement.classList) {
      document.documentElement.classList.toggle('dark', resolved === 'dark');
    }
    var meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute('content', resolved);
    if (el.themeIconSun) el.themeIconSun.classList.toggle('hidden', resolved !== 'dark');
    if (el.themeIconMoon) el.themeIconMoon.classList.toggle('hidden', resolved === 'dark');
  }

  function setDirty(dirty) {
    isDirty = Boolean(dirty);
    if (el.saveActionBar) el.saveActionBar.classList.toggle('is-dirty', isDirty);
    if (el.dirtyNotice) el.dirtyNotice.classList.toggle('hidden', !isDirty);
  }

  function syncSwitchAria() {
    var switches = el.form ? el.form.querySelectorAll('input[role="switch"]') : [];
    for (var i = 0; i < switches.length; i += 1) {
      switches[i].setAttribute('aria-checked', switches[i].checked ? 'true' : 'false');
    }
  }

  function getInvoke() {
    var tauri = window.__TAURI__;
    var invoke = tauri && tauri.core && tauri.core.invoke;
    if (typeof invoke === 'function') return invoke;
    var internals = window.__TAURI_INTERNALS__;
    if (internals && typeof internals.invoke === 'function') return internals.invoke;
    return null;
  }

  function setStatus(message, tone, codeText) {
    el.statusBar.dataset.tone = tone || 'info';
    el.statusText.textContent = message;
    el.statusCode.textContent = codeText || '';
  }

  function setNoIpcState(missing) {
    if (el.noIpcBanner) {
      el.noIpcBanner.classList.toggle('hidden', !missing);
    }
    if (!missing) return;
    var controls = document.querySelectorAll('#launcher-form button, #launcher-form input, #launcher-form select, #launcher-form textarea');
    for (var i = 0; i < controls.length; i += 1) {
      controls[i].disabled = true;
    }
  }

  function setBusy(busy) {
    var ids = [
      el.btnSave,
      el.btnRetry,
      el.btnTestConnection,
      el.btnRefresh,
      el.btnTestPrint,
      el.btnTestDrawer,
      el.btnToggleKiosk,
      el.btnSetKioskPin,
      el.btnClearKioskPin,
      el.btnTestScale,
      el.btnTareScale,
      el.btnToggleSecondaryDisplay,
      el.btnTestCustomerDisplay,
      el.btnRefreshBarcodeDevices,
      el.btnRefreshLogs,
      el.btnCheckUpdate,
      el.btnInstallUpdate,
      el.btnOpenOfflinePos,
    ];
    for (var i = 0; i < ids.length; i += 1) {
      if (ids[i]) ids[i].disabled = busy;
    }
  }

  function updateTransportFields() {
    var transport = el.printerTransport.value;
    el.spoolerFields.classList.toggle('hidden', transport !== 'spooler');
    el.tcpFields.classList.toggle('hidden', transport !== 'tcp');
    el.serialFields.classList.toggle('hidden', transport !== 'serial');
    if (el.summaryPrinterMeta) {
      var labelMap = { spooler: 'OS Spooler', tcp: 'LAN TCP/IP', serial: 'Serial / COM' };
      var metaLabel = labelMap[transport] || 'Spooler / LAN / Serial';
      el.summaryPrinterMeta.textContent = metaLabel;
      el.summaryPrinterMeta.setAttribute('title', metaLabel);
    }
  }

  function readConfigFromForm() {
    var modeInput = el.form.querySelector('input[name="low_spec_mode"]:checked');
    var tcpPort = Number.parseInt(el.printerTcpPort.value, 10);
    var baudRate = Number.parseInt(el.printerBaudRate.value, 10);
    var scaleBaud = Number.parseInt(el.scaleBaudRate.value, 10);
    var cdBaud = Number.parseInt(el.customerDisplayBaudRate.value, 10);
    var bcBaud = Number.parseInt(el.barcodeBaudRate.value, 10);

    return Object.assign({}, loadedConfig, {
      server_url: el.serverUrl.value.trim(),
      low_spec_mode: modeInput ? modeInput.value : 'auto',
      autostart_enabled: Boolean(el.autostartEnabled && el.autostartEnabled.checked),
      printer_transport: el.printerTransport.value,
      printer_name: el.printerName.value,
      printer_tcp_host: el.printerTcpHost.value.trim(),
      printer_tcp_port: Number.isFinite(tcpPort) && tcpPort > 0 ? tcpPort : 9100,
      printer_serial_port: el.printerSerialPort.value,
      printer_baud_rate: Number.isFinite(baudRate) && baudRate > 0 ? baudRate : 9600,
      kiosk_mode: Boolean(el.kioskMode.checked),
      kiosk_always_on_top: Boolean(el.kioskAlwaysOnTop.checked),
      kiosk_hide_decorations: Boolean(el.kioskHideDecorations.checked),
      kiosk_shortcut_guard: Boolean(el.kioskShortcutGuard.checked),
      auto_update_enabled: Boolean(el.autoUpdateEnabled.checked),
      updater_endpoints: [],
      updater_pubkey: '',
      scale_enabled: Boolean(el.scaleEnabled && el.scaleEnabled.checked),
      scale_port: el.scalePort ? el.scalePort.value : '',
      scale_baud_rate: Number.isFinite(scaleBaud) && scaleBaud > 0 ? scaleBaud : 9600,
      scale_protocol: el.scaleProtocol ? el.scaleProtocol.value : 'auto',
      customer_display_mode: el.customerDisplayMode ? el.customerDisplayMode.value : 'off',
      customer_display_port: el.customerDisplayPort ? el.customerDisplayPort.value : '',
      customer_display_baud_rate: Number.isFinite(cdBaud) && cdBaud > 0 ? cdBaud : 9600,
      barcode_hid_mode: el.barcodeHidMode ? el.barcodeHidMode.value : 'wedge',
      barcode_serial_port: el.barcodeSerialPort ? el.barcodeSerialPort.value : '',
      barcode_baud_rate: Number.isFinite(bcBaud) && bcBaud > 0 ? bcBaud : 9600,
      barcode_hid_vid_pid: el.barcodeHidVidPid ? el.barcodeHidVidPid.value.trim() : '',
    });
  }

  function readPrinterOverride() {
    var cfg = readConfigFromForm();
    return {
      printer_transport: cfg.printer_transport,
      printer_name: cfg.printer_name,
      printer_tcp_host: cfg.printer_tcp_host,
      printer_tcp_port: cfg.printer_tcp_port,
      printer_serial_port: cfg.printer_serial_port,
      printer_baud_rate: cfg.printer_baud_rate,
    };
  }

  function applyConfigToForm(cfg) {
    loadedConfig = Object.assign({}, cfg || {});
    el.serverUrl.value = cfg.server_url || 'http://localhost:3000';
    var mode = cfg.low_spec_mode || 'auto';
    var radio = el.form.querySelector('input[name="low_spec_mode"][value="' + mode + '"]');
    if (radio) radio.checked = true;

    el.printerTransport.value = cfg.printer_transport || 'spooler';
    el.printerTcpHost.value = cfg.printer_tcp_host || '';
    el.printerTcpPort.value = String(cfg.printer_tcp_port || 9100);
    el.printerBaudRate.value = String(cfg.printer_baud_rate || 9600);

    el.kioskMode.checked = Boolean(cfg.kiosk_mode);
    el.kioskAlwaysOnTop.checked = Boolean(cfg.kiosk_always_on_top);
    el.kioskHideDecorations.checked = Boolean(cfg.kiosk_hide_decorations);
    el.kioskShortcutGuard.checked = cfg.kiosk_shortcut_guard !== false;

    if (el.autostartEnabled) el.autostartEnabled.checked = Boolean(cfg.autostart_enabled);
    if (el.scaleEnabled) el.scaleEnabled.checked = Boolean(cfg.scale_enabled);
    if (el.scaleBaudRate) el.scaleBaudRate.value = String(cfg.scale_baud_rate || 9600);
    if (el.scaleProtocol) el.scaleProtocol.value = cfg.scale_protocol || 'auto';
    if (el.customerDisplayMode) el.customerDisplayMode.value = cfg.customer_display_mode || 'off';
    if (el.customerDisplayBaudRate) el.customerDisplayBaudRate.value = String(cfg.customer_display_baud_rate || 9600);
    if (el.barcodeHidMode) el.barcodeHidMode.value = cfg.barcode_hid_mode || 'wedge';
    if (el.barcodeBaudRate) el.barcodeBaudRate.value = String(cfg.barcode_baud_rate || 9600);
    if (el.barcodeHidVidPid) el.barcodeHidVidPid.value = cfg.barcode_hid_vid_pid || '';

    el.autoUpdateEnabled.checked = cfg.auto_update_enabled !== false;

    syncSwitchAria();
    setDirty(false);
    updateTransportFields();
  }

  function applyKioskState(kiosk) {
    if (!kiosk) return;
    kioskPinConfigured = Boolean(kiosk.pin_configured);
    el.kioskMode.checked = Boolean(kiosk.kiosk_mode);
    el.kioskAlwaysOnTop.checked = Boolean(kiosk.kiosk_always_on_top);
    el.kioskHideDecorations.checked = Boolean(kiosk.kiosk_hide_decorations);
    el.kioskShortcutGuard.checked = kiosk.kiosk_shortcut_guard !== false;
    syncSwitchAria();
    el.btnToggleKiosk.textContent = kiosk.kiosk_mode ? 'Keluar Kiosk' : 'Aktifkan Kiosk';
    if (el.kioskPinStatus) {
      var pinLabel = kioskPinConfigured ? 'PIN aktif' : 'PIN belum diatur';
      el.kioskPinStatus.textContent = pinLabel;
      el.kioskPinStatus.setAttribute('title', pinLabel);
    }
  }

  function applyProfile(profile) {
    if (!profile) return;
    el.version.textContent = 'v' + (profile.app_version || '0.1.0');
    el.hwOs.textContent = profile.os + ' / ' + profile.arch;
    var ramGb = (Number(profile.total_ram_mb || 0) / 1024).toFixed(1);
    el.hwRam.textContent = ramGb + ' GB';
    el.hwCpu.textContent = String(profile.cpu_cores || 0) + ' core';
    el.hwMode.textContent = profile.low_spec_mode_active ? 'Aktif' : 'Normal';
  }

  function populatePrinterSelects(data, preferredName, preferredSerial) {
    var spoolers = (data && data.spooler_printers) || [];
    var serials = (data && data.serial_ports) || [];

    var spoolerOptions = [];
    var defaultOpt = document.createElement('option');
    defaultOpt.value = '';
    defaultOpt.textContent = '(Printer Default OS)';
    spoolerOptions.push(defaultOpt);

    spoolers.forEach(function (printer) {
      var opt = document.createElement('option');
      opt.value = printer.name;
      opt.textContent = printer.name + (printer.is_default ? ' (Default)' : '');
      spoolerOptions.push(opt);
    });
    if (
      preferredName &&
      !spoolers.some(function (p) {
        return p.name === preferredName;
      })
    ) {
      var savedOpt = document.createElement('option');
      savedOpt.value = preferredName;
      savedOpt.textContent = preferredName + ' (tersimpan)';
      spoolerOptions.push(savedOpt);
    }
    el.printerName.replaceChildren.apply(el.printerName, spoolerOptions);
    el.printerName.value = preferredName || '';

    var serialOptions = [];
    var emptySerial = document.createElement('option');
    emptySerial.value = '';
    emptySerial.textContent = '(Pilih Port Serial)';
    serialOptions.push(emptySerial);

    serials.forEach(function (port) {
      var opt = document.createElement('option');
      opt.value = port.port_name;
      opt.textContent = port.port_name + (port.description ? ' — ' + port.description : '');
      serialOptions.push(opt);
    });
    if (
      preferredSerial &&
      !serials.some(function (p) {
        return p.port_name === preferredSerial;
      })
    ) {
      var savedPort = document.createElement('option');
      savedPort.value = preferredSerial;
      savedPort.textContent = preferredSerial + ' (tersimpan)';
      serialOptions.push(savedPort);
    }
    el.printerSerialPort.replaceChildren.apply(el.printerSerialPort, serialOptions);
    el.printerSerialPort.value = preferredSerial || '';

    fillSerialPortSelect(el.scalePort, serials, loadedConfig.scale_port || '');
    fillSerialPortSelect(el.customerDisplayPort, serials, loadedConfig.customer_display_port || '');
    fillSerialPortSelect(el.barcodeSerialPort, serials, loadedConfig.barcode_serial_port || '');
  }

  function fillSerialPortSelect(selectEl, serials, preferredVal) {
    if (!selectEl) return;
    var opts = [];
    var emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.textContent = '(Pilih Port Serial)';
    opts.push(emptyOpt);

    serials.forEach(function (port) {
      var opt = document.createElement('option');
      opt.value = port.port_name;
      opt.textContent = port.port_name + (port.description ? ' — ' + port.description : '');
      opts.push(opt);
    });
    if (
      preferredVal &&
      !serials.some(function (p) {
        return p.port_name === preferredVal;
      })
    ) {
      var savedOpt = document.createElement('option');
      savedOpt.value = preferredVal;
      savedOpt.textContent = preferredVal + ' (tersimpan)';
      opts.push(savedOpt);
    }
    selectEl.replaceChildren.apply(selectEl, opts);
    selectEl.value = preferredVal || '';
  }

  function buildTestReceiptBase64() {
    var text =
      '\x1B@\x1Ba\x01FAHINEX POS\nUJI CETAK NATIVE OK\n--------------------------------\n\x1Ba\x00Waktu: ' +
      new Date().toLocaleString('id-ID') +
      '\n\n\n\x1DV\x00';
    var bytes = new TextEncoder().encode(text);
    var binary = '';
    for (var i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }

  async function refreshPrinters(preferredName, preferredSerial) {
    var invoke = getInvoke();
    if (!invoke) return;
    var nameToKeep = preferredName !== undefined ? preferredName : el.printerName.value;
    var serialToKeep = preferredSerial !== undefined ? preferredSerial : el.printerSerialPort.value;
    try {
      var result = await invoke('list_system_printers');
      populatePrinterSelects(result, nameToKeep, serialToKeep);
    } catch (err) {
      setStatus('Gagal membaca daftar printer: ' + String(err), 'error', 'PRINTER');
    }
  }

  async function saveMergedConfig(invoke) {
    var latest = await invoke('get_desktop_config').catch(function () {
      return loadedConfig;
    });
    loadedConfig = Object.assign({}, latest || {});
    var merged = readConfigFromForm();
    var saved = await invoke('save_desktop_config', { config: merged });
    applyConfigToForm(saved);
    return saved;
  }

  function navigateToOfflinePos() {
    window.location.replace('pos.html');
  }

  async function checkAndMaybeNavigate(serverUrl, shouldNavigate, fallbackToOfflineOnFail) {
    var invoke = getInvoke();
    if (!invoke) return;
    setStatus('Memeriksa server ' + serverUrl + '...', 'info', 'HEALTH');
    try {
      var health = await invoke('check_server_health', { serverUrl: serverUrl });
      if (health && health.ok) {
        setStatus(health.message || 'Server aktif.', 'ok', 'HTTP ' + health.status);
        if (shouldNavigate) {
          var target = serverUrl.replace(/\/+$/, '');
          window.location.replace(target);
        }
        return;
      }
      var code = health && health.status ? 'HTTP ' + health.status : 'OFFLINE';
      setStatus((health && health.message) || 'Server belum merespons.', 'error', code);
      if (fallbackToOfflineOnFail) {
        setStatus('Server tidak terjangkau — membuka Kasir Offline lokal...', 'info', 'OFFLINE POS');
        navigateToOfflinePos();
      }
    } catch (err) {
      setStatus(String(err), 'error', 'INVALID');
      if (fallbackToOfflineOnFail) {
        navigateToOfflinePos();
      }
    }
  }

  async function handleSave(event) {
    event.preventDefault();
    var invoke = getInvoke();
    if (!invoke) return;
    setBusy(true);
    try {
      var saved = await saveMergedConfig(invoke);
      var profile = await invoke('get_system_profile');
      applyProfile(profile);
      await refreshPrinters(saved.printer_name, saved.printer_serial_port);
      setDirty(false);
      setStatus('Konfigurasi desktop berhasil disimpan.', 'ok', 'SAVED');
      showToast('Pengaturan desktop berhasil disimpan.', 'success');
    } catch (err) {
      var errMsg = String(err);
      setStatus(errMsg, 'error', 'ERROR');
      showToast('Gagal menyimpan pengaturan: ' + errMsg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleRetry() {
    var invoke = getInvoke();
    if (!invoke) return;
    setBusy(true);
    try {
      var saved = await saveMergedConfig(invoke);
      await checkAndMaybeNavigate(saved.server_url, true, false);
    } catch (err) {
      setStatus(String(err), 'error', 'ERROR');
    } finally {
      setBusy(false);
    }
  }

  async function handleTestPrint() {
    var invoke = getInvoke();
    if (!invoke) return;
    setBusy(true);
    try {
      var res = await invoke('print_raw_escpos', {
        payloadBase64: buildTestReceiptBase64(),
        overrideConfig: readPrinterOverride(),
      });
      setStatus(
        'Uji cetak terkirim ke ' + res.target + ' (' + res.bytes_written + ' byte).',
        'ok',
        res.transport.toUpperCase()
      );
      showToast('Uji cetak terkirim ke ' + res.target + '.', 'success');
    } catch (err) {
      setStatus('Uji cetak gagal: ' + String(err), 'error', 'PRINT');
      showToast('Uji cetak gagal: ' + String(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleTestDrawer() {
    var invoke = getInvoke();
    if (!invoke) return;
    setBusy(true);
    try {
      var res = await invoke('open_cash_drawer', {
        overrideConfig: readPrinterOverride(),
      });
      setStatus('Perintah buka laci terkirim ke ' + res.target + '.', 'ok', 'DRAWER');
      showToast('Perintah buka laci terkirim.', 'success');
    } catch (err) {
      setStatus('Gagal membuka laci kasir: ' + String(err), 'error', 'DRAWER');
      showToast('Gagal membuka laci kasir: ' + String(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleKiosk() {
    var invoke = getInvoke();
    if (!invoke) return;
    var nextEnabled = !el.kioskMode.checked;
    if (!nextEnabled && kioskPinConfigured) {
      window.dispatchEvent(new CustomEvent('fahinex-kiosk-exit-request', { detail: { action: 'kiosk' } }));
      return;
    }
    setBusy(true);
    try {
      var updated = await invoke('set_kiosk_mode', {
        enabled: nextEnabled,
        alwaysOnTop: Boolean(el.kioskAlwaysOnTop.checked),
        hideDecorations: Boolean(el.kioskHideDecorations.checked),
        shortcutGuard: Boolean(el.kioskShortcutGuard.checked),
      });
      applyKioskState(updated);
      loadedConfig = Object.assign({}, loadedConfig, {
        kiosk_mode: updated.kiosk_mode,
        kiosk_always_on_top: updated.kiosk_always_on_top,
        kiosk_hide_decorations: updated.kiosk_hide_decorations,
        kiosk_shortcut_guard: updated.kiosk_shortcut_guard,
      });
      setStatus(
        updated.kiosk_mode
          ? 'Mode Kiosk diaktifkan (tekan Ctrl+Shift+K untuk keluar).'
          : 'Mode Kiosk dinonaktifkan.',
        'ok',
        'KIOSK'
      );
    } catch (err) {
      setStatus('Gagal mengubah mode Kiosk: ' + String(err), 'error', 'KIOSK');
    } finally {
      setBusy(false);
    }
  }

  async function handleSetKioskPin() {
    var invoke = getInvoke();
    if (!invoke) return;
    var currentPin = el.kioskCurrentPin ? el.kioskCurrentPin.value : '';
    var newPin = el.kioskNewPin ? el.kioskNewPin.value : '';
    try {
      var res = await invoke('set_kiosk_pin', {
        currentPin: currentPin ? currentPin : null,
        newPin: newPin,
      });
      kioskPinConfigured = Boolean(res && res.configured);
      if (el.kioskPinStatus) {
        el.kioskPinStatus.textContent = kioskPinConfigured ? 'PIN aktif' : 'PIN belum diatur';
      }
      if (el.kioskCurrentPin) el.kioskCurrentPin.value = '';
      if (el.kioskNewPin) el.kioskNewPin.value = '';
      setStatus('PIN Keluar Mode Kiosk berhasil disimpan.', 'ok', 'KIOSK PIN');
      showToast('PIN Keluar Mode Kiosk berhasil disimpan.', 'success');
    } catch (err) {
      setStatus('Gagal menyimpan PIN Kiosk: ' + String(err), 'error', 'KIOSK PIN');
      showToast('Gagal menyimpan PIN Kiosk: ' + String(err), 'error');
    }
  }

  async function handleClearKioskPin() {
    var invoke = getInvoke();
    if (!invoke) return;
    var currentPin = el.kioskCurrentPin ? el.kioskCurrentPin.value : '';
    try {
      var res = await invoke('clear_kiosk_pin', { currentPin: currentPin });
      kioskPinConfigured = Boolean(res && res.configured);
      if (el.kioskPinStatus) {
        el.kioskPinStatus.textContent = kioskPinConfigured ? 'PIN aktif' : 'PIN belum diatur';
      }
      if (el.kioskCurrentPin) el.kioskCurrentPin.value = '';
      setStatus('PIN Keluar Mode Kiosk dihapus.', 'info', 'KIOSK PIN');
      showToast('PIN Keluar Mode Kiosk dihapus.', 'info');
    } catch (err) {
      setStatus('Gagal menghapus PIN Kiosk: ' + String(err), 'error', 'KIOSK PIN');
      showToast('Gagal menghapus PIN Kiosk: ' + String(err), 'error');
    }
  }

  async function handleTestScale() {
    var invoke = getInvoke();
    if (!invoke) return;
    try {
      var reading = await invoke('read_scale_weight', {
        overrideConfig: {
          scale_port: el.scalePort ? el.scalePort.value : '',
          scale_baud_rate: Number.parseInt(el.scaleBaudRate ? el.scaleBaudRate.value : '9600', 10) || 9600,
          scale_protocol: el.scaleProtocol ? el.scaleProtocol.value : 'auto',
        },
      });
      var label =
        Number(reading.weight_kg).toFixed(3) +
        ' kg (' +
        (reading.stable ? 'Stabil' : 'Belum stabil') +
        ' · ' +
        reading.protocol +
        ')';
      if (el.scaleTestResult) el.scaleTestResult.textContent = label;
      setStatus('Pembacaan timbangan: ' + label, 'ok', 'SCALE');
    } catch (err) {
      if (el.scaleTestResult) el.scaleTestResult.textContent = String(err);
      setStatus('Uji timbangan gagal: ' + String(err), 'error', 'SCALE');
    }
  }

  async function handleTareScale() {
    var invoke = getInvoke();
    if (!invoke) return;
    try {
      await invoke('tare_scale', {
        overrideConfig: {
          scale_port: el.scalePort ? el.scalePort.value : '',
          scale_baud_rate: Number.parseInt(el.scaleBaudRate ? el.scaleBaudRate.value : '9600', 10) || 9600,
          scale_protocol: el.scaleProtocol ? el.scaleProtocol.value : 'auto',
        },
      });
      setStatus('Perintah Tare (Nol) dikirim ke timbangan.', 'ok', 'SCALE');
    } catch (err) {
      setStatus('Tare timbangan gagal: ' + String(err), 'error', 'SCALE');
    }
  }

  async function handleToggleSecondaryDisplay() {
    var invoke = getInvoke();
    if (!invoke) return;
    try {
      var opened = await invoke('toggle_secondary_display', { open: !secondaryDisplayOpen });
      secondaryDisplayOpen = Boolean(opened);
      setStatus(
        secondaryDisplayOpen ? 'Layar pelanggan kedua dibuka.' : 'Layar pelanggan kedua ditutup.',
        'info',
        'DISPLAY'
      );
    } catch (err) {
      setStatus('Gagal mengatur layar kedua: ' + String(err), 'error', 'DISPLAY');
    }
  }

  async function handleTestCustomerDisplay() {
    var invoke = getInvoke();
    if (!invoke) return;
    try {
      await saveMergedConfig(invoke);
      var ok = await invoke('update_customer_display', {
        payload: {
          line1: 'SELAMAT DATANG',
          line2: 'FAHINEX POS READY',
          status: 'UJI TAMPIL',
          total: 25000,
        },
      });
      setStatus(
        ok ? 'Uji tampil customer display terkirim.' : 'Customer display tidak aktif atau belum dibuka.',
        ok ? 'ok' : 'info',
        'DISPLAY'
      );
    } catch (err) {
      setStatus('Uji customer display gagal: ' + String(err), 'error', 'DISPLAY');
    }
  }

  async function refreshBarcodeDevices() {
    var invoke = getInvoke();
    if (!invoke || !el.barcodeDeviceSelect) return;
    try {
      var devices = await invoke('list_barcode_devices');
      var opts = [];
      var head = document.createElement('option');
      head.value = '';
      head.textContent = '(' + (devices ? devices.length : 0) + ' perangkat terdeteksi)';
      opts.push(head);
      (devices || []).forEach(function (dev) {
        var opt = document.createElement('option');
        opt.value = dev.vid_pid || dev.device_id;
        opt.textContent = dev.name + ' [' + dev.transport + ']';
        opt.dataset.transport = dev.transport;
        opt.dataset.deviceId = dev.device_id;
        opt.dataset.vidPid = dev.vid_pid || '';
        opts.push(opt);
      });
      el.barcodeDeviceSelect.replaceChildren.apply(el.barcodeDeviceSelect, opts);
    } catch (err) {
      setStatus('Gagal memindai perangkat barcode: ' + String(err), 'error', 'BARCODE');
    }
  }

  async function refreshLogDiagnostics() {
    var invoke = getInvoke();
    if (!invoke) return;
    try {
      var diag = await invoke('get_log_diagnostics', { maxLines: 50 });
      if (el.logDiagMeta) {
        var crashText =
          diag.crash_files && diag.crash_files.length > 0
            ? ' | Crash dumps: ' + diag.crash_files.join(', ')
            : ' | Crash dumps: 0';
        el.logDiagMeta.textContent =
          diag.active_log_path + ' (' + diag.active_log_bytes + ' byte)' + crashText;
      }
      if (el.logDiagLines) {
        el.logDiagLines.textContent =
          diag.recent_lines && diag.recent_lines.length > 0
            ? diag.recent_lines.join('\n')
            : '(Belum ada baris log)';
      }
    } catch (err) {
      if (el.logDiagMeta) el.logDiagMeta.textContent = 'Gagal memuat diagnostik log: ' + String(err);
    }
  }

  async function handleCheckUpdate() {
    var invoke = getInvoke();
    if (!invoke) return;
    setBusy(true);
    el.updateStatus.textContent = 'Memeriksa pembaruan bertanda tangan...';
    try {
      var res = await invoke('check_app_update');
      el.updateStatus.textContent = res.message || 'Pemeriksaan selesai.';
      if (res.update_available) {
        el.btnInstallUpdate.classList.remove('hidden');
        el.btnInstallUpdate.textContent = 'Pasang v' + (res.latest_version || 'Baru');
        setStatus('Pembaruan v' + res.latest_version + ' tersedia.', 'ok', 'UPDATE');
      } else {
        el.btnInstallUpdate.classList.add('hidden');
        setStatus(res.message || 'Aplikasi sudah terbaru.', 'info', 'UPDATE');
      }
    } catch (err) {
      var msg = 'Gagal memeriksa pembaruan: ' + String(err);
      el.updateStatus.textContent = msg;
      setStatus(msg, 'error', 'UPDATE');
    } finally {
      setBusy(false);
    }
  }

  async function handleInstallUpdate() {
    var invoke = getInvoke();
    if (!invoke) return;
    setBusy(true);
    el.updateStatus.textContent = 'Mengunduh & memverifikasi tanda tangan pembaruan...';
    try {
      var res = await invoke('install_app_update');
      el.updateStatus.textContent = res.message || 'Pembaruan terpasang.';
      setStatus(res.message || 'Pembaruan selesai dipasang.', res.installed ? 'ok' : 'info', 'UPDATE');
    } catch (err) {
      var msg = 'Gagal memasang pembaruan: ' + String(err);
      el.updateStatus.textContent = msg;
      setStatus(msg, 'error', 'UPDATE');
    } finally {
      setBusy(false);
    }
  }

  async function bootstrap() {
    var savedTheme = 'dark';
    try {
      savedTheme = localStorage.getItem(THEME_STORAGE_KEY) || 'dark';
    } catch (e) {}
    applyTheme(savedTheme, false);
    if (el.btnToggleTheme) {
      el.btnToggleTheme.addEventListener('click', function () {
        var isDarkNow = document.documentElement.classList.contains('dark');
        applyTheme(isDarkNow ? 'light' : 'dark', true);
      });
    }
    window.addEventListener('storage', function (e) {
      if (e && e.key === THEME_STORAGE_KEY) {
        applyTheme(e.newValue || 'dark', false);
      }
    });

    el.form.addEventListener('input', function (ev) {
      if (ev && ev.target && ev.target.id && (ev.target.id === 'kiosk-current-pin' || ev.target.id === 'kiosk-new-pin')) {
        return;
      }
      setDirty(true);
    });
    el.form.addEventListener('change', function (ev) {
      syncSwitchAria();
      if (ev && ev.target && ev.target.id && (ev.target.id === 'barcode-device-select' || ev.target.id === 'kiosk-current-pin' || ev.target.id === 'kiosk-new-pin')) {
        return;
      }
      setDirty(true);
    });

    el.printerTransport.addEventListener('change', updateTransportFields);
    el.form.addEventListener('submit', handleSave);
    el.btnRetry.addEventListener('click', handleRetry);
    if (el.btnTestConnection) {
      el.btnTestConnection.addEventListener('click', async function () {
        var url = el.serverUrl.value.trim();
        if (!url) {
          setStatus('Masukkan URL server toko terlebih dahulu.', 'error', 'URL');
          el.serverUrl.focus();
          return;
        }
        setBusy(true);
        try {
          await checkAndMaybeNavigate(url, false, false);
        } finally {
          setBusy(false);
        }
      });
    }
    el.btnRefresh.addEventListener('click', function () {
      refreshPrinters();
    });
    el.btnTestPrint.addEventListener('click', handleTestPrint);
    el.btnTestDrawer.addEventListener('click', handleTestDrawer);
    el.btnToggleKiosk.addEventListener('click', handleToggleKiosk);
    if (el.btnSetKioskPin) el.btnSetKioskPin.addEventListener('click', handleSetKioskPin);
    if (el.btnClearKioskPin) el.btnClearKioskPin.addEventListener('click', handleClearKioskPin);
    if (el.btnTestScale) el.btnTestScale.addEventListener('click', handleTestScale);
    if (el.btnTareScale) el.btnTareScale.addEventListener('click', handleTareScale);
    if (el.btnToggleSecondaryDisplay) {
      el.btnToggleSecondaryDisplay.addEventListener('click', handleToggleSecondaryDisplay);
    }
    if (el.btnTestCustomerDisplay) {
      el.btnTestCustomerDisplay.addEventListener('click', handleTestCustomerDisplay);
    }
    if (el.btnRefreshBarcodeDevices) {
      el.btnRefreshBarcodeDevices.addEventListener('click', refreshBarcodeDevices);
    }
    if (el.barcodeDeviceSelect) {
      el.barcodeDeviceSelect.addEventListener('change', function () {
        var opt = el.barcodeDeviceSelect.options[el.barcodeDeviceSelect.selectedIndex];
        if (!opt || !opt.value) return;
        if (opt.dataset.transport === 'raw_hid' && el.barcodeHidVidPid && opt.dataset.vidPid) {
          el.barcodeHidMode.value = 'raw_hid';
          el.barcodeHidVidPid.value = opt.dataset.vidPid;
        } else if (opt.dataset.transport === 'serial' && el.barcodeSerialPort && opt.dataset.deviceId) {
          el.barcodeHidMode.value = 'serial';
          el.barcodeSerialPort.value = opt.dataset.deviceId;
        }
      });
    }
    if (el.btnRefreshLogs) el.btnRefreshLogs.addEventListener('click', refreshLogDiagnostics);
    el.btnCheckUpdate.addEventListener('click', handleCheckUpdate);
    el.btnInstallUpdate.addEventListener('click', handleInstallUpdate);
    el.btnOpenOfflinePos.addEventListener('click', navigateToOfflinePos);

    window.addEventListener('fahinex-kiosk-state-changed', function (ev) {
      var nextState = ev && ev.detail;
      if (nextState && typeof nextState === 'object') {
        applyKioskState(nextState);
        loadedConfig = Object.assign({}, loadedConfig, {
          kiosk_mode: Boolean(nextState.kiosk_mode),
          kiosk_always_on_top: Boolean(nextState.kiosk_always_on_top),
          kiosk_hide_decorations: Boolean(nextState.kiosk_hide_decorations),
          kiosk_shortcut_guard: nextState.kiosk_shortcut_guard !== false,
        });
      }
    });

    if (isSetupMode) {
      el.setupHint.textContent = 'Mode pengaturan aktif (auto-connect ditunda).';
    }

    var invoke = getInvoke();
    if (!invoke) {
      setStatus(
        'Runtime Tauri tidak terdeteksi. Buka aplikasi melalui Fahinex POS Desktop.',
        'error',
        'NO IPC'
      );
      setNoIpcState(true);
      setBusy(true);
      return;
    }

    try {
      var results = await Promise.all([
        invoke('get_system_profile'),
        invoke('get_desktop_config'),
        invoke('get_kiosk_state').catch(function () {
          return null;
        }),
      ]);
      var profile = results[0];
      var config = results[1];
      var kiosk = results[2];
      applyProfile(profile);
      applyConfigToForm(config);
      if (kiosk) applyKioskState(kiosk);
      await refreshPrinters(config.printer_name, config.printer_serial_port);

      if (!isSetupMode) {
        await checkAndMaybeNavigate(config.server_url, true, true);
      } else {
        setStatus('Siap mengatur koneksi server, printer, kiosk, dan updater.', 'info', 'SETUP');
        void refreshBarcodeDevices();
        void refreshLogDiagnostics();
      }
    } catch (err) {
      setStatus('Gagal memuat konfigurasi desktop: ' + String(err), 'error', 'INIT');
    }
  }

  bootstrap();
})();
