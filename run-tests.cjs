/**
 * ローカルテスト統一ランナー
 *
 *   node run-tests.cjs            … 全スイートを実行
 *   node run-tests.cjs --quiet    … PASS行を省略し、FAILとサマリーのみ表示
 *
 * - GASのグローバルスコープを再現するため、全 .gs を1つの vm コンテキストに読み込む
 * - 通常のスイートでは外部サービス（SpreadsheetApp / GmailApp など）は存在しない。
 *   誤って呼ぶと ReferenceError になり、テストは失敗する
 * - GAS接続部の安全テストだけは、ダミーサービス（tools/fake-gas-services.js）と
 *   本物の安全ロック（コード.gs.txt）を読み込んだ別コンテキストで実行する
 * - 1件でも FAIL・例外・件数不一致があれば終了コード 1
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dir = __dirname;
const quiet = process.argv.includes('--quiet');

// 業務ロジック・GAS接続部（両方のコンテキストに読み込む）。GASでの配置順もこの順にする
const { appFiles } = require('./tools/app-files.cjs');

// 読み込み順：共通 → 業務ロジック → テスト
const files = appFiles.concat([

  'DryRunAdditionalTests.gs',
  'ApplicantDuplicateRulesTests.gs',
  'ApplicantHistoryManagerTests.gs',
  'ApplicantReviewQueueTests.gs',
  'ApplicantReviewActionsTests.gs',
  'ApplicantReviewApprovalTests.gs',
  'ApplicantIdentityConflictTests.gs',
  'ApplicantIdentityConflictGuardTests.gs',
  'ApplicantHistorySafetyTests.gs',
  'ApplicantJobIdManagerTests.gs',
  'ApplicantJobApprovalFlowTests.gs',
  'ApplicantJobIdDuplicateTests.gs',
  'ApplicantPendingDuplicateGuardTests.gs',
  'ApplicantBugfixRegressionTests.gs',
  'ApplicantAuditLogTests.gs',
  'ApplicantMailParserTests.gs',
  'ApplicantIntakeTests.gs',
  'ApplicantReplyManagerTests.gs',
  'ApplicantSheetSchemaTests.gs',
  'ApplicantViewsTests.gs',
  'ApplicantLabelPlannerTests.gs',
  'ApplicantStaffOperationsTests.gs',
  'ApplicantEndToEndTests.gs',
  'ApplicantPerformanceTests.gs',
  'ApplicantFormIntakeTests.gs'
]);

// ダミーGAS環境：ダミーサービス → 本物の安全ロックを含む元コード → 業務ロジック → テスト
const gasFiles = ['tools/fake-gas-services.js', 'コード.gs.txt']
  .concat(appFiles)
  .concat(['GasAdapterSafetyTests.gs']);

// 検証用環境：ダミーサービス → 業務ロジック → 検証用ロック → テスト（本番のロックは読み込まない）
const verifyFiles = ['tools/fake-gas-services.js']
  .concat(appFiles)
  .concat(['verification/VerificationSafetyLock.js', 'verification/VerificationLockTests.js']);

const suites = [
  ['既存ドライラン追加テスト', 'runDryRunAdditionalTests'],
  ['B＋C方式 重複判定テスト', 'runApplicantDuplicateRulesTests'],
  ['応募履歴管理テスト', 'runApplicantHistoryManagerTests'],
  ['担当者確認待ち管理テスト', 'runApplicantReviewQueueTests'],
  ['担当者操作テスト', 'runApplicantReviewActionsTests'],
  ['担当者承認テスト', 'runApplicantReviewApprovalTests'],
  ['応募者ID競合の診断', 'runApplicantIdentityConflictTests'],
  ['応募者ID競合防止テスト', 'runApplicantIdentityConflictGuardTests'],
  ['応募履歴管理の安全性追加テスト', 'runApplicantHistorySafetyTests'],
  ['募集案件ID設定機能テスト', 'runApplicantJobIdManagerTests'],
  ['募集案件ID設定・承認連携テスト', 'runApplicantJobApprovalFlowTests'],
  ['案件ID後設定・重複確認', 'runApplicantJobIdDuplicateTests'],
  ['案件ID後設定・別案件', 'runApplicantJobIdDifferentJobTests'],
  ['氏名不一致＋案件ID後設定', 'runApplicantJobIdNameMismatchTests'],
  ['確認待ちキュー重複検出テスト', 'runApplicantPendingDuplicateGuardTests'],
  ['不具合修正の回帰テスト', 'runApplicantBugfixRegressionTests'],
  ['操作履歴・採番テスト', 'runApplicantAuditLogTests'],
  ['メール解析テスト', 'runApplicantMailParserTests'],
  ['取り込み処理テスト', 'runApplicantIntakeTests'],
  ['返信管理テスト', 'runApplicantReplyManagerTests'],
  ['シート変換テスト', 'runApplicantSheetSchemaTests'],
  ['顧客向けシートテスト', 'runApplicantViewsTests'],
  ['表示用ラベルテスト', 'runApplicantLabelPlannerTests'],
  ['担当者操作テスト（一括実行）', 'runApplicantStaffOperationsTests'],
  ['統合テスト（複数回の実行）', 'runApplicantEndToEndTests'],
  ['実行時間対策テスト', 'runApplicantPerformanceTests'],
  ['フォーム取り込みテスト', 'runApplicantFormIntakeTests'],
  ['GAS接続部の安全テスト（ダミーGAS環境）', 'runGasAdapterSafetyTests', 'gas'],
  ['検証用ロック・書き込み経路テスト（ダミーGAS環境）', 'runVerificationLockTests', 'verify'],
  ['検証用バンドルの動作確認（ダミーGAS環境）', 'runBundleSmokeTests', 'bundle']
];

let currentLines = [];
const capturingConsole = {
  log: function() {
    const line = Array.prototype.map.call(arguments, function(a) {
      return typeof a === 'string' ? a : JSON.stringify(a);
    }).join(' ');
    currentLines.push(line);
  }
};
capturingConsole.info = capturingConsole.log;
capturingConsole.warn = capturingConsole.log;
capturingConsole.error = capturingConsole.log;

function buildContext(fileList) {
  const ctx = vm.createContext({ console: capturingConsole });
  for (const file of fileList) {
    // 'bundle:' は検証用バンドル（1ファイルに結合したもの）をそのまま読み込む
    const source = file === 'bundle:'
      ? require('./tools/build-verification-bundle.cjs').buildBundle()
      : fs.readFileSync(path.join(dir, file), 'utf8');
    vm.runInContext(source, ctx, { filename: file === 'bundle:' ? '検証用バンドル.gs' : file, timeout: 5000 });
  }
  return ctx;
}

const contexts = {
  local: buildContext(files),
  gas: buildContext(gasFiles),
  verify: buildContext(verifyFiles),
  bundle: buildContext(['tools/fake-gas-services.js', 'bundle:', 'verification/BundleSmokeTests.js'])
};

const summary = [];
let totalPass = 0;
let totalFail = 0;
let brokenSuites = 0;

for (const [label, fn, ctxName] of suites) {
  currentLines = [];
  let error = null;

  try {
    vm.runInContext(fn + '()', contexts[ctxName || 'local'], { timeout: 5000 });
  } catch (e) {
    error = e;
  }

  const lines = currentLines;
  const pass = lines.filter(function(l) { return /\bPASS\b/.test(l); }).length;
  const fail = lines.filter(function(l) { return /\bFAIL\b/.test(l); }).length;

  // 「n/m件成功」行の整合性も確認する（総数の書き間違い対策）
  const mismatchedSummary = lines.some(function(l) {
    const m = /(\d+)\/(\d+)件成功/.exec(l);
    return m && m[1] !== m[2];
  });

  const ok = !error && fail === 0 && pass > 0 && !mismatchedSummary;
  if (!ok) brokenSuites++;
  totalPass += pass;
  totalFail += fail;

  console.log('=== ' + label + ' ===');
  for (const l of lines) {
    if (quiet && !/\bFAIL\b/.test(l) && !/件成功/.test(l)) continue;
    console.log(l);
  }
  if (error) console.log('FAIL：例外が発生しました：' + (error && error.stack || error));
  if (pass === 0 && !error) console.log('FAIL：検証結果が1件も出力されませんでした');
  if (mismatchedSummary) console.log('FAIL：成功件数と総数が一致しません');

  summary.push({ label: label, pass: pass, fail: fail, ok: ok });
}

console.log('\n================ テスト結果サマリー ================');
for (const s of summary) {
  console.log(
    (s.ok ? '  OK ' : '  NG ') + s.label + '：' + s.pass + '/' + (s.pass + s.fail)
  );
}
console.log('----------------------------------------------------');
console.log(
  '合計：' + totalPass + '/' + (totalPass + totalFail) + '件成功' +
  '（スイート ' + (summary.length - brokenSuites) + '/' + summary.length + '）'
);

if (totalFail > 0 || brokenSuites > 0) {
  process.exitCode = 1;
}
