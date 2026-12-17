import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LOCALE,
  DEFAULT_TIMEZONE,
  classifyDeviceEnvironment,
  computeKeyboardInsetPx,
  readBrowserEnvironment,
  resolveThemePreference,
} from '../lib/device/environment';

test('classifyDeviceEnvironment provides safe SSR defaults when called without input', () => {
  const env = classifyDeviceEnvironment();
  assert.equal(env.online, true);
  assert.equal(env.effectiveType, 'unknown');
  assert.equal(env.isConstrainedNetwork, false);
  assert.equal(env.batteryCritical, false);
  assert.equal(env.lowPowerMode, false);
  assert.equal(env.locale, DEFAULT_LOCALE);
  assert.equal(env.timeZone, DEFAULT_TIMEZONE);
  assert.equal(env.direction, 'ltr');
  assert.equal(env.displayMode, 'browser');
  assert.equal(env.colorGamut, 'srgb');
});

test('classifyDeviceEnvironment detects constrained networks (slow-2g, 2g, saveData, reducedData)', () => {
  assert.equal(classifyDeviceEnvironment({ effectiveType: 'slow-2g' }).isConstrainedNetwork, true);
  assert.equal(classifyDeviceEnvironment({ effectiveType: '2g' }).isConstrainedNetwork, true);
  assert.equal(classifyDeviceEnvironment({ effectiveType: '3g' }).isConstrainedNetwork, false);
  assert.equal(classifyDeviceEnvironment({ effectiveType: '4g', saveData: true }).isConstrainedNetwork, true);
  assert.equal(classifyDeviceEnvironment({ effectiveType: '4g', reducedData: true }).lowPowerMode, true);
});

test('classifyDeviceEnvironment flags critical battery only when unplugged and <= 15%', () => {
  const unpluggedLow = classifyDeviceEnvironment({ batteryLevel: 0.12, batteryCharging: false });
  assert.equal(unpluggedLow.batteryCritical, true);
  assert.equal(unpluggedLow.lowPowerMode, true);

  const chargingLow = classifyDeviceEnvironment({ batteryLevel: 0.12, batteryCharging: true });
  assert.equal(chargingLow.batteryCritical, false);
  assert.equal(chargingLow.lowPowerMode, false);

  const unpluggedHealthy = classifyDeviceEnvironment({ batteryLevel: 0.45, batteryCharging: false });
  assert.equal(unpluggedHealthy.batteryCritical, false);
  assert.equal(unpluggedHealthy.lowPowerMode, false);
});

test('classifyDeviceEnvironment enables lowPowerMode on low-tier CPU or RAM hardware', () => {
  assert.equal(classifyDeviceEnvironment({ hardwareConcurrency: 2, deviceMemory: 8 }).lowPowerMode, true);
  assert.equal(classifyDeviceEnvironment({ hardwareConcurrency: 8, deviceMemory: 2 }).lowPowerMode, true);
  assert.equal(classifyDeviceEnvironment({ hardwareConcurrency: 8, deviceMemory: 8 }).lowPowerMode, false);
});

test('computeKeyboardInsetPx distinguishes real virtual keyboard from small browser chrome shifts', () => {
  // Small mobile address bar toggle (< 100px) returns 0
  assert.equal(
    computeKeyboardInsetPx({ innerHeight: 844, visualViewportHeight: 790, visualViewportOffsetTop: 0 }),
    0
  );

  // Full mobile keyboard via VisualViewport fallback
  assert.equal(
    computeKeyboardInsetPx({ innerHeight: 844, visualViewportHeight: 520, visualViewportOffsetTop: 0 }),
    324
  );

  // Direct VirtualKeyboard API takes priority when >= 100px
  assert.equal(
    computeKeyboardInsetPx({
      innerHeight: 844,
      visualViewportHeight: 844,
      virtualKeyboardHeight: 280,
    }),
    280
  );

  // Guard against missing/invalid dimensions
  assert.equal(computeKeyboardInsetPx({ innerHeight: 0, visualViewportHeight: null }), 0);
});

test('resolveThemePreference honors Obsidian Dark default while supporting pinned and system modes', () => {
  assert.deepEqual(resolveThemePreference(null, false), {
    preference: 'dark',
    resolved: 'dark',
    colorSchemeMeta: 'dark',
  });
  assert.deepEqual(resolveThemePreference('light', true), {
    preference: 'light',
    resolved: 'light',
    colorSchemeMeta: 'light',
  });
  assert.deepEqual(resolveThemePreference('system', false), {
    preference: 'system',
    resolved: 'light',
    colorSchemeMeta: 'light dark',
  });
  assert.deepEqual(resolveThemePreference('system', true), {
    preference: 'system',
    resolved: 'dark',
    colorSchemeMeta: 'light dark',
  });
});

test('readBrowserEnvironment is SSR-safe when window is undefined', () => {
  const snapshot = readBrowserEnvironment();
  assert.equal(snapshot.online, true);
  assert.equal(snapshot.timeZone, DEFAULT_TIMEZONE);
});
