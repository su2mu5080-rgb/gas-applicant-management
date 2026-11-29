/**
 * GAS接続部の安全テスト（ダミーGAS環境で実行）
 *
 * run-tests.cjs が、本物の安全ロック（コード.gs.txt の assertGASWriteEnabled_）と
 * テスト専用のダミーサービス（tools/fake-gas-services.js）を読み込んだ別環境で実行する。
 *
 * 確認すること
 *   1. 書き込み・下書き作成・送信の入口が、全て安全ロックで止まり、ダミー環境に1件も書き込まない
 *   2. 読み取り関数とドライランは、書き込みなしで動作する
 */
function runGasAdapterSafetyTests() {
  const t = createTestSuite_('GAS接続部の安全テスト');

  function setupSheets(settingsOverrides) {
    FAKE_GAS.reset();
    const layout = buildInitialSheetLayout_();
    Object.keys(layout).forEach(function(name) { FAKE_GAS.setSheet(name, layout[name]); });
    FAKE_GAS.setSheet(SHEET_NAMES.JOBS, [sheetHeaders_(SHEET_NAMES.JOBS)].concat(
      getDemoJobMaster_().map(function(j) { return [j.jobId, j.jobName, j.subjectKeyword, j.active]; })
    ));
    if (settingsOverrides) {
      const rows = layout[SHEET_NAMES.SETTINGS].map(function(r) {
        return Object.prototype.hasOwnProperty.call(settingsOverrides, r[0])
          ? [r[0], settingsOverrides[r[0]], r[2]] : r;
      });
      FAKE_GAS.setSheet(SHEET_NAMES.SETTINGS, rows);
    }
    FAKE_GAS.setMails(getDemoMails_());
  }

  function expectLocked(label, fn) {
    let message = '';
    try { fn(); } catch (e) { message = String(e && e.message); }
    t.check(label + '：安全ロックで停止', message.indexOf('安全ロック') === 0, true);
  }

  // ---------------- 1. 書き込み経路は全て停止 ----------------
  setupSheets();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const store = createApplicantStore_();
  const settings = normalizeReplySettings_({ replyMode: '自動送信', autoSendConfirmed: '確認済み' });

  expectLocked('シート初期設定', function() { gasSetupApplicantSheets(); });
  expectLocked('シート書き込み', function() { gasWriteTables_(ss, storeToTables_(store)); });
  expectLocked('store保存', function() { saveStoreToSpreadsheet_(ss, store); });
  expectLocked('下書き作成', function() { gasCreateDraft_('a@example.com', '件名', '本文'); });
  expectLocked('メール送信', function() { gasSendEmail_('a@example.com', '件名', '本文'); });
  expectLocked('送信用mailerの作成', function() { createGasMailer_(settings); });
  expectLocked('本処理（取り込み・返信）', function() { runApplicantIntake(); });
  expectLocked('元コードの送信関数', function() { sendMultipleConfirmationsTest(); });
  expectLocked('表示用ラベル', function() {
    gasApplyThreadLabels_([{ threadId: 'demo-th-001', add: ['応募管理/取り込み済み'], remove: [] }]);
  });
  expectLocked('担当者操作の実行', function() { runStaffOperations(); });
  expectLocked('GAS用入出力の作成', function() { createGasWorkflowIo_(ss); });
  expectLocked('応募フォームの作成', function() { gasCreateApplicationForm(); });
  expectLocked('応募フォームの職種更新', function() { gasSyncFormJobChoices(); });
  expectLocked('設定シートへの書き込み', function() { gasWriteSettingValue_(ss, '応募フォームID', 'x'); });
  expectLocked('シートの見た目の調整', function() { gasApplySheetFormats_(ss); });
  expectLocked('表示用シートの更新', function() { gasRefreshViews_(ss); });
  expectLocked('操作フロー図の描画', function() { gasWriteHomeFlowGuide_(ss); });
  expectLocked('設定の行の更新', function() { gasSyncSettingRows_(ss); });
  expectLocked('旧レイアウトからの移行', function() { gasMigrateSheetLayout(); });
  expectLocked('定期実行の開始', function() { gasStartScheduledIntake(); });
  expectLocked('定期実行の停止', function() { gasStopScheduledIntake(); });
  expectLocked('お知らせを送った日の記録', function() { gasSetNoticeDate_('2026-11-26'); });

  const menuResult = menuRunStaffOperations();
  const lastAlert = FAKE_GAS.alerts()[FAKE_GAS.alerts().length - 1];
  t.check('メニュー：ロック時は結果なし', menuResult, null);
  t.check('メニュー：ロックのメッセージを表示', lastAlert.message.indexOf('安全ロック') !== -1, true);
  menuRunIntake();
  menuSetupSheets();
  menuMigrateSheetLayout();
  onOpen();
  t.check('メニュー：作成できる', FAKE_GAS.alerts().some(function(a) { return a.menu; }), true);

  t.check('書き込み経路：ダミー環境への書き込みは0件', FAKE_GAS.writeLog().length, 0);

  // ---------------- 2. 読み取りとドライラン ----------------
  setupSheets();
  const mails = gasFetchMails_('subject:"GAS応募通知テスト"', 50);
  t.check('Gmail読み取り：7通', mails.length, 7);
  t.check('Gmail読み取り：メッセージID', mails[0].messageId, 'demo-msg-001');
  t.check('Gmail読み取り：スレッドID', mails[0].threadId, 'demo-th-001');
  t.check('Gmail読み取り：日時はISO形式', mails[0].date, '2026-11-10T09:00:00.000Z');

  const loaded = loadStoreFromSpreadsheet_(SpreadsheetApp.getActiveSpreadsheet());
  t.check('シート読み取り：案件マスター', loaded.jobMaster.length, 4);
  t.check('シート読み取り：返信モードの既定は下書き', loaded.settings.replyMode, '下書き');

  const report = runApplicantIntakeDryRun();
  t.check('ドライラン：登録予定6件', report.intake.registered, 6);
  t.check('ドライラン：取り込みエラー1件', report.intake.errors, 1);
  t.check('ドライラン：下書き予定3件', report.plannedReplies.length, 3);
  t.check('ドライラン：方式は下書き', report.plannedReplies[0].mode, '下書き');
  t.check('ドライラン：確認待ち3件', report.pendingReviews, 3);
  t.check('ドライラン：書き込み0件', FAKE_GAS.writeLog().length, 0);

  // シート未作成でもドライランできる
  FAKE_GAS.reset();
  FAKE_GAS.setMails(getDemoMails_());
  const fresh = runApplicantIntakeDryRun();
  t.check('ドライラン（シート未作成）：動作する', fresh.intake.registered, 6);
  t.check('ドライラン（シート未作成）：書き込み0件', FAKE_GAS.writeLog().length, 0);

  // 設定の反映
  setupSheets({ '返信モード': '自動送信', '自動送信の確認': '確認済み', 'テスト送信先': 'tester@example.com' });
  const testRun = runApplicantIntakeDryRun();
  t.check('ドライラン（設定反映）：自動送信', testRun.settings.replyMode, '自動送信');
  t.check('ドライラン（設定反映）：宛先はテスト送信先',
    testRun.plannedReplies.every(function(p) { return p.to === 'tester@example.com'; }), true);
  t.check('ドライラン（設定反映）：本来の宛先も表示', testRun.plannedReplies[0].originalTo, 'aoki.hina@example.com');
  t.check('ドライラン（設定反映）：書き込み0件', FAKE_GAS.writeLog().length, 0);

  setupSheets({ '返信モード': '自動送信' });
  t.check('ドライラン（確認なしの自動送信）：下書きで計画',
    runApplicantIntakeDryRun().settings.replyMode, '下書き');

  // ---------------- 応募フォームの回答（読み取りのみ） ----------------
  setupSheets({ '応募フォームID': 'fake-form-dry' });
  FAKE_GAS.addFormResponse('fake-form-dry', {
    id: 'resp-1', timestamp: '2026-11-22T01:00:00.000Z',
    answers: { '氏名': '回答 一郎', 'メールアドレス': 'kaito@example.com', '応募職種': '事務スタッフ（JOB-101）' }
  });
  const formDry = runApplicantIntakeDryRun();
  t.check('フォーム（ドライラン）：Gmail6件＋フォーム1件を登録予定', formDry.intake.registered, 7);
  t.check('フォーム（ドライラン）：回答を読んでも書き込みは0件', FAKE_GAS.writeLog().length, 0);

  // ---------------- 表示用ラベルの計画 ----------------
  setupSheets();
  t.check('ラベル計画：7スレッドに付ける', runApplicantIntakeDryRun().plannedLabels.length, 7);
  FAKE_GAS.setThreadLabels('demo-th-001', ['応募管理/取り込み済み', '個人用ラベル']);
  const labelReport = runApplicantIntakeDryRun();
  t.check('ラベル計画：既に付いているスレッドは対象外', labelReport.plannedLabels.length, 6);
  const th4 = labelReport.plannedLabels.find(function(p) { return p.threadId === 'demo-th-004'; });
  t.check('ラベル計画：確認待ちは2つのラベル', th4.add.join(','), '応募管理/取り込み済み,応募管理/確認待ち');
  t.check('ラベル計画：書き込み0件', FAKE_GAS.writeLog().length, 0);

  setupSheets({ '表示用ラベル': 'しない' });
  t.check('ラベル計画：設定で無効にできる', runApplicantIntakeDryRun().plannedLabels.length, 0);

  // ---------------- 担当者操作のドライラン ----------------
  setupSheets();
  const sim = simulateApplicantIntake_(
    tablesToStore_(FAKE_GAS.state.sheets),
    getDemoMails_()
  );
  const afterIntake = applyPlanToTables_(FAKE_GAS.state.sheets, storeToTables_(sim.store));
  const viewHeaders = sheetHeaders_(SHEET_NAMES.REVIEW_VIEW);
  const view = afterIntake[SHEET_NAMES.REVIEW_VIEW];
  const e4 = view.findIndex(function(r) { return r[0] === 'E004'; });
  view[e4][viewHeaders.indexOf('操作')] = '却下';
  view[e4][viewHeaders.indexOf('操作理由')] = '同一案件への重複応募';
  Object.keys(afterIntake).forEach(function(name) { FAKE_GAS.setSheet(name, afterIntake[name]); });

  const staffDry = runStaffOperationsDryRun();
  t.check('担当者操作ドライラン：1件処理', staffDry.results.length, 1);
  t.check('担当者操作ドライラン：成功', staffDry.results[0].success, true);
  t.check('担当者操作ドライラン：書き込み0件', FAKE_GAS.writeLog().length, 0);

  return t.done();
}
