import test from 'node:test';
import assert from 'node:assert/strict';
import { isAgentModeRequested, sanitizePosMode, type PosMode } from '../lib/pos/mode';
import {
  DEFAULT_TOAST_DURATION_MS,
  ERROR_TOAST_DURATION_MS,
  MAX_DEFERRED_TOASTS,
  MAX_VISIBLE_TOASTS,
  TOAST_DEDUPE_WINDOW_MS,
  WARNING_TOAST_DURATION_MS,
  buildAriaAnnouncement,
  createInitialToastState,
  deferOrEnqueueToast,
  dismissToast,
  enqueueToast,
  flushDeferredToasts,
  getDefaultToastDuration,
  type ToastType,
} from '../lib/toast/toastQueue';

test('sanitizePosMode coerces agent, enforces owner-only admin, and handles defaults', () => {
  const cases: Array<{
    name: string;
    raw: string | null | undefined;
    role: string | null | undefined;
    defaultOwnerAdmin?: boolean;
    expected: PosMode;
  }> = [
    { name: 'agent for cashier -> warung', raw: 'agent', role: 'cashier', expected: 'warung' },
    { name: 'agent for owner -> warung', raw: 'agent', role: 'owner', expected: 'warung' },
    { name: 'agent for agent_operator -> warung', raw: 'agent', role: 'agent_operator', expected: 'warung' },
    { name: 'padded uppercase AGENT for owner -> warung', raw: '  AGENT  ', role: 'owner', expected: 'warung' },

    { name: 'admin for owner -> admin', raw: 'admin', role: 'owner', expected: 'admin' },
    { name: 'padded Admin for owner -> admin', raw: ' Admin ', role: 'owner', expected: 'admin' },
    { name: 'admin for cashier -> warung', raw: 'admin', role: 'cashier', expected: 'warung' },
    { name: 'admin for agent_operator -> warung', raw: 'admin', role: 'agent_operator', expected: 'warung' },
    { name: 'admin for missing role -> warung', raw: 'admin', role: null, expected: 'warung' },

    { name: 'empty for owner with defaultOwnerAdmin=true -> admin', raw: '', role: 'owner', defaultOwnerAdmin: true, expected: 'admin' },
    { name: 'null for owner with default defaultOwnerAdmin -> admin', raw: null, role: 'owner', expected: 'admin' },
    { name: 'explicit warung for owner with defaultOwnerAdmin=true -> warung', raw: 'warung', role: 'owner', defaultOwnerAdmin: true, expected: 'warung' },
    { name: 'padded WARUNG for owner with defaultOwnerAdmin=true -> warung', raw: '  WARUNG  ', role: 'owner', defaultOwnerAdmin: true, expected: 'warung' },
    { name: 'agent for owner with defaultOwnerAdmin=true -> warung (not admin)', raw: 'agent', role: 'owner', defaultOwnerAdmin: true, expected: 'warung' },
    { name: 'admin for empty role -> warung', raw: 'admin', role: '', expected: 'warung' },
    { name: 'admin for non-canonical uppercase OWNER -> warung', raw: 'admin', role: 'OWNER', expected: 'warung' },
    { name: 'whitespace for owner with defaultOwnerAdmin=false -> warung', raw: '   ', role: 'owner', defaultOwnerAdmin: false, expected: 'warung' },
    { name: 'invalid string for owner even with defaultOwnerAdmin=true -> warung', raw: 'invalid-mode', role: 'owner', defaultOwnerAdmin: true, expected: 'warung' },
    { name: 'empty for cashier -> warung', raw: '', role: 'cashier', expected: 'warung' },
    { name: 'invalid for cashier -> warung', raw: 'bogus', role: 'cashier', expected: 'warung' },
    { name: 'undefined for agent_operator -> warung', raw: undefined, role: 'agent_operator', expected: 'warung' },
  ];

  for (const tc of cases) {
    const actual =
      tc.defaultOwnerAdmin === undefined
        ? sanitizePosMode(tc.raw, tc.role)
        : sanitizePosMode(tc.raw, tc.role, tc.defaultOwnerAdmin);
    assert.equal(actual, tc.expected, tc.name);
  }
});

test('isAgentModeRequested detects retired agent mode values', () => {
  assert.equal(isAgentModeRequested('agent'), true);
  assert.equal(isAgentModeRequested('  AGENT  '), true);
  assert.equal(isAgentModeRequested('warung'), false);
  assert.equal(isAgentModeRequested('admin'), false);
  assert.equal(isAgentModeRequested(''), false);
  assert.equal(isAgentModeRequested(null), false);
  assert.equal(isAgentModeRequested(undefined), false);
});

test('getDefaultToastDuration and enqueueToast apply expected severity durations', () => {
  const durationCases: Array<{ type: ToastType; expected: number | null }> = [
    { type: 'error', expected: ERROR_TOAST_DURATION_MS },
    { type: 'warning', expected: WARNING_TOAST_DURATION_MS },
    { type: 'loading', expected: null },
    { type: 'success', expected: DEFAULT_TOAST_DURATION_MS },
    { type: 'info', expected: DEFAULT_TOAST_DURATION_MS },
  ];

  assert.equal(DEFAULT_TOAST_DURATION_MS, 5000);
  assert.equal(WARNING_TOAST_DURATION_MS, 6000);
  assert.equal(ERROR_TOAST_DURATION_MS, 7000);

  for (const { type, expected } of durationCases) {
    assert.equal(getDefaultToastDuration(type), expected, `default duration for ${type}`);
    const state = enqueueToast(createInitialToastState(), {
      id: `t-${type}`,
      title: type === 'loading' ? 'Menyimpan…' : undefined,
      msg: `Pesan ${type}`,
      type,
      now: 1000,
    });
    assert.equal(state.visible.length, 1);
    assert.equal(state.visible[0].durationMs, expected);
    if (type === 'loading') {
      assert.equal(state.visible[0].title, 'Menyimpan…');
    } else {
      assert.equal(state.visible[0].title, undefined);
    }
  }

  const overridden = enqueueToast(createInitialToastState(), {
    id: 'override',
    msg: 'Custom',
    type: 'error',
    durationMs: 2500,
    now: 1000,
  });
  assert.equal(overridden.visible[0].durationMs, 2500);

  const blankIgnored = enqueueToast(createInitialToastState(), { msg: '   ', type: 'info', now: 1000 });
  assert.equal(blankIgnored.visible.length, 0);
});

test('enqueueToast caps stack at MAX_VISIBLE_TOASTS, deduplicates within window, and dismissToast removes only matching id', () => {
  assert.equal(MAX_VISIBLE_TOASTS, 4);

  let state = createInitialToastState();
  for (let i = 1; i <= MAX_VISIBLE_TOASTS + 2; i += 1) {
    state = enqueueToast(state, {
      id: `id-${i}`,
      msg: `Toast ${i}`,
      type: 'info',
      now: i * 2000,
    });
  }

  assert.deepEqual(
    state.visible.map((t) => t.id),
    ['id-3', 'id-4', 'id-5', 'id-6']
  );

  // Dedupe consecutive identical msg+type within TOAST_DEDUPE_WINDOW_MS
  const baseTime = 20000;
  let dedupeState = enqueueToast(createInitialToastState(), {
    id: 'first',
    msg: 'Stok diperbarui',
    type: 'success',
    now: baseTime,
  });
  dedupeState = enqueueToast(dedupeState, {
    id: 'second-dup',
    msg: '  Stok diperbarui  ',
    type: 'success',
    durationMs: 8000,
    now: baseTime + TOAST_DEDUPE_WINDOW_MS,
  });

  assert.equal(dedupeState.visible.length, 1);
  assert.equal(dedupeState.visible[0].id, 'first');
  assert.equal(dedupeState.visible[0].createdAt, baseTime + TOAST_DEDUPE_WINDOW_MS);
  assert.equal(dedupeState.visible[0].durationMs, 8000);

  // Outside dedupe window -> enqueues new item
  dedupeState = enqueueToast(dedupeState, {
    id: 'third-after-window',
    msg: 'Stok diperbarui',
    type: 'success',
    now: baseTime + TOAST_DEDUPE_WINDOW_MS * 2 + 1,
  });
  assert.deepEqual(
    dedupeState.visible.map((t) => t.id),
    ['first', 'third-after-window']
  );

  // Different type within window -> does not dedupe
  dedupeState = enqueueToast(dedupeState, {
    id: 'fourth-diff-type',
    msg: 'Stok diperbarui',
    type: 'warning',
    now: baseTime + TOAST_DEDUPE_WINDOW_MS * 2 + 100,
  });
  assert.deepEqual(
    dedupeState.visible.map((t) => t.id),
    ['first', 'third-after-window', 'fourth-diff-type']
  );

  // dismissToast removes only the matching ID
  const afterDismiss = dismissToast(dedupeState, 'third-after-window');
  assert.deepEqual(
    afterDismiss.visible.map((t) => t.id),
    ['first', 'fourth-diff-type']
  );

  const unchanged = dismissToast(afterDismiss, 'non-existent');
  assert.equal(unchanged, afterDismiss);
});

test('deferOrEnqueueToast defers during open modals, respects MAX_DEFERRED_TOASTS, and flushes cleanly', () => {
  let state = createInitialToastState();

  // Enqueued while modal closed goes straight to visible
  state = deferOrEnqueueToast(
    state,
    { id: 'vis-1', msg: 'Terbuka', type: 'info', now: 1000 },
    false
  );
  assert.equal(state.visible.length, 1);
  assert.equal(state.deferred.length, 0);

  // Enqueued while modal open goes to deferred (capped at MAX_DEFERRED_TOASTS)
  for (let i = 1; i <= MAX_DEFERRED_TOASTS + 2; i += 1) {
    state = deferOrEnqueueToast(
      state,
      { id: `def-${i}`, msg: `Deferred ${i}`, type: 'success', now: 5000 + i * 2000 },
      true
    );
  }

  assert.deepEqual(
    state.visible.map((t) => t.id),
    ['vis-1']
  );
  assert.equal(state.deferred.length, MAX_DEFERRED_TOASTS);
  assert.deepEqual(
    state.deferred.map((t) => t.id),
    ['def-3', 'def-4', 'def-5', 'def-6', 'def-7', 'def-8', 'def-9', 'def-10']
  );

  // Dismissing a deferred toast removes only that ID
  state = dismissToast(state, 'def-5');
  assert.equal(state.deferred.some((t) => t.id === 'def-5'), false);
  assert.equal(state.deferred.length, MAX_DEFERRED_TOASTS - 1);

  // Flushing moves deferred toasts into visible (respecting MAX_VISIBLE_TOASTS) and clears deferred
  const { nextState, flushed } = flushDeferredToasts(state);
  assert.equal(nextState.deferred.length, 0);
  assert.equal(flushed.length, MAX_DEFERRED_TOASTS - 1);
  assert.deepEqual(
    nextState.visible.map((t) => t.id),
    ['def-7', 'def-8', 'def-9', 'def-10']
  );

  // Flushing when deferred is empty is a no-op
  const secondFlush = flushDeferredToasts(nextState);
  assert.equal(secondFlush.nextState, nextState);
  assert.deepEqual(secondFlush.flushed, []);
});

test('buildAriaAnnouncement returns visible text only and appends action hint only when hasCustomActions is true', () => {
  assert.equal(buildAriaAnnouncement('Transaksi tersimpan'), 'Transaksi tersimpan');
  assert.equal(buildAriaAnnouncement('  Transaksi tersimpan  ', false), 'Transaksi tersimpan');
  assert.equal(buildAriaAnnouncement('Shift ditutup', true), 'Shift ditutup. Tindakan tersedia');
  assert.equal(buildAriaAnnouncement('   ', true), '');
  assert.equal(buildAriaAnnouncement('', false), '');
});

test('toastQueue handles persistent duration overrides, deferred dedupe, flush tail dedupe, and non-consecutive repeats', () => {
  // Explicit null duration overrides auto-dismiss for success/info
  const persistentSuccess = enqueueToast(createInitialToastState(), {
    id: 'persist-success',
    msg: 'Simpan permanen',
    type: 'success',
    durationMs: null,
    now: 1000,
  });
  assert.equal(persistentSuccess.visible[0].durationMs, null);

  // Non-consecutive identical toast within dedupe window is NOT collapsed
  let nonConsecutive = enqueueToast(createInitialToastState(), {
    id: 'a1',
    msg: 'Item A',
    type: 'info',
    now: 1000,
  });
  nonConsecutive = enqueueToast(nonConsecutive, {
    id: 'b1',
    msg: 'Item B',
    type: 'info',
    now: 1100,
  });
  nonConsecutive = enqueueToast(nonConsecutive, {
    id: 'a2',
    msg: 'Item A',
    type: 'info',
    now: 1200,
  });
  assert.deepEqual(
    nonConsecutive.visible.map((t) => t.id),
    ['a1', 'b1', 'a2']
  );

  // Dedupe boundary: exact TOAST_DEDUPE_WINDOW_MS deduplicates, +1ms enqueues new item
  let boundary = enqueueToast(createInitialToastState(), {
    id: 'edge-1',
    msg: 'Koneksi pulih',
    type: 'success',
    now: 5000,
  });
  boundary = enqueueToast(boundary, {
    id: 'edge-dup',
    msg: 'Koneksi pulih',
    type: 'success',
    now: 5000 + TOAST_DEDUPE_WINDOW_MS,
  });
  assert.deepEqual(
    boundary.visible.map((t) => t.id),
    ['edge-1']
  );
  boundary = enqueueToast(boundary, {
    id: 'edge-2',
    msg: 'Koneksi pulih',
    type: 'success',
    now: 5000 + TOAST_DEDUPE_WINDOW_MS * 2 + 1,
  });
  assert.deepEqual(
    boundary.visible.map((t) => t.id),
    ['edge-1', 'edge-2']
  );

  // Deferred dedupe while modal is open & flush tail dedupe against visible stack
  let modalState = enqueueToast(createInitialToastState(), {
    id: 'vis-tail',
    msg: 'Stok sinkron',
    type: 'info',
    now: 10000,
  });
  modalState = deferOrEnqueueToast(
    modalState,
    { id: 'def-dup-1', msg: 'Stok sinkron', type: 'info', now: 10500 },
    true
  );
  modalState = deferOrEnqueueToast(
    modalState,
    { id: 'def-dup-2', msg: '  Stok sinkron  ', type: 'info', durationMs: 7000, now: 10900 },
    true
  );
  assert.equal(modalState.deferred.length, 1);
  assert.equal(modalState.deferred[0].id, 'def-dup-1');
  assert.equal(modalState.deferred[0].durationMs, 7000);

  const flushedDup = flushDeferredToasts(modalState);
  assert.equal(flushedDup.flushed.length, 0);
  assert.equal(flushedDup.nextState.deferred.length, 0);
  assert.equal(flushedDup.nextState.visible.length, 1);
  assert.equal(flushedDup.nextState.visible[0].id, 'vis-tail');
  assert.equal(flushedDup.nextState.visible[0].durationMs, 7000);
});
