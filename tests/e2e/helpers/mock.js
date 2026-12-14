/**
 * E2E テスト用 Reddit API モックデータとルートセットアップ
 */

// ─── モックデータ生成 ─────────────────────────────────────────────────────────

/**
 * コメントアイテムを生成する
 * @param {string} id - アイテムID (例: 'abc123')
 * @param {object} opts
 */
function mockComment(id, opts = {}) {
  const daysAgo = opts.daysAgo ?? 1;
  return {
    kind: 't1',
    data: {
      name: `t1_${id}`,
      body: opts.body ?? `Test comment ${id}`,
      subreddit: opts.subreddit ?? 'testsubreddit',
      created_utc: Math.floor(Date.now() / 1_000) - daysAgo * 86_400,
      is_self: false,
    },
  };
}

/**
 * テキスト投稿（self post）アイテムを生成する
 */
function mockSelfPost(id, opts = {}) {
  const daysAgo = opts.daysAgo ?? 1;
  return {
    kind: 't3',
    data: {
      name: `t3_${id}`,
      title: opts.title ?? `Test Post ${id}`,
      selftext: opts.selftext ?? `Post body ${id}`,
      subreddit: opts.subreddit ?? 'testsubreddit',
      created_utc: Math.floor(Date.now() / 1_000) - daysAgo * 86_400,
      is_self: true,
    },
  };
}

/**
 * Reddit Listing レスポンスを生成する
 */
function mockListing(items, after = null) {
  return {
    kind: 'Listing',
    data: { after, children: items },
  };
}

/**
 * 空のリスト（アイテムなし）
 */
const EMPTY_LISTING = mockListing([]);

/**
 * me.json レスポンス（ログイン済み）
 */
const ME_LOGGED_IN = {
  data: { name: 'testuser', modhash: 'testhash123456' },
};

/**
 * me.json レスポンス（未ログイン）
 */
const ME_LOGGED_OUT = {};

// ─── Playwright ルートセットアップ ───────────────────────────────────────────

/**
 * Reddit API のルートを一括でモック設定する
 *
 * @param {import('@playwright/test').BrowserContext} context
 * @param {object} options
 * @param {object[]} options.comments    - コメント一覧 (デフォルト: 3件)
 * @param {object[]} options.posts       - 投稿一覧 (デフォルト: 空)
 * @param {boolean}  options.loggedIn    - ログイン状態 (デフォルト: true)
 * @param {boolean}  options.deleteFails - 削除APIを失敗させる (デフォルト: false)
 * @param {number}   options.deleteStatus - 削除APIのステータスコード (デフォルト: 200)
 */
async function setupRedditMocks(context, options = {}) {
  const {
    comments = [mockComment('c001'), mockComment('c002'), mockComment('c003')],
    posts = [],
    loggedIn = true,
    deleteStatus = 200,
    editStatus = 200,
  } = options;

  // me.json — 認証情報
  await context.route('**/api/me.json', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(loggedIn ? ME_LOGGED_IN : ME_LOGGED_OUT),
    })
  );

  // コメント一覧
  await context.route('**/user/testuser/comments.json**', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(mockListing(comments)),
    })
  );

  // 投稿一覧
  await context.route('**/user/testuser/submitted.json**', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(mockListing(posts)),
    })
  );

  // 削除 API
  await context.route('**/api/del', route =>
    route.fulfill({
      status: deleteStatus,
      contentType: 'application/json',
      body: JSON.stringify({ json: { errors: [] } }),
    })
  );

  // 上書き API
  await context.route('**/api/editusertext', route =>
    route.fulfill({
      status: editStatus,
      contentType: 'application/json',
      body: JSON.stringify({ json: { errors: [] } }),
    })
  );
}

/**
 * license-api（Stripe 版ライセンス）のレスポンスを作る
 */
function licenseBody(action, { valid = true, product = 'redditsweep' } = {}) {
  const ok = {
    error: null,
    license_key: { key: 'RSWEEP-TEST', status: 'active', activation_limit: 3, activation_usage: 1, created_at: null, expires_at: null },
    instance: { id: 'inst-e2e', name: 'redditsweep-e2e', created_at: new Date().toISOString() },
    meta: { product, product_name: 'RedditSweep', plan: 'pro', type: 'lifetime', customer_email: null, source: 'stripe' },
  };
  if (action === 'deactivate') return { deactivated: true, error: null };
  if (!valid) {
    return action === 'activate'
      ? { activated: false, error: 'license_key_not_found', license_key: null, instance: null, meta: null }
      : { valid: false, error: 'license_key_not_found', license_key: null, instance: null, meta: null };
  }
  return action === 'activate' ? { activated: true, ...ok } : { valid: true, ...ok };
}

/**
 * license-api（sandbox / 本番）のライセンス API をモック設定する
 * 通信は Service Worker / popup から行われるため、context 単位でルーティングする。
 */
async function setupLicenseMocks(context, { valid = true, product = 'redditsweep' } = {}) {
  await context.route(/license-api(-sandbox)?\.m-masaki-sm\.workers\.dev\/v1\/licenses\/(activate|validate|deactivate)/, route => {
    const action = route.request().url().split('/').pop();
    route.fulfill({
      status: valid || action === 'deactivate' ? 200 : 404,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify(licenseBody(action, { valid, product })),
    });
  });
}

/**
 * Pro 状態（license_v2）を直接保存する。last_success_at を今にして 24h 再検証を走らせない
 */
function proLicenseState(key = 'RSWEEP-TEST') {
  const now = Date.now();
  return {
    license_v2: {
      key, instance_id: 'inst-e2e', valid: true, checked_at: now, last_success_at: now,
      plan: 'pro', type: 'lifetime', status: 'active', error: null, migration: null,
    },
  };
}

/**
 * chrome.storage.local を Extension Service Worker 経由でセットする
 */
async function setExtensionStorage(context, data) {
  const workers = context.serviceWorkers();
  let worker = workers[0];

  if (!worker) {
    worker = await context.waitForEvent('serviceworker', { timeout: 5_000 }).catch(() => null);
  }

  if (worker) {
    await worker.evaluate((d) => chrome.storage.local.set(d), data);
  }
}

/**
 * ライセンスの保存値（新形式 license_v2 と LS 時代の旧キー）を消して Free に戻す
 */
async function resetLicenseStorage(context) {
  const workers = context.serviceWorkers();
  let worker = workers[0];
  if (!worker) {
    worker = await context.waitForEvent('serviceworker', { timeout: 5_000 }).catch(() => null);
  }
  if (worker) {
    await worker.evaluate(() => chrome.storage.local.remove(['license_v2', 'licenseKey', 'isPro', 'instanceId']));
  }
}

/**
 * chrome.storage.local の値を取得する
 */
async function getExtensionStorage(context, keys) {
  const workers = context.serviceWorkers();
  let worker = workers[0];

  if (!worker) {
    worker = await context.waitForEvent('serviceworker', { timeout: 5_000 }).catch(() => null);
  }

  if (!worker) return null;

  return worker.evaluate(
    (k) => new Promise(resolve => chrome.storage.local.get(k, resolve)),
    keys
  );
}

module.exports = {
  mockComment,
  mockSelfPost,
  mockListing,
  EMPTY_LISTING,
  ME_LOGGED_IN,
  ME_LOGGED_OUT,
  setupRedditMocks,
  setupLicenseMocks,
  proLicenseState,
  setExtensionStorage,
  getExtensionStorage,
  resetLicenseStorage,
};
