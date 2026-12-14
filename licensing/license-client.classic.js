// 生成ファイル: license-api/client/license-client.js からコピー。直接編集しないこと。
(function () {
// 共通ライセンスクライアント（ES module・ビルド不要）
//
// 元ファイルは license-api/client/license-client.js。各拡張へは
//   npm run sync-client -- <拡張のフォルダ> [--classic]
// でコピーする（拡張側のファイルは直接編集しない）。
//
// Pro 判定のルール（全拡張共通）
// - キー入力 → activate → chrome.storage.local に保存 → 24 時間ごとに validate
// - 通信失敗: 最後の検証成功から 7 日以内なら Pro を維持、超えたら Free
// - valid:false が明示的に返ったら即 Free
// - meta.product（スラッグ）が自分の商品と一致しないキーは受け付けない
// - 旧形式（Lemon Squeezy 時代）のキーは初回起動時に裏で activate して移行する。
//   移行に失敗しても、移行期間中は前回の Pro 状態を維持する（再入力は求めない）

const DAY_MS = 24 * 60 * 60 * 1000;
const REVALIDATE_INTERVAL_MS = DAY_MS;
const OFFLINE_GRACE_MS = 7 * DAY_MS;
const LEGACY_MIGRATION_UNTIL = Date.parse('2027-03-31T23:59:59Z');
const STATE_STORAGE_KEY = 'license_v2';
const INSTALL_ID_STORAGE_KEY = 'license_install_id';
const REQUEST_TIMEOUT_MS = 10000;

/** 保存済みの状態から、今 Pro かどうかを決める（通信しない） */
function computeStatus(state, now = Date.now()) {
  if (!state || !state.key) return { isPro: false, plan: 'free', reason: 'no_key' };

  const migration = state.migration;
  if (migration && migration.pending && now <= LEGACY_MIGRATION_UNTIL) {
    return migration.was_pro
      ? { isPro: true, plan: migration.plan || 'pro', reason: 'legacy_migration_pending' }
      : { isPro: false, plan: 'free', reason: 'legacy_migration_pending' };
  }

  if (!state.valid) return { isPro: false, plan: 'free', reason: 'invalid' };
  if (!state.last_success_at || now - state.last_success_at > OFFLINE_GRACE_MS) {
    return { isPro: false, plan: 'free', reason: 'offline_too_long' };
  }
  return { isPro: true, plan: state.plan || 'pro', reason: 'valid' };
}

function createLicenseClient(config) {
  const {
    product,
    apiBase,
    checkoutUrls = {},
    portalUrl = '',
    instancePrefix = product,
    legacy = null
  } = config;
  if (!product || !apiBase) throw new Error('license-client: product and apiBase are required');

  const storage = config.storage || chrome.storage.local;
  const fetchImpl = config.fetchImpl || ((...args) => fetch(...args));
  const now = config.now || (() => Date.now());
  const base = apiBase.replace(/\/+$/, '');

  // ---------- 保存 ----------

  async function getState() {
    const data = await storage.get(STATE_STORAGE_KEY);
    return data[STATE_STORAGE_KEY] || null;
  }

  async function setState(state) {
    await storage.set({ [STATE_STORAGE_KEY]: state });
    return state;
  }

  async function clearState() {
    await storage.remove(STATE_STORAGE_KEY);
  }

  async function getInstanceName() {
    const data = await storage.get(INSTALL_ID_STORAGE_KEY);
    let id = data[INSTALL_ID_STORAGE_KEY];
    if (!id) {
      id = crypto.randomUUID();
      await storage.set({ [INSTALL_ID_STORAGE_KEY]: id });
    }
    return `${instancePrefix}-${id}`;
  }

  // ---------- 通信 ----------

  /**
   * API を呼ぶ。返り値は { network: true }（通信失敗・5xx・JSON でない）か { body }。
   * network のときは状態を Free に落とさない。
   */
  async function call(action, params) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;
    try {
      const res = await fetchImpl(`${base}/v1/licenses/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(params),
        signal: controller ? controller.signal : undefined
      });
      if (res.status >= 500) return { network: true, status: res.status };
      const body = await res.json();
      if (!body || typeof body !== 'object') return { network: true, status: res.status };
      return { body, status: res.status };
    } catch (err) {
      return { network: true, error: err && err.message ? err.message : String(err) };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function isOwnActiveKey(body) {
    return Boolean(
      body &&
        body.meta &&
        body.meta.product === product &&
        body.license_key &&
        body.license_key.status === 'active'
    );
  }

  function wrongProduct(body) {
    return Boolean(body && body.meta && body.meta.product && body.meta.product !== product);
  }

  function successState(key, body, previous) {
    const t = now();
    return {
      key,
      instance_id: (body.instance && body.instance.id) || (previous && previous.instance_id) || null,
      valid: true,
      checked_at: t,
      last_success_at: t,
      plan: (body.meta && body.meta.plan) || 'pro',
      type: (body.meta && body.meta.type) || null,
      status: body.license_key.status,
      error: null,
      migration: null
    };
  }

  async function tryDeactivate(key, instanceId) {
    if (!instanceId) return;
    await call('deactivate', { license_key: key, instance_id: instanceId });
  }

  // ---------- 公開 API ----------

  async function getStatus() {
    return computeStatus(await getState(), now());
  }

  /** キーを入力したときに呼ぶ */
  async function activate(rawKey) {
    const key = String(rawKey || '').trim();
    if (!key) return { activated: false, error: 'Enter a license key first.' };

    const result = await call('activate', { license_key: key, instance_name: await getInstanceName() });
    if (result.network) return { activated: false, error: 'Could not reach the license server. Please try again.' };

    const body = result.body;
    if (!body.activated) return { activated: false, error: body.error || 'Activation failed.' };
    if (wrongProduct(body) || !isOwnActiveKey(body)) {
      // 別の商品のキーで台数を消費したままにしない
      await tryDeactivate(key, body.instance && body.instance.id);
      return { activated: false, error: wrongProduct(body) ? 'This license key is for a different product.' : body.error || 'This license key is not active.' };
    }

    const state = await setState(successState(key, body, null));
    if (legacy && legacy.clear) await legacy.clear();
    return { activated: true, plan: state.plan, status: computeStatus(state, now()) };
  }

  /** 今すぐ検証する */
  async function validate() {
    let state = await getState();
    if (!state) {
      // まだ移行していない旧キーがあれば、ここで移行する
      await migrateLegacy();
      state = await getState();
    }
    if (!state || !state.key) return computeStatus(null, now());
    if (state.migration && state.migration.pending) {
      await migrateLegacy();
      return getStatus();
    }
    if (!state.instance_id) {
      // instance がない（古い移行途中など）→ 裏で activate する
      const result = await activate(state.key);
      if (!result.activated) {
        await setState({ ...state, checked_at: now(), error: result.error });
      }
      return getStatus();
    }

    const result = await call('validate', { license_key: state.key, instance_id: state.instance_id });
    if (result.network) {
      await setState({ ...state, checked_at: now() });
      return getStatus();
    }

    const body = result.body;
    if (body.valid === true && isOwnActiveKey(body)) {
      await setState(successState(state.key, body, state));
    } else {
      // 明示的に無効 → 即 Free（キーは残して、画面で状態を見られるようにする）
      await setState({
        ...state,
        valid: false,
        checked_at: now(),
        status: (body.license_key && body.license_key.status) || 'inactive',
        error: wrongProduct(body) ? 'This license key is for a different product.' : body.error || 'invalid'
      });
    }
    return getStatus();
  }

  /** 最後の検証から 24 時間たっていれば検証する。起動時・定期アラームから呼ぶ */
  async function revalidateIfNeeded(options = {}) {
    let state = await getState();
    if (!state) {
      await migrateLegacy();
      state = await getState();
    }
    if (!state || !state.key) return computeStatus(null, now());
    if (state.migration && state.migration.pending) {
      await migrateLegacy();
      return getStatus();
    }
    if (options.force || !state.checked_at || now() - state.checked_at >= REVALIDATE_INTERVAL_MS) {
      return validate();
    }
    return computeStatus(state, now());
  }

  /**
   * 旧形式のキーを新形式に移行する。
   * legacy.read() は { key, instanceId?, wasPro, plan? } か null を返す。
   */
  async function migrateLegacy() {
    if (!legacy || !legacy.read) return 'no_legacy_reader';
    let state = await getState();
    if (state && !(state.migration && state.migration.pending)) return 'not_needed';

    if (!state) {
      const old = await legacy.read();
      if (!old || !old.key) return 'no_legacy_key';
      state = await setState({
        key: String(old.key).trim(),
        instance_id: null,
        valid: false,
        checked_at: 0,
        last_success_at: 0,
        plan: old.plan || 'pro',
        type: null,
        status: null,
        error: null,
        migration: {
          pending: true,
          was_pro: Boolean(old.wasPro),
          plan: old.plan || 'pro',
          legacy_instance_id: old.instanceId || null,
          since: now()
        }
      });
    }

    // 旧 instance があれば、まずそのまま validate してみる（台数を余計に消費しない）
    const legacyInstanceId = state.migration.legacy_instance_id;
    if (legacyInstanceId) {
      const result = await call('validate', { license_key: state.key, instance_id: legacyInstanceId });
      if (!result.network && result.body.valid === true && isOwnActiveKey(result.body)) {
        await setState(successState(state.key, result.body, { instance_id: legacyInstanceId }));
        if (legacy.clear) await legacy.clear();
        return 'migrated';
      }
    }

    const result = await call('activate', { license_key: state.key, instance_name: await getInstanceName() });
    if (!result.network && result.body.activated && isOwnActiveKey(result.body)) {
      await setState(successState(state.key, result.body, null));
      if (legacy.clear) await legacy.clear();
      return 'migrated';
    }

    // 失敗。移行期間中は前回の Pro 状態を維持したまま、次回の起動時に再試行する
    await setState({
      ...state,
      checked_at: now(),
      error: result.network ? 'network_error' : (result.body && result.body.error) || 'activation_failed'
    });
    return 'pending';
  }

  /** このブラウザでの利用をやめる（台数を空ける） */
  async function deactivate() {
    const state = await getState();
    if (!state || !state.key) {
      await clearState();
      return { deactivated: true };
    }
    if (state.instance_id) {
      const result = await call('deactivate', { license_key: state.key, instance_id: state.instance_id });
      if (result.network) return { deactivated: false, error: 'Could not reach the license server. Please try again.' };
      // instance やキーがもう存在しない場合も、手元の状態は消してよい
      if (!result.body.deactivated && result.status !== 404) {
        return { deactivated: false, error: result.body.error || 'Deactivation failed.' };
      }
    }
    await clearState();
    if (legacy && legacy.clear) await legacy.clear();
    return { deactivated: true };
  }

  function getCheckoutUrl(plan = 'pro') {
    return checkoutUrls[plan] || checkoutUrls.pro || '';
  }

  function getPortalUrl() {
    return portalUrl;
  }

  /** 状態が変わったら呼ばれる（ほかの画面・Service Worker での変更も含む） */
  function onChange(callback) {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.onChanged) return () => {};
    const listener = (changes, area) => {
      if (area === 'local' && changes[STATE_STORAGE_KEY]) {
        callback(computeStatus(changes[STATE_STORAGE_KEY].newValue || null, now()));
      }
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }

  return {
    getState,
    getStatus,
    activate,
    validate,
    revalidateIfNeeded,
    migrateLegacy,
    deactivate,
    getCheckoutUrl,
    getPortalUrl,
    onChange
  };
}

  globalThis.LicenseClient = { REVALIDATE_INTERVAL_MS, OFFLINE_GRACE_MS, LEGACY_MIGRATION_UNTIL, STATE_STORAGE_KEY, computeStatus, createLicenseClient };
})();
