/**
 * 実行時間対策のテスト（メモリ上のシートで計測）
 * - 変更のないシートは書き込まない
 * - 取り込み済みのメールは本文を読まない
 * - 実行時間の上限が近づいたら打ち切り、次回に続きから処理する（重複なし）
 */
function runApplicantPerformanceTests() {
  const t = createTestSuite_('実行時間対策テスト');

  function bulkMails(count, prefix) {
    const mails = [];
    for (let i = 1; i <= count; i++) {
      const n = String(i).padStart(3, '0');
      mails.push({
        messageId: prefix + '-' + n, threadId: prefix + '-th-' + n,
        subject: '【GAS応募通知テスト】事務スタッフ', from: 'notify@jobs.example.com',
        date: new Date(Date.UTC(2026, 10, 20, 0, i)).toISOString(),
        plainBody: buildDemoMailBody_({
          '氏名': '大量 ' + n, 'メールアドレス': 'bulk' + n + '@example.com',
          '応募職種': '事務スタッフ', '募集案件ID': 'JOB-101'
        })
      });
    }
    return mails;
  }

  // ---------------- 書き込みの削減 ----------------
  const wb = createInMemoryWorkbook_({ mails: bulkMails(50, 'p') });
  wb.setSetting('1回の最大処理件数', '20');
  const run1 = runIntakeWorkflow_(wb.io);
  t.check('大量：50通を登録', run1.intake.registered, 50);
  t.check('大量：1回で20件まで下書き', run1.dispatch.drafted, 20);

  const dispatchSaves = wb.state.writeLog.slice(1, 1 + 40);
  // 返信1件ごとの保存では、変更のないシートと表示用シート（応募者一覧など）を書かない
  const heavy = ['システム_応募者', 'システム_保留中の応募', 'システム_取り込みエラー', '要対応', '応募者一覧', 'はじめに'];
  t.check('書き込み削減：返信中の保存では変更のないシートを書かない',
    dispatchSaves.every(function(names) {
      return names.every(function(n) { return heavy.indexOf(n) === -1; });
    }), true);
  t.check('書き込み削減：返信中の保存は1回あたり3シート以内',
    dispatchSaves.every(function(names) { return names.length <= 3; }), true);

  const before = wb.state.sheetWrites;
  const bodyBefore = wb.state.bodyReads;
  const idle = createInMemoryWorkbook_({ tables: wb.state.tables, mails: wb.state.mails });
  idle.state.threadLabels = JSON.parse(JSON.stringify(wb.state.threadLabels)); // Gmail側のラベルの状態を引き継ぐ
  idle.setSetting('返信モード', '停止');
  const idleRun = runIntakeWorkflow_(idle.io);
  t.check('変化なし：新しいメールがなければシートを書き込まない', idle.state.sheetWrites, 0);
  t.check('変化なし：取り込み済みのメールは本文を読まない', idle.state.bodyReads, 0);
  t.check('変化なし：全件を対象外として数える', idleRun.intake.skipped, 50);
  t.check('（参考）1回目の本文読み込みは50通', bodyBefore, 50);
  t.check('（参考）1回目の書き込みはシート単位で計測', before > 0, true);

  // ---------------- 実行時間の上限で打ち切り ----------------
  let clock = 0;
  const slow = createInMemoryWorkbook_({
    mails: bulkMails(30, 's'),
    now: function() { clock += 4000; return clock; } // 時刻を読むたびに4秒進む（処理が遅い状況を再現）
  });
  slow.setSetting('1回の実行時間の上限（秒）', '60');
  slow.setSetting('1回の最大処理件数', '100');

  const r1 = runIntakeWorkflow_(slow.io);
  t.check('打ち切り：1回目は途中で取り込みを止める', r1.intake.deferred > 0, true);
  t.check('打ち切り：止めた件数は登録しない', r1.intake.registered + r1.intake.deferred, 30);
  t.check('打ち切り：返信も上限で止めて理由を返す', r1.dispatch.stoppedReason.indexOf('実行時間の上限') === 0, true);
  t.check('打ち切り：結果表示に次回へ回した件数', formatIntakeRunLines_(r1).some(function(l) {
    return l.indexOf('次回に回したメール：' + r1.intake.deferred + '件') !== -1;
  }), true);

  let runs = 1;
  while (runs < 20) {
    const outbox = slow.rows(SHEET_NAMES.OUTBOX);
    const done = slow.rows(SHEET_NAMES.APPLICATIONS).length === 30 &&
      outbox.length === 30 && outbox.every(function(o) { return o.status === '下書き作成済み'; });
    if (done) break;
    clock = 0;
    runIntakeWorkflow_(slow.io);
    runs++;
  }
  const outboxRows = slow.rows(SHEET_NAMES.OUTBOX);
  t.check('続きから処理：数回の実行で30件全てを登録', slow.rows(SHEET_NAMES.APPLICATIONS).length, 30);
  t.check('続きから処理：下書きは30件ちょうど', slow.state.outgoing.length, 30);
  t.check('続きから処理：応募1件に返信1件（重複なし）',
    new Set(outboxRows.map(function(o) { return o.applicationId; })).size, 30);
  t.check('続きから処理：要確認は0件',
    outboxRows.filter(function(o) { return o.status === '要確認'; }).length, 0);
  t.check('続きから処理：宛先の重複なし',
    new Set(slow.state.outgoing.map(function(o) { return o.to; })).size, 30);

  // ---------------- 設定 ----------------
  t.check('設定：既定は270秒', normalizeReplySettings_({}).timeBudgetSec, 270);
  t.check('設定：上限は330秒', normalizeReplySettings_({ timeBudgetSec: '500' }).timeBudgetSec, 330);
  t.check('設定：下限は60秒', normalizeReplySettings_({ timeBudgetSec: '10' }).timeBudgetSec, 60);
  t.check('設定：全角数字も読む', normalizeReplySettings_({ timeBudgetSec: '１２０' }).timeBudgetSec, 120);

  return t.done();
}
