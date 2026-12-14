'use strict';

// Service Worker — 無料枠の日次リセットと、ライセンスの通信（license-api）を担当する
// content script は通信せず、有効化・再検証をここにメッセージで頼む（reddit.com から license-api へ直接通信しない）。

importScripts(
  'logger.js',
  'licensing/license-client.classic.js',
  'licensing/license-config.js',
  'licensing/license.js'
);

const logger = globalThis.RedditSweepLogger;

// ─── Daily reset alarm ────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(() => {
  scheduleDailyReset();
  // 更新時は旧 Lemon Squeezy キーの移行もここで始まる
  revalidate(false);
});

chrome.runtime.onStartup.addListener(() => {
  scheduleDailyReset();
  revalidate(false);
});

function scheduleDailyReset() {
  chrome.alarms.clear('dailyReset', () => {
    const now = new Date();
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(0, 0, 0, 0);
    const delayMinutes = (tomorrow.getTime() - now.getTime()) / 60_000;
    chrome.alarms.create('dailyReset', {
      delayInMinutes: delayMinutes,
      periodInMinutes: 1440,
    });
  });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'dailyReset') {
    chrome.storage.local.set({ dailyUsed: 0, dailyDate: todayStr() }).catch((err) => {
      logger.error('無料枠のリセットに失敗しました', err);
    });
    // ブラウザを開きっぱなしでも 1 日 1 回は再検証の機会を作る（24 時間たっていなければ通信しない）
    revalidate(false);
  }
});

// B-1: ローカル日付を使用（Alarm のリセット時刻＝ローカル0時と一致させる）
function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ─── License（license-api + Stripe） ──────────────────────────────────────────

// 同時に複数の再検証（旧キー移行を含む）が走って台数を余計に消費しないよう、実行中は同じ Promise を返す
let revalidating = null;

function revalidate(force = false) {
  if (!revalidating) {
    revalidating = RedditSweepLicense.revalidateIfNeeded(force)
      .catch((err) => {
        logger.error('ライセンスの再検証に失敗しました', err);
        return RedditSweepLicense.getStatus();
      })
      .finally(() => {
        revalidating = null;
      });
  }
  return revalidating;
}

async function activate(key) {
  // 旧キー移行などの再検証と重ならないよう、走っていれば終わるのを待つ
  if (revalidating) await revalidating.catch(() => {});
  return RedditSweepLicense.activate(key);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return false;

  if (msg.type === 'RS_LICENSE_REVALIDATE') {
    revalidate(Boolean(msg.force))
      .then((status) => sendResponse({ ok: true, status }))
      .catch((err) => {
        logger.error('ライセンス状態の取得に失敗しました', err);
        sendResponse({ ok: false });
      });
    return true; // 非同期で sendResponse する
  }

  if (msg.type === 'RS_LICENSE_ACTIVATE') {
    activate(msg.key)
      .then((result) => sendResponse(result))
      .catch((err) => {
        logger.error('ライセンスの有効化に失敗しました', err);
        sendResponse({ activated: false, error: 'Something went wrong. Please try again.' });
      });
    return true;
  }

  return false;
});
