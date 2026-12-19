// ライセンスの接続先と購入 URL の設定（ここ 1 か所にまとめる）
//
// リリース前に LICENSE_ENV を 'production' にすること。
// 「REPLACE_」で始まる値は、Stripe の Payment Link 作成後に差し替える。
// RedditSweep Pro は買い切り（lifetime）なので、カスタマーポータルの URL は持たない。
// 通常スクリプト（content script / popup の <script> / Service Worker の importScripts）として読み込む。

(function () {
  const LICENSE_ENV = 'production';

  const ENVIRONMENTS = {
    sandbox: {
      apiBase: 'https://license-api-sandbox.m-masaki-sm.workers.dev',
      checkoutUrls: {
        pro: 'https://buy.stripe.com/test_eVq9AU6rR01ocyf2FGes00d'
      }
    },
    production: {
      apiBase: 'https://license-api.m-masaki-sm.workers.dev',
      checkoutUrls: {
        pro: 'https://buy.stripe.com/7sY4gz4db1VI9ZN23YeIw05'
      }
    }
  };

  globalThis.REDDITSWEEP_LICENSE_CONFIG = Object.freeze({
    env: LICENSE_ENV,
    product: 'redditsweep',
    instancePrefix: 'redditsweep',
    portalUrl: '',
    priceLabel: '$4.99 one-time',
    ...ENVIRONMENTS[LICENSE_ENV]
  });
})();
