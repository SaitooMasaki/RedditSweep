'use strict';

// ライセンスの判定は licensing/license.js（license-api + Stripe）に任せる。ここは表示と操作だけ。
const logger = globalThis.RedditSweepLogger || console;
const FREE_LIMIT = 50;

// B-1: ローカル日付を使用
function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function maskKey(key) {
  if (!key) return '';
  if (key.length <= 8) return key;
  return `${key.slice(0, 7)}…${key.slice(-4)}`;
}

function showMsg(text, type) {
  const el = document.getElementById('license-msg');
  el.textContent = text;
  el.className = `msg-${type}`;
}

/** 24 時間ごとの再検証（旧キーの移行を含む）を Service Worker に頼む。結果は onChange で届く */
function requestRevalidate() {
  try {
    chrome.runtime.sendMessage({ type: 'RS_LICENSE_REVALIDATE' }).catch((err) => {
      logger.warn('ライセンスの再検証を依頼できませんでした', err);
    });
  } catch (err) {
    logger.warn('ライセンスの再検証を依頼できませんでした', err);
  }
}

/** 無料枠の使用数を表示する */
async function renderQuota() {
  let dailyUsed = 0;
  try {
    const data = await chrome.storage.local.get(['dailyUsed', 'dailyDate']);
    if (data.dailyDate === todayStr()) dailyUsed = data.dailyUsed || 0;
  } catch (err) {
    logger.error('無料枠の使用数を読み込めませんでした', err);
  }
  document.getElementById('quota-val').textContent = `${dailyUsed} / ${FREE_LIMIT}`;
}

/** プランとライセンス欄を描く（通信しない） */
async function renderLicense() {
  let info;
  try {
    info = await RedditSweepLicense.getLicenseInfo();
  } catch (err) {
    logger.error('ライセンス情報の読み込みに失敗しました', err);
    info = { isPro: false, licenseKey: '', reason: 'no_key' };
  }
  const isPro = info.isPro === true;
  const hasKey = !!info.licenseKey;

  const badge = document.getElementById('plan-badge');
  badge.textContent = isPro ? 'PRO' : 'FREE';
  badge.className = `badge ${isPro ? 'badge-pro' : 'badge-free'}`;

  document.getElementById('free-section').style.display = isPro ? 'none' : '';
  document.getElementById('pro-section').style.display = isPro ? '' : 'none';
  document.getElementById('quota-row').style.display = isPro ? 'none' : '';
  document.getElementById('pro-key').textContent = hasKey ? maskKey(info.licenseKey) : '';
  // キーが残っていれば（返金で無効になった場合も）解除できるようにする
  document.getElementById('deactivate-btn').style.display = hasKey ? '' : 'none';

  const notice = document.getElementById('license-notice');
  if (hasKey && !isPro) {
    notice.textContent = info.reason === 'offline_too_long'
      ? 'Could not verify your license for over 7 days. Connect to the internet and reopen this popup.'
      : 'Your license key is no longer active (e.g. refunded). Enter a valid key to use Pro.';
    notice.style.display = '';
  } else {
    notice.style.display = 'none';
  }

  const buyLink = document.getElementById('buy-link');
  const checkoutUrl = RedditSweepLicense.getCheckoutUrl('pro');
  if (checkoutUrl) {
    buyLink.href = checkoutUrl;
    const price = RedditSweepLicense.getPriceLabel();
    buyLink.textContent = price ? `Upgrade to Pro — ${price}` : 'Upgrade to Pro';
    buyLink.style.display = '';
  } else {
    buyLink.style.display = 'none';
  }
}

async function getContentScriptStatus() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url?.includes('reddit.com')) return null;
    return await chrome.tabs.sendMessage(tab.id, { action: 'getStatus' }).catch(() => null);
  } catch (err) {
    logger.warn('Reddit タブの状態を取得できませんでした', err);
    return null;
  }
}

async function onActivate() {
  const input = document.getElementById('license-input');
  const key = input.value.trim();
  if (!key) {
    showMsg('✗ Please enter your license key.', 'error');
    return;
  }

  const btn = document.getElementById('activate-btn');
  btn.disabled = true;
  btn.textContent = '...';
  showMsg('', 'success');

  let result;
  try {
    result = await RedditSweepLicense.activate(key);
  } catch (err) {
    logger.error('ライセンスの有効化に失敗しました', err);
    result = { activated: false, error: 'Something went wrong. Please try again.' };
  } finally {
    btn.disabled = false;
    btn.textContent = 'Activate';
  }

  if (!result.activated) {
    showMsg(`✗ ${result.error || 'Invalid license key.'}`, 'error');
    return;
  }

  // 開いている Reddit のタブには chrome.storage.onChanged 経由で反映される
  input.value = '';
  await renderLicense();
  showMsg('✓ Pro activated!', 'success');
}

async function onDeactivate() {
  if (!confirm('Remove the Pro license from this browser? You can activate it again later.')) return;
  const btn = document.getElementById('deactivate-btn');
  btn.disabled = true;
  btn.textContent = '...';
  try {
    const result = await RedditSweepLicense.deactivate();
    if (!result.deactivated) {
      showMsg(`✗ ${result.error || 'Could not remove the license.'}`, 'error');
      return;
    }
    await renderLicense();
    showMsg('License removed from this browser.', 'success');
  } catch (err) {
    logger.error('ライセンスの解除に失敗しました', err);
    showMsg('✗ Something went wrong. Please try again.', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Deactivate License';
  }
}

async function init() {
  document.getElementById('activate-btn').addEventListener('click', onActivate);
  document.getElementById('deactivate-btn').addEventListener('click', onDeactivate);

  // ほかの画面や Service Worker でライセンス状態が変わったら描き直す
  RedditSweepLicense.onChange(() => {
    renderLicense();
  });

  requestRevalidate();
  await Promise.all([renderLicense(), renderQuota()]);

  // Status — try to query the active tab's content script
  getContentScriptStatus().then((status) => {
    const el = document.getElementById('status-val');
    if (status) {
      el.textContent = status.running ? 'Running' : 'Idle';
      if (status.running) el.classList.add('running');
    } else {
      el.textContent = 'Open Reddit';
    }
  });
}

// S-2: statusUpdate リスナーは content.js が送信しないためデッドコードだったので削除。
// ステータスは init() 内の getContentScriptStatus() で開いたタイミングに1回取得する。

init().catch((err) => {
  logger.error('ポップアップの初期化に失敗しました', err);
});
