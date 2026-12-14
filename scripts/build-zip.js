'use strict';

// Chrome Web Store 提出用 ZIP を作る
//   npm run build            本番設定（LICENSE_ENV=production）でないと止まる
//   npm run build:sandbox    テスト用（sandbox のまま作る）
//
// ZIP は Node の zlib で直接書き出す（外部ツールなし）。
// - Compress-Archive はパス区切りが「\」になる
// - tar（bsdtar）はデータ記述子付きの ZIP になり、CWS に「無効なパッケージ」と言われる
// ため使わない。各ファイルは deflate、データ記述子・ディレクトリ項目なしの標準的な形式で書く。

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
// 拡張に必要なファイルだけを入れる（tests・node_modules・generate-icons.html などは入れない）
const INCLUDE = [
  'manifest.json',
  'background.js',
  'content.js',
  'logger.js',
  'popup.html',
  'popup.js',
  'styles.css',
  'licensing',
  'icons'
];

function fail(message) {
  process.stderr.write(`❌ ${message}\n`);
  process.exit(1);
}

function log(message) {
  process.stdout.write(`${message}\n`);
}

let manifest;
try {
  manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
} catch (err) {
  fail(`manifest.json を読めません: ${err.message}`);
}
const version = manifest.version;
const outName = `redditsweep-v${version}.zip`;
const outFile = path.join(ROOT, outName);

// 本番用の設定になっているかチェック（sandbox や未設定の決済リンクのまま提出しない）
const configSource = fs.readFileSync(path.join(ROOT, 'licensing', 'license-config.js'), 'utf8');
const envMatch = configSource.match(/const LICENSE_ENV = '(\w+)'/);
const allowSandbox = process.argv.includes('--allow-sandbox');
if (!envMatch) fail('licensing/license-config.js の LICENSE_ENV を読み取れません。');
if (envMatch[1] !== 'production' && !allowSandbox) {
  fail(`LICENSE_ENV が '${envMatch[1]}' です。提出用 ZIP は 'production' にしてから作ってください（テスト用は --allow-sandbox）。`);
}
const activeBlock = configSource.slice(configSource.indexOf(`${envMatch[1]}: {`));
const activeBlockEnd = activeBlock.indexOf('\n    }');
if (/REPLACE_/.test(activeBlock.slice(0, activeBlockEnd))) {
  fail(`license-config.js の ${envMatch[1]} に REPLACE_ の値が残っています。`);
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
if (pkg.version !== version) fail(`package.json (${pkg.version}) と manifest.json (${version}) のバージョンが違います。`);

// ---------- ZIP の書き出し ----------

/** INCLUDE 以下のファイルを / 区切りの相対パスで列挙する */
function collectFiles() {
  const out = [];
  const walk = (rel) => {
    const abs = path.join(ROOT, rel);
    const stat = fs.statSync(abs);
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(abs).sort()) walk(`${rel}/${name}`);
    } else {
      out.push(rel);
    }
  };
  for (const rel of INCLUDE) {
    if (!fs.existsSync(path.join(ROOT, rel))) fail(`${rel} がありません。`);
    walk(rel);
  }
  return out;
}

/** 現在時刻を DOS 形式の日時にする */
function dosDateTime(date) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

function buildZip(files) {
  const { time, day } = dosDateTime(new Date());
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const name of files) {
    const data = fs.readFileSync(path.join(ROOT, name));
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = deflated.length < data.length;
    const body = useDeflate ? deflated : data;
    const method = useDeflate ? 8 : 0;
    const crc = zlib.crc32(data) >>> 0;
    const nameBuf = Buffer.from(name, 'utf8');

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);          // 展開に必要なバージョン
    local.writeUInt16LE(0x0800, 6);      // UTF-8 ファイル名
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);        // 作成バージョン（MS-DOS 互換）
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(day, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);   // ローカルヘッダの位置（他の欄は 0）
    centrals.push(central, nameBuf);

    offset += local.length + nameBuf.length + body.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, end]);
}

const files = collectFiles();
if (files[0] !== 'manifest.json') fail('manifest.json が先頭にありません。');

// manifest が参照するファイルがすべて ZIP に入っているか確認する
const referenced = [
  manifest.background && manifest.background.service_worker,
  manifest.action && manifest.action.default_popup,
  ...Object.values((manifest.action && manifest.action.default_icon) || {}),
  ...Object.values(manifest.icons || {}),
  ...(manifest.content_scripts || []).flatMap((cs) => [...(cs.js || []), ...(cs.css || [])])
].filter(Boolean);
const missing = referenced.filter((f) => !files.includes(f));
if (missing.length) fail(`manifest が参照するファイルが ZIP にありません: ${missing.join(', ')}`);
if (JSON.stringify(manifest).includes('lemonsqueezy')) fail('manifest に Lemon Squeezy の記述が残っています。');
try {
  if (fs.existsSync(outFile)) fs.unlinkSync(outFile);
  fs.writeFileSync(outFile, buildZip(files));
} catch (err) {
  fail(`ZIP 生成に失敗しました: ${err.message}`);
}

const size = (fs.statSync(outFile).size / 1024).toFixed(1);
log(`✅ 生成完了: ${outName} (${size} KB, ${files.length} ファイル, LICENSE_ENV=${envMatch[1]})`);
files.forEach((f) => log(`   ${f}`));
