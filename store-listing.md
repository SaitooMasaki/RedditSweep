# RedditSweep — Chrome Web Store 掲載文（v1.1.0）

公開中: https://chromewebstore.google.com/detail/redditsweep-bulk-delete-r/angggapjmokeepakophkhclekiickgok （v1.0.0・2026-05-30 更新）

## 短い説明（132 文字以内・manifest の description と同じ）
Bulk delete your Reddit comments and posts. Free: 50/day. Pro: unlimited with filters.

## 詳細な説明
Bulk delete your Reddit comments and posts. Free: 50/day. Pro: unlimited with filters.

Reddit has no "delete all" button, and removing old comments one by one takes forever. RedditSweep does it for you from a small panel on reddit.com.

★ How it works
1. Log in to Reddit at www.reddit.com.
2. The RedditSweep panel appears in the corner of the page.
3. Choose what to delete: Comments only, Posts only, or Both (posts and both are Pro).
4. Click "Start". You can Pause, Resume or Stop at any time.

★ Features
✓ Fully automatic — no clicking item by item
✓ Live progress (deleted / total)
✓ Waits and retries automatically when Reddit rate-limits requests
✓ Resume an interrupted session where you left off
✓ Deletion runs entirely in your browser — your Reddit data is never sent to us
✓ One-time payment, no subscription

★ Free vs Pro
• Free: delete up to 50 comments per day (resets at midnight)
• Pro ($4.99, one-time purchase — no subscription):
  – Unlimited deletion
  – Delete posts as well as comments
  – Date range filter
  – Overwrite text before deleting

Buy Pro from the "Upgrade to Pro" button in the RedditSweep toolbar icon (or from the panel when you reach the daily limit). Payment is handled securely by Stripe. After checkout you will see your license key on screen — please save it, as it is not sent by email. Paste it into "License Key" in the RedditSweep toolbar icon or in the panel's "Have a license key?" field and click "Activate". One key works in up to 3 browsers.

Already bought Pro through our previous store (Lemon Squeezy)? Your license keeps working — it is moved over automatically.

★ Important
• Keep the Reddit tab open while deletion is running.
• Deleted content cannot be recovered. Review your history before you start.
• Reddit rate limits may slow deletion down.

★ Privacy
RedditSweep never sends your Reddit posts, comments, username or browsing data to us and uses no analytics or tracking. Only your license key and a random installation ID are sent to our license server, and only to check your Pro license.
Privacy policy: https://saitoomasaki.github.io/reditsweep-site/privacy-policy.html

## カテゴリ
公開中の設定のまま変えない

## 公開中（v1.0.0）の掲載から変わる点
- 価格: Pro「¥600 one-time」→ $4.99 one-time
- 「How it works」の「Bulk Delete」ボタン → 実際の画面に合わせる（パネルは自動で出る・ボタンは「Start」）
- Pro の機能に「subreddit filters」とあるが、拡張にサブレディットの絞り込みはない（日付範囲のみ）→ 削除。「resume after interruption」は無料でも使えるので Features 側へ
- 「100% local processing — your data never leaves your browser」→ 削除処理はローカルのままだが、Pro のライセンスキーとインストール ID はライセンスサーバーに送るため、Privacy 段落で明記
- 購入方法（Stripe・キーの入力場所・3 台まで）と、LS で購入した人の自動移行を追記

## プライバシーへの取り組み（CWS ダッシュボード）
- 単一用途: Bulk delete the user's own Reddit comments and posts.
- storage の使用理由: Saves the daily deletion count, deletion progress (to resume) and the Pro license status locally.
- alarms の使用理由: Resets the free daily deletion count at midnight and re-checks the Pro license about once a day.
- ホスト権限の使用理由: www.reddit.com / reddit.com — to show the deletion panel and delete the comments and posts the user chooses via Reddit's own API.（v1.1.0 で api.lemonsqueezy.com を削除）
- リモートコード: 使用しない
- データの使用: 公開中は「認証情報」にチェック済み → そのまま（ライセンスキー）。個人を特定できる情報・閲覧履歴・ウェブサイトのコンテンツは収集しない（購入時のメールは Stripe が収集し、拡張は扱わない）
- 3 つの開示事項（販売しない・用途外に使わない・信用評価に使わない）にチェック（公開中もチェック済み）
- プライバシーポリシーの URL: https://saitoomasaki.github.io/reditsweep-site/privacy-policy.html（変更なし。reditsweep-site の master にプッシュすると公開版が更新される）
