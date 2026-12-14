// RedditSweep 共通のロガー（content script / popup / Service Worker で共有する通常スクリプト）
// console.log を直接使わず、ここを経由して接頭辞とレベルをそろえる。

(function () {
  const PREFIX = '[RedditSweep]';

  function format(args) {
    return [PREFIX, ...args];
  }

  globalThis.RedditSweepLogger = Object.freeze({
    info: (...args) => console.info(...format(args)),
    warn: (...args) => console.warn(...format(args)),
    error: (...args) => console.error(...format(args))
  });
})();
