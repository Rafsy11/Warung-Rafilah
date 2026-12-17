import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_SIDEBAR_STORAGE_KEY,
  readAdminSidebarCollapsed,
  writeAdminSidebarCollapsed,
} from '../lib/pos/admin-sidebar';

test('readAdminSidebarCollapsed defaults to false and parses persisted flag strictly', () => {
  const map = new Map<string, string>();
  const mockStorage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };

  assert.equal(readAdminSidebarCollapsed(mockStorage), false);
  assert.equal(readAdminSidebarCollapsed(null), false);

  writeAdminSidebarCollapsed(true, mockStorage);
  assert.equal(map.get(ADMIN_SIDEBAR_STORAGE_KEY), '1');
  assert.equal(readAdminSidebarCollapsed(mockStorage), true);

  writeAdminSidebarCollapsed(false, mockStorage);
  assert.equal(map.get(ADMIN_SIDEBAR_STORAGE_KEY), '0');
  assert.equal(readAdminSidebarCollapsed(mockStorage), false);

  // Unexpected or corrupted values fall back safely to expanded (false)
  map.set(ADMIN_SIDEBAR_STORAGE_KEY, 'true');
  assert.equal(readAdminSidebarCollapsed(mockStorage), false);
  map.set(ADMIN_SIDEBAR_STORAGE_KEY, '');
  assert.equal(readAdminSidebarCollapsed(mockStorage), false);
});

test('admin sidebar storage helpers swallow SecurityError and QuotaExceededError cleanly', () => {
  const throwingStorage = {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };

  assert.equal(readAdminSidebarCollapsed(throwingStorage), false);
  assert.doesNotThrow(() => writeAdminSidebarCollapsed(true, throwingStorage));
});
