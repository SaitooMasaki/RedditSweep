// RedditSweep のライセンス処理（共通モジュール license-client.classic.js の薄いラッパー）
//
// 判定ロジックはすべて license-client.classic.js にあり、状態は chrome.storage.local の license_v2 だけで管理する。
// Lemon Squeezy 時代のキー（chrome.storage.local の licenseKey / isPro / instanceId）は legacy として自動移行する。
// 読み込み順: logger.js → license-client.classic.js → license-config.js → このファイル
//
// 通信（activate / validate / deactivate）は popup と Service Worker からだけ行う。
// content script は getStatus()（通信しない）と onChange() だけを使い、有効化・再検証は Service Worker に頼む。

(function () {
  if (typeof LicenseClient === 'undefined' || typeof REDDITSWEEP_LICENSE_CONFIG === 'undefined') {
    throw new Error('RedditSweepLicense: license-client.classic.js と license-config.js を先に読み込んでください');
  }

  // LS 時代に chrome.storage.local に保存していたキー（dailyUsed などの利用状況は触らない）
  // instanceId は LS の instance ID ではなく拡張が作った UUID だったので、移行には使わない
  // （LS に問い合わせても一致しないため、移行時は新しく activate する）。
  const LEGACY_LOCAL_KEYS = ['licenseKey', 'isPro', 'instanceId'];

  const legacy = {
    async read() {
      const data = await chrome.storage.local.get(LEGACY_LOCAL_KEYS);
      const key = typeof data.licenseKey === 'string' ? data.licenseKey.trim() : '';
      if (!key) return null;
      return { key, wasPro: data.isPro === true, plan: 'pro' };
    },
    async clear() {
      await chrome.storage.local.remove(LEGACY_LOCAL_KEYS);
    }
  };

  const client = LicenseClient.createLicenseClient({ ...REDDITSWEEP_LICENSE_CONFIG, legacy });

  /** 画面表示用の状態（通信しない） */
  async function getLicenseInfo() {
    const state = await client.getState();
    const status = LicenseClient.computeStatus(state);
    return {
      licenseKey: (state && state.key) || '',
      isPro: status.isPro,
      plan: status.plan,
      reason: status.reason,
      keyStatus: (state && state.status) || null,
      lastCheckedAt: (state && state.checked_at) || 0,
      error: (state && state.error) || null
    };
  }

  globalThis.RedditSweepLicense = Object.freeze({
    getLicenseInfo,
    getStatus: () => client.getStatus(),
    activate: (key) => client.activate(key),
    validate: () => client.validate(),
    deactivate: () => client.deactivate(),
    revalidateIfNeeded: (force = false) => client.revalidateIfNeeded({ force }),
    // 決済リンクが未設定（REPLACE_ のまま）のときは空文字にして、購入ボタンを出さない
    getCheckoutUrl: (plan) => {
      const url = client.getCheckoutUrl(plan);
      return /^https:\/\//.test(url) ? url : '';
    },
    getPriceLabel: () => REDDITSWEEP_LICENSE_CONFIG.priceLabel || '',
    onChange: (callback) => client.onChange(callback)
  });
})();
