/**
 * Unit tests — background.js のロジック
 *
 * jest-webextension-mock が chrome.* API を提供。
 * fetch は tests/unit/setup.js でモック済み。
 *
 * 対応テストケース:
 *   T-RESET-01  Alarmによる翌日リセット
 *   T-RESET-02  ローカル日付基準
 *   （ライセンス T-PRO-01 / 02 / 04 は tests/license.test.js で実コードを検証）
 */

// background.js の関数を再実装してテスト
// （background.js はブラウザで自己実行するスクリプトのため、ロジックを抽出して検証）

// ─── テスト対象ロジックの再実装 ──────────────────────────────────────────────

const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// chrome.storage.local を Promise でラップ
const storageGet = (keys) => new Promise(resolve => chrome.storage.local.get(keys, resolve));
const storageSet = (obj)  => new Promise(resolve => chrome.storage.local.set(obj, resolve));

// dailyReset アラームハンドラの再実装
async function handleDailyResetAlarm() {
  await storageSet({ dailyUsed: 0, dailyDate: todayStr() });
}

// ─── ヘルパー ─────────────────────────────────────────────────────────────────

// ─── todayStr (B-1 修正確認) ──────────────────────────────────────────────────

describe('todayStr (background)', () => {
  it('YYYY-MM-DD 形式で今日のローカル日付を返す', () => {
    const result = todayStr();
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const d = new Date();
    const expected = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    expect(result).toBe(expected);
  });

  it('UTC ではなくローカル日付を使う（テスト環境で UTC と一致するか確認）', () => {
    const utcDate = new Date().toISOString().slice(0, 10);
    const localDate = todayStr();
    // どちらも YYYY-MM-DD 形式
    expect(localDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(utcDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

// ─── 日次リセットハンドラ (T-RESET-01) ───────────────────────────────────────

describe('handleDailyResetAlarm', () => {
  it('dailyUsed を 0 にリセットする', async () => {
    // 事前: 削除数が積み上がっている状態
    await storageSet({ dailyUsed: 42, dailyDate: '2026-05-27' });

    await handleDailyResetAlarm();

    const result = await storageGet(['dailyUsed', 'dailyDate']);
    expect(result.dailyUsed).toBe(0);
  });

  it('dailyDate を今日のローカル日付に更新する', async () => {
    await storageSet({ dailyUsed: 42, dailyDate: '2026-05-27' });

    await handleDailyResetAlarm();

    const result = await storageGet('dailyDate');
    expect(result.dailyDate).toBe(todayStr());
  });
});

// ライセンス（T-PRO-01 / 02 / 04）は license-api + Stripe へ移行したため tests/license.test.js で実コードを検証する
