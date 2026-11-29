/**
 * 統合テスト：取り込み → 担当者操作 → 返信 → 再実行 → 障害復旧
 *
 * 本番と同じ処理の流れ（runIntakeWorkflow_ / runStaffWorkflow_）を、メモリ上のシートとGmailで実行する。
 * 実行のたびにシートから読み直すため、保存・読み込みを含めた動作を確認できる。
 * 架空データのみ・外部サービスへのアクセスなし。
 */
function runApplicantEndToEndTests() {
  const t = createTestSuite_('統合テスト');

  let minute = 0;
  function clock() {
    minute++;
    return '2026-11-21T10:' + String(Math.floor(minute / 60) % 60).padStart(2, '0') + ':' +
      String(minute % 60).padStart(2, '0') + '+09:00';
  }

  function newMail(id, name, email, job, subject) {
    return {
      messageId: id, threadId: 'th-' + id, subject: subject || '【GAS応募通知テスト】' + job,
      from: 'notify@jobs.example.com', date: '2026-11-20T09:00:00.000Z',
      plainBody: buildDemoMailBody_({ '氏名': name, 'メールアドレス': email, '応募職種': job })
    };
  }

  function countBy(rows, key, value) {
    return rows.filter(function(r) { return r[key] === value; }).length;
  }

  /** 「要対応」のうち応募の確認の行 */
  function reviewRows(book) {
    return book.rows(SHEET_NAMES.REVIEW_VIEW).filter(function(r) { return r.kind === '応募の確認'; });
  }

  function outboxUniquePerApplication(wb) {
    const ids = wb.rows(SHEET_NAMES.OUTBOX).map(function(o) { return o.applicationId; });
    return new Set(ids).size === ids.length;
  }

  const wb = createInMemoryWorkbook_({ mails: getDemoMails_(), clock: clock });

  // ============ 1回目の取り込み（下書きモード） ============
  const run1 = runIntakeWorkflow_(wb.io);
  t.check('1回目：登録6件', run1.intake.registered, 6);
  t.check('1回目：応募者マスター3人', wb.rows(SHEET_NAMES.APPLICANTS).length, 3);
  t.check('1回目：応募履歴4件', wb.rows(SHEET_NAMES.APPLICATIONS).length, 4);
  t.check('1回目：確認待ちキュー2件', wb.rows(SHEET_NAMES.REVIEW).length, 2);
  t.check('1回目：取り込みエラー1件', wb.rows(SHEET_NAMES.INTAKE_ERRORS).length, 1);
  t.check('1回目：要対応（応募の確認）3件', reviewRows(wb).length, 3);
  t.check('1回目：要対応に取り込みエラーも表示',
    wb.rows(SHEET_NAMES.REVIEW_VIEW).filter(function(r) { return r.kind === '取り込みエラー'; }).length, 1);
  t.check('1回目：応募者一覧に全ての応募（確認待ちを含む）', wb.rows(SHEET_NAMES.APPLICANT_LIST).length, 6);
  t.check('1回目：はじめにに要対応の件数',
    wb.rows(SHEET_NAMES.HOME)[0].value.indexOf('4件') === 0, true);
  t.check('1回目：下書き3件', countBy(wb.state.outgoing, 'type', '下書き'), 3);
  t.check('1回目：送信0件', countBy(wb.state.outgoing, 'type', '送信'), 0);
  t.check('1回目：返信管理は全て下書き作成済み',
    countBy(wb.rows(SHEET_NAMES.OUTBOX), 'status', '下書き作成済み'), 3);
  t.check('1回目：確認待ちには返信しない',
    wb.state.outgoing.every(function(o) { return o.to !== 'ono.sakura@example.com'; }), true);
  t.check('1回目：表示用ラベルを7スレッドに付与', run1.labels.applied, 7);
  t.check('1回目：エラーのスレッドにエラーラベル',
    wb.state.threadLabels['demo-th-006'].join(','), '応募管理/取り込みエラー');

  const run1Lines = formatIntakeRunLines_(run1);
  t.check('結果表示：取り込みの行', run1Lines[0], '取り込み：登録6件（うち確認待ち3件）／取り込みエラー1件／取り込み済みのため対象外0件');
  t.check('結果表示：返信の行', run1Lines[2], '返信（下書き）：下書き3件／送信0件／要確認0件');
  t.check('結果表示：ラベルの行', run1Lines[run1Lines.length - 2], '表示用ラベル：7件');

  // ============ 同じメールで再実行 ============
  const auditBefore = wb.rows(SHEET_NAMES.AUDIT).length;
  const rerun = runIntakeWorkflow_(wb.io);
  t.check('再実行：全件対象外', rerun.intake.skipped, 7);
  t.check('再実行：下書きは増えない', wb.state.outgoing.length, 3);
  t.check('再実行：ラベルの変更なし', rerun.labelPlan.length, 0);
  t.check('再実行：操作履歴も増えない', wb.rows(SHEET_NAMES.AUDIT).length, auditBefore);

  // ============ 担当者操作（1回目） ============
  wb.setCells(SHEET_NAMES.REVIEW_VIEW, 'E004', { '操作': '却下', '操作理由': '同一案件への重複応募' });
  wb.setCells(SHEET_NAMES.REVIEW_VIEW, 'R001', {
    '操作': '承認：既存応募者に紐付け', '紐付け先応募者ID': 'A002', '操作理由': '家族共用アドレスと本人に確認'
  });
  wb.setCells(SHEET_NAMES.REVIEW_VIEW, 'R002', { '操作': '案件ID設定', '入力案件ID': 'JOB-101' });

  const staff1 = runStaffWorkflow_(wb.io, '担当者A');
  t.check('担当者操作1：3件成功', staff1.results.filter(function(r) { return r.success; }).length, 3);
  const view1 = reviewRows(wb);
  t.check('担当者操作1：一覧には案件ID設定した1件のみ残る', view1.length, 1);
  t.check('担当者操作1：残った行の操作列は消える', view1[0].inputAction, '');
  t.check('担当者操作1：処理結果を表示', view1[0].inputResult.indexOf('完了：募集案件IDを設定しました') === 0, true);
  t.check('担当者操作1：操作履歴に担当者名',
    wb.rows(SHEET_NAMES.AUDIT).filter(function(l) { return l.actor === '担当者A'; }).length, 3);
  t.check('担当者操作1：まだ返信しない', wb.state.outgoing.length, 3);

  // 理由なしの承認は拒否され、入力は残る
  wb.setCells(SHEET_NAMES.REVIEW_VIEW, 'R002', { '操作': '承認：新規応募者として登録' });
  const staffNg = runStaffWorkflow_(wb.io, '担当者B');
  t.check('担当者操作（理由なし）：拒否', staffNg.results[0].success, false);
  const ngRow = reviewRows(wb)[0];
  t.check('担当者操作（理由なし）：入力は残る', ngRow.inputAction, '承認：新規応募者として登録');
  t.check('担当者操作（理由なし）：エラーを表示', ngRow.inputResult.indexOf('エラー：') === 0, true);

  wb.setCells(SHEET_NAMES.REVIEW_VIEW, 'R002', { '操作理由': '新しい応募者として確認' });
  const staff2 = runStaffWorkflow_(wb.io, '担当者B');
  t.check('担当者操作2：理由を入れると承認', staff2.results[0].success, true);
  t.check('担当者操作2：確認待ちは0件', reviewRows(wb).length, 0);
  t.check('担当者操作2：応募者マスター4人', wb.rows(SHEET_NAMES.APPLICANTS).length, 4);

  // 取り込み中に担当者が入力した値は消えない
  wb.addMails([newMail('m-101', '加藤 翼', 'kato.tsubasa@example.com', '事務スタッフ')]);
  wb.addMails([newMail('m-102', '加藤 翼', 'kato.tsubasa@example.com', '事務スタッフ')]);

  // ============ 2回目の取り込み ============
  const run2 = runIntakeWorkflow_(wb.io);
  t.check('2回目：新しいメール2件を登録', run2.intake.registered, 2);
  t.check('2回目：承認済み2件＋新規1件の下書き', run2.dispatch.drafted, 3);
  t.check('2回目：下書きは累計6件', wb.state.outgoing.length, 6);
  t.check('2回目：返信は応募1件につき1行', outboxUniquePerApplication(wb), true);
  t.check('2回目：承認後は確認待ちラベルを外す',
    wb.state.threadLabels['demo-th-005'].join(','), '応募管理/取り込み済み');
  t.check('2回目：却下後も確認待ちラベルを外す',
    wb.state.threadLabels['demo-th-004'].join(','), '応募管理/取り込み済み');
  t.check('2回目：同じ人の連続応募は確認待ち', reviewRows(wb).length, 1);

  wb.setCells(SHEET_NAMES.REVIEW_VIEW, 'E008', { '操作': '保留', '操作理由': '入力途中' });
  runIntakeWorkflow_(wb.io);
  t.check('取り込み中の入力保護：担当者の入力は消えない',
    reviewRows(wb)[0].inputAction, '保留');
  wb.setCells(SHEET_NAMES.REVIEW_VIEW, 'E008', { '操作': '', '操作理由': '' });

  // ============ 自動送信（テスト送信先） ============
  wb.setSetting('返信モード', '自動送信');
  wb.setSetting('自動送信の確認', '確認済み');
  wb.setSetting('テスト送信先', 'tester@example.com');
  wb.addMails([newMail('m-201', '木下 葵', 'kinoshita.aoi@example.com', '製造スタッフ')]);
  const run3 = runIntakeWorkflow_(wb.io);
  t.check('自動送信：新しい1件のみ送信', run3.dispatch.sent, 1);
  t.check('自動送信：テスト送信先宛', wb.state.outgoing[wb.state.outgoing.length - 1].to, 'tester@example.com');
  t.check('自動送信：下書き済みのものは再送しない', wb.state.outgoing.length, 7);

  // ============ 障害：処理後の保存に失敗 ============
  // 保存順：1 取り込み後 → 2 処理中 → 3 処理結果 → 4 ラベル後
  // (a) 一時的な失敗：3回目だけ失敗。後続の保存で実際の状態（下書き作成済み）が記録される
  const transientWb = createInMemoryWorkbook_({
    mails: [newMail('t-001', '桜井 光', 'sakurai@example.com', '事務スタッフ')],
    clock: clock,
    failSave: function(n) { return n === 3; }
  });
  const transientRun = runIntakeWorkflow_(transientWb.io);
  t.check('一時的な保存失敗：中止理由を返す',
    transientRun.dispatch.stoppedReason.indexOf('処理結果を保存できない') === 0, true);
  t.check('一時的な保存失敗：後続の保存で実際の状態を記録',
    transientWb.rows(SHEET_NAMES.OUTBOX)[0].status, '下書き作成済み');
  runIntakeWorkflow_(transientWb.io);
  t.check('一時的な保存失敗：次回も二重に作成しない', transientWb.state.outgoing.length, 1);

  // (b) 継続する失敗：3回目以降が全て失敗。シート上は「処理中」のまま残る
  let persistentFailure = true;
  const crashWb = createInMemoryWorkbook_({
    mails: [newMail('c-001', '桜井 光', 'sakurai@example.com', '事務スタッフ')],
    clock: clock,
    failSave: function(n) { return persistentFailure && n >= 3; }
  });
  let crashError = '';
  try { runIntakeWorkflow_(crashWb.io); } catch (e) { crashError = e.message; }
  t.check('継続する保存失敗：実行はエラーで終了', crashError.indexOf('ダミーの保存失敗') === 0, true);
  t.check('継続する保存失敗：下書きは1件作成済み', crashWb.state.outgoing.length, 1);
  t.check('継続する保存失敗：シート上は処理中のまま',
    crashWb.rows(SHEET_NAMES.OUTBOX)[0].status, '処理中');

  persistentFailure = false;
  const recoverRun = runIntakeWorkflow_(crashWb.io);
  t.check('復旧：次回は要確認にする', crashWb.rows(SHEET_NAMES.OUTBOX)[0].status, '要確認');
  t.check('復旧：二重に作成しない', crashWb.state.outgoing.length, 1);
  t.check('復旧：要確認件数を報告', recoverRun.dispatch.recovered, 1);
  t.check('復旧：応募の返信状態も要確認', crashWb.rows(SHEET_NAMES.APPLICATIONS)[0].replyStatus, '要確認');

  crashWb.setCells(SHEET_NAMES.REVIEW_VIEW, 'S001', { '操作': '再処理許可', '操作理由': 'Gmailに下書きがないことを確認' });
  t.check('再処理許可：担当者操作で許可', runStaffWorkflow_(crashWb.io, '担当者A').results[0].success, true);
  runIntakeWorkflow_(crashWb.io);
  t.check('再処理許可：次回の実行で作成', crashWb.state.outgoing.length, 2);
  t.check('再処理許可：試行回数2回', crashWb.rows(SHEET_NAMES.OUTBOX)[0].attempts, 2);

  // ============ 障害：Gmail・ラベル ============
  const gmailWb = createInMemoryWorkbook_({
    mails: [newMail('g-001', '田村 優', 'tamura.yu@example.com', '事務スタッフ'),
      newMail('g-002', '中島 凛', 'nakajima.rin@example.com', '事務スタッフ')],
    clock: clock,
    failMail: function(n) { return n === 1; },
    failLabels: function() { return true; }
  });
  const gmailRun = runIntakeWorkflow_(gmailWb.io);
  t.check('Gmail障害：失敗分は要確認', gmailRun.dispatch.unknown, 1);
  t.check('Gmail障害：他は処理を継続', gmailRun.dispatch.drafted, 1);
  t.check('ラベル障害：取り込み結果に影響しない', gmailWb.rows(SHEET_NAMES.APPLICATIONS).length, 2);
  const labelLog = gmailWb.rows(SHEET_NAMES.AUDIT).filter(function(l) { return l.action === '表示用ラベル'; });
  t.check('ラベル障害：操作履歴に記録', labelLog.length === 1 && labelLog[0].result, '一部失敗');

  const healedWb = createInMemoryWorkbook_({ tables: gmailWb.state.tables, mails: gmailWb.state.mails, clock: clock });
  const healed = runIntakeWorkflow_(healedWb.io);
  t.check('ラベル障害：次回の実行で自動的に付け直す', healed.labels.applied, 2);

  // ============ 停止モード ============
  const offWb = createInMemoryWorkbook_({ mails: [newMail('o-001', '森 陸', 'mori@example.com', '事務スタッフ')], clock: clock });
  offWb.setSetting('返信モード', '停止');
  runIntakeWorkflow_(offWb.io);
  t.check('停止モード：外部処理なし', offWb.state.outgoing.length, 0);
  t.check('停止モード：返信は処理待ちで保存', offWb.rows(SHEET_NAMES.OUTBOX)[0].status, '処理待ち');

  // ============ シートの改変を検出 ============
  const tamperWb = createInMemoryWorkbook_({ mails: getDemoMails_(), clock: clock });
  tamperWb.state.tables[SHEET_NAMES.APPLICATIONS][0][2] = 'メール';
  let tamperError = '';
  try { runIntakeWorkflow_(tamperWb.io); } catch (e) { tamperError = e.message; }
  t.check('見出しの改変：処理を中止', tamperError.indexOf('見出しが想定と異なります') !== -1, true);
  t.check('見出しの改変：外部処理なし', tamperWb.state.outgoing.length, 0);
  t.check('見出しの改変：保存なし', tamperWb.state.saveCount, 0);

  return t.done();
}
