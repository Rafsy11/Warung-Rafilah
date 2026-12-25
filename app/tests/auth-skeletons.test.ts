import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const APP_ROOT = path.resolve(import.meta.dirname, '..');

async function readAppFile(relativePath: string): Promise<string> {
  return readFile(path.join(APP_ROOT, relativePath), 'utf8');
}

test('route-specific auth loading.tsx files exist and map to matching skeletons', async () => {
  const routes: Array<[string, string]> = [
    ['app/(auth)/login/loading.tsx', 'LoginSkeleton'],
    ['app/(auth)/signup/loading.tsx', 'SignupSkeleton'],
    ['app/(auth)/forgot-password/loading.tsx', 'ForgotPasswordSkeleton'],
    ['app/(auth)/reset-password/loading.tsx', 'ResetPasswordSkeleton'],
    ['app/(auth)/loading.tsx', 'AuthGroupFallbackSkeleton'],
  ];

  for (const [file, symbol] of routes) {
    const content = await readAppFile(file);
    assert.match(content, new RegExp(`<${symbol}\\s*/>`), `${file} must render <${symbol} />`);
  }
});

test('AuthSkeletons avoids h1/input elements and mirrors signup/login geometry', async () => {
  const source = await readAppFile('components/auth/AuthSkeletons.tsx');
  const codeOnly = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

  assert.doesNotMatch(codeOnly, /<h1[\s>]/, 'Skeleton must not render <h1> (hijacks next-route-announcer)');
  assert.doesNotMatch(codeOnly, /<input[\s>]/, 'Skeleton must not render <input> (triggers DevTools form warnings)');

  const signupStart = source.indexOf('export function SignupSkeleton()');
  const loginStart = source.indexOf('export function LoginSkeleton()');
  const forgotStart = source.indexOf('export function ForgotPasswordSkeleton()');
  assert.ok(signupStart >= 0 && loginStart > signupStart && forgotStart > loginStart);

  const signupBlock = source.slice(signupStart, loginStart);
  assert.match(signupBlock, /auth-form-stage--signup/);
  assert.match(signupBlock, /signup-form-inner/);
  assert.match(signupBlock, /sm:grid-cols-2/);
  assert.match(signupBlock, /h-10/);
  assert.match(signupBlock, /min-h-\[44px\]/);

  const loginBlock = source.slice(loginStart, forgotStart);
  assert.match(loginBlock, /auth-form-stage--login/);
  assert.match(loginBlock, /h-12/);
  assert.match(loginBlock, /auth-skeleton-remember/);
  assert.match(loginBlock, /auth-skeleton-link/);
});

test('AuthSplitShell mounts a persistent polite status live region outside children', async () => {
  const shell = await readAppFile('components/auth/AuthSplitShell.tsx');
  assert.match(shell, /role="status"/);
  assert.match(shell, /aria-live="polite"/);
  assert.match(shell, /useAuthLoadingAnnouncer/);
  assert.match(shell, /resolveAuthRouteSegment/);
  assert.match(shell, /pendingRoute/);
  assert.match(shell, /onClickCapture=/);
  assert.match(shell, /\\u00A0/);

  const effect = await readAppFile('components/auth/AuthLoadingStatusEffect.tsx');
  assert.match(effect, /announceLoading\(message\)/);
  assert.match(effect, /clearLoading\(\)/);
});

test('links back to /login opt into prefetch={true} for symmetric production transitions', async () => {
  const signup = await readAppFile('components/auth/SignupFormView.tsx');
  const forgot = await readAppFile('components/auth/ForgotPasswordFormView.tsx');
  const reset = await readAppFile('components/auth/ResetPasswordFormView.tsx');

  assert.match(signup, /href="\/login"[\s\S]{0,80}prefetch=\{true\}/);
  assert.match(forgot, /href="\/login"[\s\S]{0,80}prefetch=\{true\}/);
  const resetMatches = reset.match(/href="\/login"[\s\S]{0,80}prefetch=\{true\}/g) ?? [];
  assert.equal(resetMatches.length, 2, 'ResetPasswordFormView must prefetch both /login links');
  assert.match(reset, /<Suspense fallback=\{<ResetPasswordSkeleton \/>\}>/);
});

test('globals.css implements proportional cap/lh shape() skeleton with anti-flicker and forced-colors', async () => {
  const css = await readAppFile('app/globals.css');
  assert.match(css, /--bar-height:\s*1\.25cap/);
  assert.match(css, /clip-path:\s*shape\(/);
  assert.match(css, /@supports not \(clip-path:\s*shape\(/);
  assert.match(css, /@keyframes auth-skeleton-reveal/);
  assert.match(css, /animation:\s*auth-skeleton-reveal\s+120ms\s+ease-out\s+100ms\s+both/);
  assert.match(css, /\.auth-skeleton-control--field/);
  assert.match(css, /min-block-size:\s*var\(--target-size\)/);
  assert.match(css, /@media \(forced-colors: active\)/);
});
