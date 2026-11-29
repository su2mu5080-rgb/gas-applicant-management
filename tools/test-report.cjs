/**
 * テスト結果レポートを docs/TEST_RESULTS.md に書き出す
 *
 *   node tools/test-report.cjs
 *
 * run-tests.cjs と安全ロック検査を実行し、その出力からスイート別の件数を集計する。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');

function run(script, args) {
  const r = spawnSync(process.execPath, [path.join(root, script)].concat(args || []), {
    cwd: root, encoding: 'utf8'
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

const tests = run('run-tests.cjs', ['--quiet']);
const safety = run('GASAllSafetyTests.cjs');
const lockCheck = run('GASSafetyLockTests.cjs');

const suites = [];
tests.out.split('\n').forEach(function(line) {
  const m = /^\s+(OK|NG) (.+)：(\d+)\/(\d+)$/.exec(line);
  if (m) suites.push({ ok: m[1] === 'OK', name: m[2], pass: Number(m[3]), total: Number(m[4]) });
});
const totalLine = (tests.out.match(/合計：.+/) || [''])[0];
const safetyCount = (safety.out.match(/検査対象関数：(\d+)件/) || [])[1] || '?';
const safetyFail = (safety.out.match(/FAIL：(\d+)件/) || [])[1] || '?';
const negative = /PASS：ロックのない unsafeSample を検出/.test(safety.out);

const now = new Date().toISOString().slice(0, 10);
const lines = [
  '# テスト結果',
  '',
  '`node tools/test-report.cjs` で再生成できます（生成日：' + now + '、Node.js ' + process.version + '）。',
  '',
  '## 概要',
  '',
  '| 項目 | 結果 |',
  '| --- | --- |',
  '| 自動テスト | ' + totalLine.replace('合計：', '') + ' |',
  '| 安全ロック静的検査 | 対象関数' + safetyCount + '件、失敗' + safetyFail + '件 |',
  '| 静的検査の陰性テスト（ロックのない関数を検出できるか） | ' + (negative ? '成功' : '失敗') + ' |',
  '| 元コードの送信関数の個別検査 | ' + (lockCheck.code === 0 ? '成功' : '失敗') + ' |',
  '| 終了コード | テスト ' + tests.code + '／安全検査 ' + safety.code + '／個別検査 ' + lockCheck.code + ' |',
  '',
  '## スイート別',
  '',
  '| 結果 | スイート | 成功／件数 |',
  '| --- | --- | --- |'
].concat(suites.map(function(s) {
  return '| ' + (s.ok ? 'OK' : 'NG') + ' | ' + s.name + ' | ' + s.pass + '/' + s.total + ' |';
})).concat([
  '',
  '## 変異テスト（手動で実施）',
  '',
  'コピー上で安全ロックの呼び出しを1行ずつ削除し、静的検査またはダミーGAS環境での実行テストが失敗することを確認した。',
  '',
  '| 削除したロック | 静的検査 | 実行テスト |',
  '| --- | --- | --- |',
  '| gasSendEmail_ | 失敗を検出 | 失敗を検出 |',
  '| gasApplyThreadLabels_ | 失敗を検出 | 失敗を検出 |',
  '| gasSetupApplicantSheets | 失敗を検出 | 失敗を検出 |',
  '| gasApplySheetFormats_（見た目の調整） | 失敗を検出 | 失敗を検出 |',
  '| gasMigrateSheetLayout（旧レイアウトの移行） | 失敗を検出 | 失敗を検出 |',
  '| gasRefreshViews_（表示用シートの更新） | （直接の書き込みなし） | 内側の saveStoreToSpreadsheet_ のロックで停止（多層防御） |',
  '| gasSyncSettingRows_（設定の行・プルダウン） | 失敗を検出 | 失敗を検出 |',
  '| gasStartScheduledIntake（定期実行の開始） | 失敗を検出 | 失敗を検出 |',
  '| gasStopScheduledIntake（定期実行の停止） | 失敗を検出 | 失敗を検出 |',
  '| gasSetNoticeDate_（お知らせを送った日の記録） | 失敗を検出 | 失敗を検出 |',
  '| createGasWorkflowIo_ | （直接の書き込みなし） | 失敗を検出 |',
  '| runStaffOperations（外側） | （直接の書き込みなし） | 内側の createGasWorkflowIo_ のロックで停止（多層防御） |',
  ''
]);

const outDir = path.join(root, 'docs');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'TEST_RESULTS.md'), lines.join('\n'));
console.log('docs/TEST_RESULTS.md を作成しました：' + totalLine);
process.exitCode = tests.code || safety.code || lockCheck.code ? 1 : 0;
