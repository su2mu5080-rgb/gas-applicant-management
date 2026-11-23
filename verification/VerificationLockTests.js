/**
 * 検証用の安全ロックと、GASの書き込み経路のテスト（ダミーGAS環境）
 *
 * run-tests.cjs が、ダミーサービス＋業務ロジック＋検証用ロック（verification/VerificationSafetyLock.js）
 * を読み込んだ専用の環境で実行する。本番の安全ロック（コード.gs.txt）はこの環境には読み込まない。
 *
 * ダミーのシートは setValues で実際に書き換わるため、GasAdapters.gs の書き込み処理
 * （初期設定・全件書き換え・追記・ラベル付け・下書き作成・送信）を通しで確認できる。
 */
function runVerificationLockTests() {
  const t = createTestSuite_('検証用ロック・書き込み経路テスト');
  const HOUR = 3600 * 1000;
  const now = Date.now();
  const TESTER = 'tester@example.com';

  // ---------------- 判定（純粋関数） ----------------
  const ok = { registeredId: 'S1', activeId: 'S1', untilText: new Date(now + 2 * HOUR).toISOString(), nowMs: now, testRecipient: TESTER };
  function judge(extra) { return evaluateVerificationLock_(Object.assign({}, ok, extra)); }

  t.check('判定：条件を満たせば許可', judge({ functionName: 'gasWriteTables_' }), '');
  t.check('判定：検証用IDが未設定なら停止', judge({ registeredId: '' }), '検証用スプレッドシートIDが未設定');
  t.check('判定：別のスプレッドシートなら停止', judge({ activeId: 'S2' }), '検証用スプレッドシートではない');
  t.check('判定：期限が未設定なら停止', judge({ untilText: '' }), '書き込み許可の期限が未設定または不正');
  t.check('判定：期限切れなら停止', judge({ untilText: new Date(now - 1000).toISOString() }), '書き込み許可の期限切れ');
  t.check('判定：25時間後の期限は長すぎるため停止',
    judge({ untilText: new Date(now + 25 * HOUR).toISOString() }).indexOf('期限が長すぎる') !== -1, true);
  t.check('判定：テスト送信先宛ての下書きは許可', judge({ functionName: 'gasCreateDraft_', to: 'Tester@Example.com' }), '');
  t.check('判定：応募者本人宛ての下書きは停止', judge({ functionName: 'gasCreateDraft_', to: 'aoki.hina@example.com' }), 'テスト送信先以外への下書き・送信');
  t.check('判定：テスト送信先が未設定なら送信停止', judge({ functionName: 'gasSendEmail_', to: TESTER, testRecipient: '' }), 'テスト送信先が未設定');
  t.check('判定：宛先なしの送信は停止', judge({ functionName: 'gasSendEmail_' }), 'テスト送信先以外への下書き・送信');

  // ---------------- ダミーGAS環境での準備 ----------------
  function validProps() {
    return {
      VERIFY_SPREADSHEET_ID: 'fake-sheet-id',
      VERIFY_WRITE_UNTIL: new Date(Date.now() + 2 * HOUR).toISOString(),
      VERIFY_TEST_RECIPIENT: TESTER
    };
  }
  function expectLocked(label, fn, reasonPart) {
    let message = '';
    try { fn(); } catch (e) { message = String(e && e.message); }
    t.check(label, message.indexOf('安全ロック') === 0 && message.indexOf(reasonPart) !== -1, true);
  }
  function rows(name) { return rowsToObjects_(name, FAKE_GAS.state.sheets[name]); }
  function setCells(name, id, values) {
    const headers = sheetHeaders_(name);
    const row = FAKE_GAS.state.sheets[name].find(function(r, i) { return i > 0 && r[0] === id; });
    Object.keys(values).forEach(function(h) { row[headers.indexOf(h)] = values[h]; });
  }
  function setSetting(label, value) {
    const row = FAKE_GAS.state.sheets[SHEET_NAMES.SETTINGS].find(function(r) { return r[0] === label; });
    row[1] = value;
  }

  // 条件を満たさない状態では、初期設定も止まる
  FAKE_GAS.reset();
  FAKE_GAS.setMails(getDemoMails_());
  expectLocked('ロック：プロパティ未設定では初期設定も停止', function() { gasSetupApplicantSheets(); }, '未設定');
  FAKE_GAS.setProps(Object.assign(validProps(), { VERIFY_SPREADSHEET_ID: 'another-sheet' }));
  expectLocked('ロック：別のスプレッドシートIDでは停止', function() { gasSetupApplicantSheets(); }, '検証用スプレッドシートではない');
  t.check('ロック：停止中はダミー環境に書き込まない', FAKE_GAS.writeLog().length, 0);

  // ---------------- 1. 初期設定 ----------------
  FAKE_GAS.setProps(validProps());
  const created = gasSetupApplicantSheets();
  t.check('初期設定：9シートを作成', created.length, 9);
  t.check('初期設定：見出しを書き込む', FAKE_GAS.state.sheets[SHEET_NAMES.APPLICATIONS][0][0], '応募ID');
  t.check('初期設定：もう一度実行しても既存シートは変更しない', gasSetupApplicantSheets().length, 0);
  FAKE_GAS.setSheet(SHEET_NAMES.JOBS, [sheetHeaders_(SHEET_NAMES.JOBS)].concat(
    getDemoJobMaster_().map(function(j) { return [j.jobId, j.jobName, j.subjectKeyword, j.active]; })
  ));
  setSetting('テスト送信先', TESTER);
  t.check('ロック状態表示：許可中', showVerificationLockStatus().allowed, true);

  // ---------------- 2. 取り込み（下書きモード） ----------------
  const run1 = runApplicantIntake();
  t.check('取り込み：登録6件', run1.intake.registered, 6);
  t.check('取り込み：結果を読める形で返す', run1.lines[0].indexOf('取り込み：登録6件') === 0, true);
  menuRunIntake();
  const intakeAlert = FAKE_GAS.alerts()[FAKE_GAS.alerts().length - 1];
  t.check('メニュー：ダイアログに読める結果を表示', intakeAlert.message.indexOf('取り込み：登録0件') === 0, true);
  t.check('取り込み：応募履歴シートに4行', rows(SHEET_NAMES.APPLICATIONS).length, 4);
  t.check('取り込み：確認待ち一覧に3行', rows(SHEET_NAMES.REVIEW_VIEW).length, 3);
  t.check('取り込み：下書き3件', FAKE_GAS.state.drafts.length, 3);
  t.check('取り込み：下書きは全てテスト送信先宛て',
    FAKE_GAS.state.drafts.every(function(d) { return d.to === TESTER; }), true);
  t.check('取り込み：送信は0件', FAKE_GAS.state.sent.length, 0);
  t.check('取り込み：返信管理は下書き作成済み',
    rows(SHEET_NAMES.OUTBOX).filter(function(o) { return o.status === '下書き作成済み'; }).length, 3);
  t.check('取り込み：下書きIDを記録', rows(SHEET_NAMES.OUTBOX)[0].draftId, 'fake-draft-1');
  t.check('取り込み：ラベルを3種類作成', FAKE_GAS.state.createdLabels.length, 3);
  t.check('取り込み：7スレッドにラベル', Object.keys(FAKE_GAS.state.threadLabels).length, 7);
  t.check('取り込み：操作履歴を追記', rows(SHEET_NAMES.AUDIT).length > 0, true);

  // ---------------- 3. 再実行 ----------------
  const auditCount = rows(SHEET_NAMES.AUDIT).length;
  const bodyReadsBefore = FAKE_GAS.state.bodyReads;
  const writesBefore = FAKE_GAS.writeLog().filter(function(w) { return w.kind === 'setValues'; }).length;
  const run2 = runApplicantIntake();
  t.check('再実行：取り込み済みメールの本文は読まない', FAKE_GAS.state.bodyReads, bodyReadsBefore);
  t.check('再実行：変更がなければシートに書き込まない',
    FAKE_GAS.writeLog().filter(function(w) { return w.kind === 'setValues'; }).length, writesBefore);
  t.check('再実行：登録なし', run2.intake.registered, 0);
  t.check('再実行：下書きは増えない', FAKE_GAS.state.drafts.length, 3);
  t.check('再実行：操作履歴は増えない', rows(SHEET_NAMES.AUDIT).length, auditCount);

  // ---------------- 4. 担当者操作 ----------------
  setCells(SHEET_NAMES.REVIEW_VIEW, 'E004', { '操作': '却下', '操作理由': '同一案件への重複応募' });
  setCells(SHEET_NAMES.REVIEW_VIEW, 'R001', { '操作': '承認：既存応募者に紐付け', '紐付け先応募者ID': 'A002', '操作理由': '本人確認済み' });
  setCells(SHEET_NAMES.REVIEW_VIEW, 'R002', { '操作': '案件ID設定', '入力案件ID': 'JOB-101' });
  const staff = runStaffOperations();
  t.check('担当者操作：3件成功', staff.results.filter(function(r) { return r.success; }).length, 3);
  t.check('担当者操作：担当者のメールを記録',
    rows(SHEET_NAMES.AUDIT).some(function(l) { return l.actor === 'staff@example.com'; }), true);
  const view = rows(SHEET_NAMES.REVIEW_VIEW);
  t.check('担当者操作：一覧は1行に減る', view.length, 1);
  t.check('担当者操作：処理結果を表示', view[0].inputResult.indexOf('完了：') === 0, true);

  setCells(SHEET_NAMES.REVIEW_VIEW, 'R002', { '操作': '承認：新規応募者として登録', '操作理由': '新しい応募者' });
  runStaffOperations();
  runApplicantIntake();
  t.check('承認後の取り込み：下書きは累計5件', FAKE_GAS.state.drafts.length, 5);
  t.check('承認後の取り込み：確認待ちラベルを外す',
    FAKE_GAS.state.threadLabels['demo-th-005'].join(','), '応募管理/取り込み済み');

  // ---------------- 5. テスト送信先を外すと応募者本人宛ては停止 ----------------
  setSetting('テスト送信先', '');
  FAKE_GAS.state.mails.push({
    messageId: 'v-001', threadId: 'v-th-001', subject: '【GAS応募通知テスト】事務スタッフ',
    from: 'notify@jobs.example.com', date: '2026-11-21T01:00:00.000Z',
    plainBody: buildDemoMailBody_({ '氏名': '検証 太郎', 'メールアドレス': 'kensho@example.com', '応募職種': '事務スタッフ' })
  });
  const run3 = runApplicantIntake();
  t.check('宛先制限：応募者本人宛ては作成しない', FAKE_GAS.state.drafts.length, 5);
  t.check('宛先制限：結果は要確認', run3.dispatch.unknown, 1);
  const blocked = rows(SHEET_NAMES.OUTBOX).find(function(o) { return o.to === 'kensho@example.com'; });
  t.check('宛先制限：理由を記録', blocked.error.indexOf('テスト送信先以外') !== -1, true);

  // ---------------- 6. 自動送信（テスト送信先宛て） ----------------
  setSetting('テスト送信先', TESTER);
  setSetting('返信モード', '自動送信');
  setSetting('自動送信の確認', '確認済み');
  setCells(SHEET_NAMES.OUTBOX, blocked.outboxId, { '操作': '再処理許可', '操作理由': '下書きが作られていないことを確認' });
  runStaffOperations();
  const run4 = runApplicantIntake();
  t.check('自動送信：再処理を許可した1件を送信', run4.dispatch.sent, 1);
  t.check('自動送信：テスト送信先宛て', FAKE_GAS.state.sent[0].to, TESTER);
  t.check('自動送信：件名に[テスト]', FAKE_GAS.state.sent[0].subject.indexOf('[テスト] ') === 0, true);
  t.check('自動送信：下書き済みは再送しない', FAKE_GAS.state.sent.length, 1);

  // ---------------- 7. 期限切れで自動的に停止 ----------------
  FAKE_GAS.setProps(Object.assign(validProps(), { VERIFY_WRITE_UNTIL: new Date(Date.now() - 1000).toISOString() }));
  const before = FAKE_GAS.writeLog().length;
  expectLocked('期限切れ：取り込みを停止', function() { runApplicantIntake(); }, '期限切れ');
  expectLocked('期限切れ：担当者操作を停止', function() { runStaffOperations(); }, '期限切れ');
  t.check('期限切れ：書き込みは増えない', FAKE_GAS.writeLog().length, before);
  t.check('期限切れ：ドライランは動く', runApplicantIntakeDryRun().intake.skipped > 0, true);
  t.check('ロック状態表示：停止中', showVerificationLockStatus().allowed, false);

  // ---------------- 8. 応募フォームの作成と取り込み ----------------
  expectLocked('フォーム：期限切れでは作成しない', function() { gasCreateApplicationForm(); }, '期限切れ');
  FAKE_GAS.setProps(validProps());

  // 古い設定シート（「応募フォームID」の行がない）を想定して行を消す
  FAKE_GAS.state.sheets[SHEET_NAMES.SETTINGS] = FAKE_GAS.state.sheets[SHEET_NAMES.SETTINGS]
    .filter(function(r) { return r[0] !== '応募フォームID'; });

  const formResult = gasCreateApplicationForm();
  const createdForm = FAKE_GAS.form(formResult.formId);
  t.check('フォーム：質問は3つ', createdForm.items.length, 3);
  t.check('フォーム：質問の順番', createdForm.items.map(function(i) { return i.title; }).join(','), '氏名,メールアドレス,応募職種');
  t.check('フォーム：全て必須', createdForm.items.every(function(i) { return i.required; }), true);
  t.check('フォーム：メールアドレスに形式チェック', !!createdForm.items[1].validation, true);
  t.check('フォーム：職種は案件マスターの有効な案件', createdForm.items[2].choices.join(','),
    '事務スタッフ（JOB-101）,製造スタッフ（JOB-102）,営業職（JOB-103）');
  const formIdRow = FAKE_GAS.state.sheets[SHEET_NAMES.SETTINGS].find(function(r) { return r[0] === '応募フォームID'; });
  t.check('フォーム：設定シートにIDを登録（行がなければ追加）', formIdRow && formIdRow[1], formResult.formId);

  let again = '';
  try { gasCreateApplicationForm(); } catch (e) { again = e.message; }
  t.check('フォーム：二重に作成しない', again.indexOf('作成済み') !== -1, true);

  FAKE_GAS.addFormResponse(formResult.formId, {
    id: 'resp-a', timestamp: new Date().toISOString(),
    answers: { '氏名': 'フォーム 一郎', 'メールアドレス': 'form.ichiro@example.com', '応募職種': '製造スタッフ（JOB-102）' }
  });
  const sentBefore = FAKE_GAS.state.sent.length;
  const formRun = runApplicantIntake();
  t.check('フォーム：回答を取り込んで登録', formRun.intake.registered, 1);
  t.check('フォーム：返信はテスト送信先宛てのみ', FAKE_GAS.state.sent.slice(sentBefore).every(function(m) { return m.to === TESTER; }), true);
  t.check('フォーム：返信は1件', FAKE_GAS.state.sent.length - sentBefore, 1);
  t.check('フォーム：再実行で重複しない', runApplicantIntake().intake.registered, 0);

  FAKE_GAS.state.sheets[SHEET_NAMES.JOBS].push(['JOB-104', '経理スタッフ', '経理', true]);
  const synced = gasSyncFormJobChoices();
  t.check('フォーム：案件の追加を選択肢に反映', synced.choices.length, 4);
  t.check('フォーム：フォームの選択肢も更新', createdForm.items[2].choices.length, 4);

  return t.done();
}
