/**
 * 検証用バンドルの作成：GASに1ファイルで貼り付けられるよう、必要なファイルを正しい順で結合する
 *
 *   node tools/build-verification-bundle.cjs   → dist/検証用バンドル.gs
 *
 * 含めるもの：業務ロジック・GAS接続部・実行エントリ・メニュー・検証用の安全ロック
 * 含めないもの：テスト、デモ用データ、旧ドライラン、元コード（コード.gs.txt）
 *
 * 【注意】このバンドルは「新しく作る検証用スプレッドシート」専用。本番用プロジェクトには入れない。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { appFiles } = require('./app-files.cjs');

const root = path.join(__dirname, '..');
const EXCLUDE = new Set(['TestHarness.gs', 'DemoData.gs', 'DryRun.gs', 'ApplicantInMemoryWorkbook.gs']);
const BUNDLE_FILES = appFiles.filter(function(f) { return !EXCLUDE.has(f); })
  .concat(['verification/VerificationSafetyLock.js']);

function buildBundle() {
  const header = [
    '// ============================================================',
    '// GAS応募者管理システム【検証用バンドル】',
    '// 新しく作成した検証用スプレッドシート専用。本番用プロジェクトには入れないこと。',
    '// 書き込みはスクリプトプロパティの3条件（検証用シートID・期限・テスト送信先）を',
    '// 全て満たすときだけ許可される。期限を過ぎると自動的に停止に戻る。',
    '// 生成元：tools/build-verification-bundle.cjs',
    '// ============================================================',
    ''
  ].join('\n');

  return header + BUNDLE_FILES.map(function(file) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    return '\n// ---------------- ' + file + ' ----------------\n' + source.trim() + '\n';
  }).join('');
}

module.exports = { buildBundle, BUNDLE_FILES };

if (require.main === module) {
  const outDir = path.join(root, 'dist');
  fs.mkdirSync(outDir, { recursive: true });
  const bundle = buildBundle();
  fs.writeFileSync(path.join(outDir, '検証用バンドル.gs'), bundle);
  console.log('dist/検証用バンドル.gs を作成しました（' + BUNDLE_FILES.length + 'ファイル、' +
    bundle.split('\n').length + '行）');
}
