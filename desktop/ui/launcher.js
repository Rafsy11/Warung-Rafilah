(function () {
  'use strict';

  var params = new URLSearchParams(window.location.search);
  var isSetupMode = params.get('setup') === '1';

  var el = {
    version: document.getElementById('app-version'),
    statusBar: document.getElementById('status-bar'),
    statusText: document.getElementById('status-text'),
    statusCode: document.getElementById('status-code'),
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
    autoUpdateEnabled: document.getElementById('auto-update-enabled'),
    updaterEndpoints: document.getElementById('updater-endpoints'),
    updaterPubkey: document.getElementById('updater-pubkey'),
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

  function getInvoke() {
    var tauri = window.__TAURI__;
    var invoke = tauri && tauri.core && tauri.core.invoke;
    return typeof invoke === 'function' ? invoke : null;
  }

  function setStatus(message, tone, codeText) {
    el.statusBar.dataset.tone = tone || 'info';
    el.statusText.textContent = message;
    el.statusCode.textContent = codeText || '';
  }

  function setBusy(busy) {
    el.btnSave.disabled = busy;
    el.btnRetry.disabled = busy;
    el.btnRefresh.disabled = busy;
    el.btnTestPrint.disabled = busy;
    el.btnTestDrawer.disabled = busy;
    el.btnToggleKiosk.disabled = busy;
    el.btnCheckUpdate.disabled = busy;
    el.btnInstallUpdate.disabled = busy;
  }

  function updateTransportFields() {
    var transport = el.printerTransport.value;
    el.spoolerFields.classList.toggle('hidden', transport !== 'spooler');
    el.tcpFields.classList.toggle('hidden', transport !== 'tcp');
    el.serialFields.classList.toggle('hidden', transport !== 'serial');
  }

  function parseEndpoints(text) {
    return String(text || '')
      .split(/[\r\n,]+/)
      .map(function (s) {
        return s.trim();
      })
      .filter(Boolean);
  }

  function readConfigFromForm() {
    var modeInput = el.form.querySelector('input[name="low_spec_mode"]:checked');
    var tcpPort = Number.parseInt(el.printerTcpPort.value, 10);
    var baudRate = Number.parseInt(el.printerBaudRate.value, 10);

    return Object.assign({}, loadedConfig, {
      server_url: el.serverUrl.value.trim(),
      low_spec_mode: modeInput ? modeInput.value : 'auto',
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
      updater_endpoints: parseEndpoints(el.updaterEndpoints.value),
      updater_pubkey: el.updaterPubkey.value.trim(),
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

    el.autoUpdateEnabled.checked = cfg.auto_update_enabled !== false;
    el.updaterEndpoints.value = Array.isArray(cfg.updater_endpoints)
      ? cfg.updater_endpoints.join('\n')
      : '';
    el.updaterPubkey.value = cfg.updater_pubkey || '';

    updateTransportFields();
  }

  function applyKioskState(kiosk) {
    if (!kiosk) return;
    el.kioskMode.checked = Boolean(kiosk.kiosk_mode);
    el.kioskAlwaysOnTop.checked = Boolean(kiosk.kiosk_always_on_top);
    el.kioskHideDecorations.checked = Boolean(kiosk.kiosk_hide_decorations);
    el.kioskShortcutGuard.checked = kiosk.kiosk_shortcut_guard !== false;
    el.btnToggleKiosk.textContent = kiosk.kiosk_mode ? 'Keluar Kiosk' : 'Aktifkan Kiosk';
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
      setStatus('Konfigurasi desktop berhasil disimpan.', 'ok', 'SAVED');
    } catch (err) {
      setStatus(String(err), 'error', 'ERROR');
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
    } catch (err) {
      setStatus('Uji cetak gagal: ' + String(err), 'error', 'PRINT');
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
    } catch (err) {
      setStatus('Gagal membuka laci kasir: ' + String(err), 'error', 'DRAWER');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleKiosk() {
    var invoke = getInvoke();
    if (!invoke) return;
    setBusy(true);
    try {
      var nextEnabled = !el.kioskMode.checked;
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
    el.printerTransport.addEventListener('change', updateTransportFields);
    el.form.addEventListener('submit', handleSave);
    el.btnRetry.addEventListener('click', handleRetry);
    el.btnRefresh.addEventListener('click', function () {
      refreshPrinters();
    });
    el.btnTestPrint.addEventListener('click', handleTestPrint);
    el.btnTestDrawer.addEventListener('click', handleTestDrawer);
    el.btnToggleKiosk.addEventListener('click', handleToggleKiosk);
    el.btnCheckUpdate.addEventListener('click', handleCheckUpdate);
    el.btnInstallUpdate.addEventListener('click', handleInstallUpdate);
    el.btnOpenOfflinePos.addEventListener('click', navigateToOfflinePos);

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
      }
    } catch (err) {
      setStatus('Gagal memuat konfigurasi desktop: ' + String(err), 'error', 'INIT');
    }
  }

  bootstrap();
})();
