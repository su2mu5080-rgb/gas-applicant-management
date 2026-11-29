/**
 * デモ：架空データで「取り込み → 担当者操作 → 2回目の取り込み」を実行し、
 * 各シートの内容を docs/DEMO.md に書き出す。
 *
 *   node tools/demo.cjs
 *
 * 本番と同じ処理の流れ（runIntakeWorkflow_ / runStaffWorkflow_）を、メモリ上のシートで動かす。
 * 外部サービスには接続しない。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { appFiles } = require('./app-files.cjs');

const root = path.join(__dirname, '..');
const context = vm.createContext({ console: { log: function() {} } });
for (const file of appFiles) {
  vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, { filename: file });
}

const result = vm.runInContext(`(function() {
  let tick = 0;
  const clock = function() {
    tick++;
    return '2026-11-21T10:' + String(tick).padStart(2, '0') + ':00+09:00';
  };
  const wb = createInMemoryWorkbook_({ mails: getDemoMails_(), clock: clock });
  const steps = [];
  function snapshot(title, note) {
    steps.push({
      title: title,
      note: note,
      home: wb.rows(SHEET_NAMES.HOME),
      view: wb.rows(SHEET_NAMES.REVIEW_VIEW),
      list: wb.rows(SHEET_NAMES.APPLICANT_LIST),
      applicants: wb.rows(SHEET_NAMES.APPLICANTS),
      applications: wb.rows(SHEET_NAMES.APPLICATIONS),
      outbox: wb.rows(SHEET_NAMES.OUTBOX),
      errors: wb.rows(SHEET_NAMES.INTAKE_ERRORS),
      labels: JSON.parse(JSON.stringify(wb.state.threadLabels)),
      outgoing: wb.state.outgoing.length
    });
  }

  runIntakeWorkflow_(wb.io);
  snapshot('1. 架空メール7通を取り込む（返信モード：下書き）', '新規3件は下書きを作成し、判断が必要な3件と、解析できない1件（取り込みエラー）を「要対応」シートにまとめて表示。');

  wb.setCells(SHEET_NAMES.REVIEW_VIEW, 'E004', { '操作': '却下', '操作理由': '同一案件への重複応募' });
  wb.setCells(SHEET_NAMES.REVIEW_VIEW, 'R001', { '操作': '承認：既存応募者に紐付け', '紐付け先応募者ID': 'A002', '操作理由': '家族共用アドレスと本人に確認' });
  wb.setCells(SHEET_NAMES.REVIEW_VIEW, 'R002', { '操作': '案件ID設定', '入力案件ID': 'JOB-101' });
  const staff1 = runStaffWorkflow_(wb.io, '担当者A');
  snapshot('2. 担当者が「要対応」シートで操作する', staff1.lines.join(' ／ '));

  wb.setCells(SHEET_NAMES.REVIEW_VIEW, 'R002', { '操作': '承認：新規応募者として登録', '操作理由': '新しい応募者として確認' });
  const staff2 = runStaffWorkflow_(wb.io, '担当者A');
  snapshot('3. 案件ID設定後の判定を確認して承認する', staff2.lines.join(' ／ '));

  runIntakeWorkflow_(wb.io);
  snapshot('4. 2回目の取り込み（定期実行）', '承認した2件の下書きを作成し、確認待ちのラベルを外す。新しいメールはないため登録はなし。');

  return steps;
})()`, context);

function table(headers, rows) {
  if (rows.length === 0) return '（なし）\n';
  const esc = function(v) { return String(v === undefined || v === null ? '' : v).replace(/\|/g, '\\|').replace(/\n/g, ' '); };
  return '| ' + headers.map(function(h) { return h[0]; }).join(' | ') + ' |\n' +
    '| ' + headers.map(function() { return '---'; }).join(' | ') + ' |\n' +
    rows.map(function(r) { return '| ' + headers.map(function(h) { return esc(r[h[1]]); }).join(' | ') + ' |'; }).join('\n') + '\n';
}

const lines = [
  '# デモ実行結果（架空データ）',
  '',
  '`node tools/demo.cjs` で再生成できます。本番と同じ処理の流れをメモリ上のシートで実行した結果です。',
  '人名は架空、メールアドレスは全て example.com です。外部サービスには接続していません。',
  ''
];

result.forEach(function(step) {
  lines.push('## ' + step.title, '', step.note, '');
  lines.push('### はじめに（顧客向け）', '', table([['項目', 'label'], ['内容', 'value']], step.home.slice(0, 7)));
  lines.push('### 要対応（顧客向け）', '', table([
    ['対象ID', 'targetId'], ['種類', 'kind'], ['受付日時', 'receivedAt'], ['氏名', 'name'], ['内容', 'detail'],
    ['同じメールの応募者ID', 'candidateIds'], ['処理結果', 'inputResult']
  ], step.view));
  lines.push('### 応募者一覧（顧客向け）', '', table([
    ['受付日時', 'receivedAt'], ['氏名', 'name'], ['応募職種', 'job'], ['募集案件ID', 'jobId'],
    ['受付窓口', 'channel'], ['状況', 'status'], ['返信', 'reply'], ['応募者ID', 'applicantId']
  ], step.list));
  lines.push('### システム_返信（非表示のシステム用シート）', '', table([
    ['送信ID', 'outboxId'], ['応募ID', 'applicationId'], ['宛先', 'to'], ['状態', 'status'], ['方式', 'mode'], ['試行回数', 'attempts']
  ], step.outbox));
  lines.push('### Gmailの表示用ラベル', '');
  const labelRows = Object.keys(step.labels).sort().map(function(k) {
    return { thread: k, labels: step.labels[k].join('、') };
  });
  lines.push(table([['スレッド', 'thread'], ['ラベル', 'labels']], labelRows));
  lines.push('作成した下書き・送信の累計：' + step.outgoing + '件', '');
});

const outDir = path.join(root, 'docs');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'DEMO.md'), lines.join('\n'));
console.log('docs/DEMO.md を作成しました（' + result.length + 'ステップ）');
