import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const host = 'ep-offline-production.c-3.ap-southeast-1.aws.neon.tech';
const base = `postgresql://commercehub_app_runtime:synthetic%3Apri%40vate@${host}/commercehub_production`;
const script = fileURLToPath(new URL('./repair-runtime-url-options.ps1', import.meta.url));
function run(query, apply, expected, patch = {}) {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `
    $ErrorActionPreference = 'Stop'
    $initialUrl = $env:DATABASE_URL
    $initialSecret = $env:BETTER_AUTH_SECRET
    & $env:RUNTIME_REPAIR_TEST_SCRIPT ${apply ? '-Apply' : ''}
    if ($env:DATABASE_URL -cne ${apply ? '$env:RUNTIME_REPAIR_TEST_EXPECTED' : '$initialUrl'}) { throw 'Unexpected URL mutation' }
    if ($env:BETTER_AUTH_SECRET -cne $initialSecret) { throw 'Auth secret changed' }
  `], { env: { ...process.env, DATABASE_URL: base + query, COMMERCEHUB_PRODUCTION_DATABASE_HOST: host, BETTER_AUTH_SECRET: 'synthetic-preserved-auth-secret-1234567890', RUNTIME_REPAIR_TEST_SCRIPT: script, RUNTIME_REPAIR_TEST_EXPECTED: expected ?? '', ...patch }, encoding: 'utf8', windowsHide: true, timeout: 60000 });
  for (const privateValue of ['synthetic%3Apri%40vate', 'synthetic-preserved-auth-secret', host]) assert(!`${result.stdout}${result.stderr}`.includes(privateValue));
  return result;
}

test('URL repair dry run reports counts only and preserves environment', { skip: process.platform !== 'win32' }, () => {
  const result = run('?sslmode=verify-full&schema=public&application_name=synthetic-private', false);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.applied, false);
  assert.equal(report.removedUnapprovedOptionCount, 2);
  assert.equal(report.databaseConnected, false);
});

test('explicit repair preserves encoded credentials, target, approved values and existing auth secret', { skip: process.platform !== 'win32' }, () => {
  const query = '?sslmode=verify-full&schema=public&sslmode=require&channel_binding=require&channel_binding=require&connect_timeout=10';
  const expected = base + '?sslmode=verify-full&channel_binding=require&connect_timeout=10';
  const result = run(query, true, expected);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.applied, true);
  assert.deepEqual(report.removedDuplicateApprovedOptions, ['sslmode', 'channel_binding']);
  assert.equal(report.certificateVerification, 'verify-full');
  assert.equal(report.authSecretChanged, false);
});

test('conflicting non-TLS duplicates, wrong roles/pins and initially unverified TLS stop without repair', { skip: process.platform !== 'win32' }, () => {
  for (const [query, patch] of [
    ['?sslmode=verify-full&connect_timeout=10&connect_timeout=20', {}],
    ['?sslmode=verify-full&channel_binding=require&channel_binding=disable', {}],
    ['?sslmode=require&schema=public', {}],
    ['?sslmode=verify-full&schema=public', { COMMERCEHUB_PRODUCTION_DATABASE_HOST: 'ep-wrong.neon.tech' }],
    ['?sslmode=verify-full&schema=public', { DATABASE_URL: base.replace('commercehub_app_runtime', 'commercehub_schema_owner') + '?sslmode=verify-full&schema=public' }],
  ]) {
    const result = run(query, true, base + query, patch);
    assert.notEqual(result.status, 0);
  }
});
