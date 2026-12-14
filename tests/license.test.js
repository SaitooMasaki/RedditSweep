'use strict';

// ライセンス処理（licensing/）の単体テスト
// chrome.storage.local と fetch をモックし、通常スクリプトを vm で読み込む。
//   node --test tests/license.test.js

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const SCRIPTS = [
  'logger.js',
  'licensing/license-client.classic.js',
  'licensing/license-config.js',
  'licensing/license.js'
];
const DAY = 24 * 60 * 60 * 1000;

function createArea(initial) {
  const data = structuredClone(initial || {});
  return {
    data,
    async get(keys) {
      const ks = Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys || data);
      const out = {};
      for (const k of ks) if (k in data) out[k] = structuredClone(data[k]);
      return out;
    },
    async set(items) {
      Object.assign(data, structuredClone(items));
    },
    async remove(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete data[k];
    }
  };
}

/** モック付きの実行環境を作る。apiHandler(action, params) が { status, body } か 'network' を返す */
function createEnv(local = {}, apiHandler = () => 'network') {
  const localArea = createArea(local);
  const calls = [];

  async function fetchImpl(url, opts) {
    const action = url.split('/').pop();
    const params = JSON.parse(opts.body);
    calls.push({ url, action, params });
    const result = await apiHandler(action, params);
    if (result === 'network') throw new Error('network down');
    return { status: result.status || 200, json: async () => result.body };
  }

  const context = vm.createContext({
    chrome: { storage: { local: localArea, onChanged: { addListener() {}, removeListener() {} } } },
    fetch: fetchImpl,
    crypto: globalThis.crypto,
    console: { info() {}, warn() {}, error() {} },
    AbortController,
    setTimeout,
    clearTimeout
  });
  context.globalThis = context;
  for (const file of SCRIPTS) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), context, { filename: file });
  }
  return { context, local: localArea.data, calls, license: context.RedditSweepLicense };
}

function okBody(product = 'redditsweep', extra = {}) {
  return {
    activated: true,
    valid: true,
    license_key: { status: 'active', key: 'K', expires_at: null },
    instance: { id: 'inst-1' },
    meta: { product, plan: 'pro', type: 'lifetime' },
    ...extra
  };
}

// ライセンスとは関係ない保存値（移行で消えてはいけない）
const OTHER = { dailyUsed: 12, dailyDate: '2026-12-13', savedSession: { queue: [{ id: 't1_a' }], queueIdx: 0 } };

test('config は redditsweep / license-api の接続先を持つ', () => {
  const { context } = createEnv();
  const cfg = context.REDDITSWEEP_LICENSE_CONFIG;
  assert.equal(cfg.product, 'redditsweep');
  assert.equal(cfg.instancePrefix, 'redditsweep');
  assert.equal(cfg.portalUrl, '');
  assert.match(cfg.apiBase, /^https:\/\/license-api(-sandbox)?\.m-masaki-sm\.workers\.dev$/);
  assert.ok(cfg.env === 'sandbox' || cfg.env === 'production');
});

test('本番設定なら決済リンクは Stripe の本番 URL', () => {
  const { context } = createEnv();
  const cfg = context.REDDITSWEEP_LICENSE_CONFIG;
  if (cfg.env !== 'production') return;
  assert.match(cfg.checkoutUrls.pro, /^https:\/\/buy\.stripe\.com\/(?!test_)/);
  assert.equal(cfg.apiBase, 'https://license-api.m-masaki-sm.workers.dev');
});

test('キーなし → Free、通信しない', async () => {
  const env = createEnv({ ...OTHER }, () => assert.fail('通信してはいけない'));
  const status = await env.license.revalidateIfNeeded(true);
  assert.equal(status.isPro, false);
  assert.equal(env.calls.length, 0);
});

test('local に保存された旧 LS キーを自動移行し、旧キーだけ消す（無料枠・中断中のセッションは残す）', async () => {
  const env = createEnv({ licenseKey: ' LS-OLD-KEY ', isPro: true, instanceId: 'local-uuid', ...OTHER }, (action) => {
    assert.equal(action, 'activate');
    return { body: okBody() };
  });
  const status = await env.license.revalidateIfNeeded(false);
  assert.equal(status.isPro, true);
  assert.equal(env.calls[0].params.license_key, 'LS-OLD-KEY');
  assert.match(env.calls[0].params.instance_name, /^redditsweep-/);
  assert.equal(env.local.licenseKey, undefined);
  assert.equal(env.local.isPro, undefined);
  assert.equal(env.local.instanceId, undefined);
  assert.equal(env.local.dailyUsed, OTHER.dailyUsed);
  assert.deepEqual(env.local.savedSession, OTHER.savedSession);
  assert.equal(env.local.license_v2.instance_id, 'inst-1');
  assert.equal((await env.license.getLicenseInfo()).reason, 'valid');
});

test('旧キーの移行に失敗しても 2027-03-31 までは Pro を維持し、旧キーは残す', async () => {
  const env = createEnv({ licenseKey: 'LS-OLD-KEY', isPro: true }, () => 'network');
  const status = await env.license.revalidateIfNeeded(false);
  assert.equal(status.isPro, true);
  assert.equal(status.reason, 'legacy_migration_pending');
  assert.equal(env.local.licenseKey, 'LS-OLD-KEY');
  const computeStatus = env.context.LicenseClient.computeStatus;
  assert.equal(computeStatus(env.local.license_v2, Date.parse('2027-03-31T12:00:00Z')).isPro, true);
  assert.equal(computeStatus(env.local.license_v2, Date.parse('2027-04-01T00:00:01Z')).isPro, false);
});

test('移行失敗のあと、次回の再検証で移行が完了する', async () => {
  let online = false;
  const env = createEnv({ licenseKey: 'LS-OLD-KEY', isPro: true }, () => (online ? { body: okBody() } : 'network'));
  assert.equal((await env.license.revalidateIfNeeded(false)).reason, 'legacy_migration_pending');
  online = true;
  const status = await env.license.revalidateIfNeeded(false);
  assert.equal(status.reason, 'valid');
  assert.equal(env.local.licenseKey, undefined);
});

test('isPro が true でない旧キーは、移行に失敗したら Free', async () => {
  const env = createEnv({ licenseKey: 'LS-OLD-KEY' }, () => ({
    status: 404,
    body: { activated: false, error: 'license_key_not_found' }
  }));
  const status = await env.license.revalidateIfNeeded(false);
  assert.equal(status.isPro, false);
});

test('別商品のキーは拒否し、消費した instance を解除する', async () => {
  const env = createEnv({}, (action) => {
    if (action === 'activate') return { body: okBody('aiprompter') };
    if (action === 'deactivate') return { body: { deactivated: true } };
    return assert.fail(`想定外: ${action}`);
  });
  const result = await env.license.activate('AIPRM-XXXX');
  assert.equal(result.activated, false);
  assert.match(result.error, /different product/);
  assert.deepEqual(env.calls.map((c) => c.action), ['activate', 'deactivate']);
  assert.equal((await env.license.getStatus()).isPro, false);
});

test('旧版が保存していた instanceId（拡張が作った UUID）は LS の instance ではないので validate に使わない', async () => {
  const env = createEnv({ licenseKey: 'LS-OLD-KEY', isPro: true, instanceId: 'local-uuid' }, (action) => {
    assert.equal(action, 'activate');
    return { body: okBody() };
  });
  await env.license.revalidateIfNeeded(false);
  assert.deepEqual(env.calls.map((c) => c.action), ['activate']);
});

test('旧版の isPro=true だけが残っていてもキーがなければ Free（保存値の書き換えで Pro にならない）', async () => {
  const env = createEnv({ isPro: true }, () => assert.fail('通信してはいけない'));
  const status = await env.license.revalidateIfNeeded(false);
  assert.equal(status.isPro, false);
});

test('activated:false のキーは validate に切り替えず拒否する（台数上限を超えて Pro にならない）', async () => {
  const env = createEnv({}, (action) => {
    assert.equal(action, 'activate');
    return { status: 400, body: { activated: false, error: 'This license key has reached the activation limit.' } };
  });
  const result = await env.license.activate('RSWEEP-FULL');
  assert.equal(result.activated, false);
  assert.match(result.error, /activation limit/);
  assert.deepEqual(env.calls.map((c) => c.action), ['activate']);
  assert.equal((await env.license.getStatus()).isPro, false);
});

test('決済リンクが REPLACE_ のままなら購入 URL は空', () => {
  const { context, license } = createEnv();
  const url = context.REDDITSWEEP_LICENSE_CONFIG.checkoutUrls.pro;
  if (/^https:\/\//.test(url)) assert.equal(license.getCheckoutUrl('pro'), url);
  else assert.equal(license.getCheckoutUrl('pro'), '');
});

test('買い切り: activate → Pro、返金（valid:false / disabled）で即 Free', async () => {
  let refunded = false;
  const env = createEnv({}, (action) => {
    if (action === 'activate') return { body: okBody() };
    if (action === 'validate') {
      return refunded
        ? { body: { valid: false, error: 'This license key has been disabled.', license_key: { status: 'disabled' }, meta: { product: 'redditsweep', type: 'lifetime' } } }
        : { body: okBody() };
    }
    return assert.fail(`想定外: ${action}`);
  });
  const act = await env.license.activate('RSWEEP-AAAA-BBBB-CCCC-DDDD');
  assert.equal(act.activated, true);
  assert.equal((await env.license.getStatus()).isPro, true);
  refunded = true;
  const status = await env.license.revalidateIfNeeded(true);
  assert.equal(status.isPro, false);
  const info = await env.license.getLicenseInfo();
  assert.equal(info.reason, 'invalid');
  assert.equal(info.keyStatus, 'disabled');
  assert.equal(info.licenseKey, 'RSWEEP-AAAA-BBBB-CCCC-DDDD');
});

test('24 時間以内は再検証しない', async () => {
  const env = createEnv({}, (action) => (action === 'activate' ? { body: okBody() } : assert.fail(`想定外: ${action}`)));
  await env.license.activate('RSWEEP-AAAA');
  const status = await env.license.revalidateIfNeeded(false);
  assert.equal(status.isPro, true);
  assert.equal(env.calls.length, 1);
});

test('通信失敗は 7 日以内なら Pro 維持、超えたら Free', async () => {
  const env = createEnv({}, () => ({ body: okBody() }));
  await env.license.activate('RSWEEP-AAAA');
  const state = env.local.license_v2;
  const computeStatus = env.context.LicenseClient.computeStatus;
  assert.equal(computeStatus(state, state.last_success_at + 6 * DAY).isPro, true);
  assert.equal(computeStatus(state, state.last_success_at + 8 * DAY).isPro, false);
});

test('deactivate で状態が消え、Free に戻る', async () => {
  const env = createEnv({}, (action) => ({ body: action === 'deactivate' ? { deactivated: true } : okBody() }));
  await env.license.activate('RSWEEP-AAAA');
  const result = await env.license.deactivate();
  assert.equal(result.deactivated, true);
  assert.equal(env.local.license_v2, undefined);
  assert.equal((await env.license.getStatus()).isPro, false);
});

test('validate で別商品のキーと判明したら即 Free', async () => {
  let other = false;
  const env = createEnv({}, (action) => {
    if (action === 'activate') return { body: okBody() };
    return { body: other ? okBody('aiprompter') : okBody() };
  });
  await env.license.activate('RSWEEP-AAAA');
  other = true;
  const status = await env.license.revalidateIfNeeded(true);
  assert.equal(status.isPro, false);
  assert.match((await env.license.getLicenseInfo()).error, /different product/);
});

test('価格表示は USD $4.99 買い切り', () => {
  const { license } = createEnv();
  assert.equal(license.getPriceLabel(), '$4.99 one-time');
});

test('content script は license-api と通信しない（Service Worker に再検証を頼む）', () => {
  const content = fs.readFileSync(path.join(ROOT, 'content.js'), 'utf8');
  // Reddit の API には fetch するが、license-api には通信しない
  assert.ok(!/workers\.dev|apiBase/.test(content));
  assert.ok(!/\.(activate|validate|revalidateIfNeeded)\(/.test(content));
  assert.ok(content.includes('RS_LICENSE_REVALIDATE'));
  assert.ok(content.includes('RS_LICENSE_ACTIVATE'));
  assert.ok(!/lemonsqueezy|validateLicense|data\.isPro/i.test(content));
  const popup = fs.readFileSync(path.join(ROOT, 'popup.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'popup.html'), 'utf8');
  assert.ok(!/lemonsqueezy|validateLicense|deactivateLicense/i.test(popup));
});

test('manifest の content_scripts と background が licensing を読み込む', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.content_scripts[0].js, ['logger.js', ...SCRIPTS.slice(1), 'content.js']);
  const bg = fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8');
  for (const file of SCRIPTS) assert.ok(bg.includes(`'${file}'`), file);
});

test('manifest に Lemon Squeezy の権限が残っていない', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  assert.ok(!JSON.stringify(manifest).includes('lemonsqueezy'));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.version, manifest.version);
});

// ─── Service Worker（background.js）の実コード ──────────────────────────────

/** background.js を importScripts 付きで読み込み、onMessage のリスナーを取り出す */
function loadBackground(local = {}, apiHandler = () => 'network') {
  const env = createEnv(local, apiHandler);
  const listeners = { message: [], installed: [], startup: [], alarm: [] };
  const on = (name) => ({ addListener: (fn) => listeners[name].push(fn) });
  env.context.chrome.runtime = { onMessage: on('message'), onInstalled: on('installed'), onStartup: on('startup') };
  env.context.chrome.alarms = { clear: (_n, cb) => cb && cb(), create() {}, onAlarm: on('alarm') };
  env.context.importScripts = () => {}; // licensing は createEnv で読み込み済み
  const bg = fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8');
  vm.runInContext(bg, env.context, { filename: 'background.js' });
  const send = (msg) => new Promise((resolve) => {
    const async = listeners.message[0](msg, {}, resolve);
    if (!async) resolve(undefined);
  });
  return { ...env, listeners, send };
}

test('Service Worker: RS_LICENSE_ACTIVATE で有効化し、結果を返す', async () => {
  const bg = loadBackground({}, (action) => (action === 'activate' ? { body: okBody() } : assert.fail(action)));
  const result = await bg.send({ type: 'RS_LICENSE_ACTIVATE', key: 'RSWEEP-AAAA' });
  assert.equal(result.activated, true);
  assert.equal(bg.local.license_v2.key, 'RSWEEP-AAAA');
});

test('Service Worker: RS_LICENSE_ACTIVATE で別商品のキーは拒否', async () => {
  const bg = loadBackground({}, (action) => ({ body: action === 'activate' ? okBody('amazonsweep') : { deactivated: true } }));
  const result = await bg.send({ type: 'RS_LICENSE_ACTIVATE', key: 'ASWEEP-AAAA' });
  assert.equal(result.activated, false);
  assert.match(result.error, /different product/);
});

test('Service Worker: 同時の RS_LICENSE_REVALIDATE は 1 本にまとめる（旧キー移行で台数を余計に使わない）', async () => {
  const bg = loadBackground({ licenseKey: 'LS-OLD-KEY', isPro: true }, () => ({ body: okBody() }));
  const [a, b] = await Promise.all([
    bg.send({ type: 'RS_LICENSE_REVALIDATE' }),
    bg.send({ type: 'RS_LICENSE_REVALIDATE' })
  ]);
  assert.equal(a.status.isPro, true);
  assert.equal(b.status.isPro, true);
  assert.equal(bg.calls.filter((c) => c.action === 'activate').length, 1);
});

test('Service Worker: 関係ないメッセージには応答しない', async () => {
  const bg = loadBackground();
  assert.equal(await bg.send({ action: 'getStatus' }), undefined);
});
