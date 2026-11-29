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
  function todo(kind) { return rows(SHEET_NAMES.REVIEW_VIEW).filter(function(r) { return r.kind === kind; }); }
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
  t.check('初期設定：12シートを作成', created.length, 12);
  t.check('初期設定：顧客向けの並び順', FAKE_GAS.sheetNames().join(','), SHEET_ORDER.join(','));
  t.check('初期設定：システム用シートは非表示',
    SHEET_ORDER.filter(function(n) { return FAKE_GAS.state.hidden[n]; }).join(','),
    SHEET_ORDER.filter(isSystemSheet_).join(','));
  const homeSheet = FAKE_GAS.sheet(SHEET_NAMES.HOME);
  t.check('初期設定：はじめにの右側に操作の流れ', homeSheet[0][3], '操作の流れ（担当者がすること）');
  t.check('初期設定：要約（A〜B列）と図は同じシートに共存', homeSheet[1][0], '要対応（合計）');
  t.check('初期設定：図のタイトルは結合', FAKE_GAS.state.merges.some(function(m) {
    return m.sheet === 'はじめに' && m.row === 1 && m.col === 4;
  }), true);
  t.check('初期設定：要対応の見出しに入力例のメモ', FAKE_GAS.state.notes['要対応!1,' + (sheetHeaders_('要対応').indexOf('操作理由') + 1)].indexOf('例：') !== -1, true);
  t.check('初期設定：プルダウンに説明', FAKE_GAS.state.validations['要対応'].rule.help, OPERATION_HELP_TEXT);
  t.check('初期設定：はじめにに入力例', FAKE_GAS.sheet(SHEET_NAMES.HOME).some(function(r) {
    return r[3] === '入力例（「要対応」シートの右端の列に入力する）';
  }), true);
  t.check('初期設定：困ったときシートに内容', rows(SHEET_NAMES.TROUBLESHOOTING).length, TROUBLESHOOTING_ROWS.length);
  t.check('初期設定：困ったときは保護（警告のみ）', !!FAKE_GAS.state.protectedSheets['困ったとき'], true);
  t.check('初期設定：応募者一覧に絞り込みボタン', !!FAKE_GAS.state.filters['応募者一覧'], true);
  t.check('初期設定：はじめにに色と記号の意味', FAKE_GAS.sheet(SHEET_NAMES.HOME).some(function(r) { return r[3] === '色と記号の意味'; }), true);
  t.check('初期設定：凡例の説明は右の列を結合', FAKE_GAS.state.merges.some(function(m) { return m.sheet === 'はじめに' && m.col === 6 && m.numCols === 7; }), true);
  FAKE_GAS.state.menuItems = [];
  onOpen();
  t.check('メニュー：説明と同じ項目・同じ順', FAKE_GAS.state.menuItems.map(function(m) { return m.label; }).join(), MENU_ITEMS.map(function(m) { return m.label; }).join());
  t.check('メニュー：全ての項目の関数がある', FAKE_GAS.state.menuItems.every(function(m) { return typeof globalThis[m.fn] === 'function'; }), true);
  t.check('初期設定：はじめににメニューの使い方', FAKE_GAS.sheet(SHEET_NAMES.HOME).some(function(r) { return r[3] === 'メニュー「応募者管理」の使い方'; }), true);
  t.check('初期設定：要対応は折り返して表示', FAKE_GAS.state.wrapped['要対応'], true);
  t.check('初期設定：はじめにを開いた状態', FAKE_GAS.state.activeSheet, 'はじめに');
  t.check('初期設定：はじめにに案内を表示', rows(SHEET_NAMES.HOME).length > 5, true);
  t.check('初期設定：システム用シートは保護（警告のみ）',
    !!FAKE_GAS.state.protectedSheets['システム_返信'] && FAKE_GAS.state.protectedSheets['システム_返信'].warningOnly, true);
  t.check('初期設定：要対応は保護しない（入力するため）', FAKE_GAS.state.protectedSheets['要対応'], undefined);
  t.check('初期設定：要対応の操作はプルダウン（10種類）', FAKE_GAS.state.validations['要対応'].rule.list.length, 10);
  t.check('初期設定：要対応は種類で色分け', FAKE_GAS.state.conditionalRules['要対応'].length, 3);
  t.check('初期設定：操作履歴の変更前・変更後は隠す', FAKE_GAS.state.hiddenColumns['操作履歴'].join(','), '7,8');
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
  t.check('取り込み：要対応に応募の確認3行', todo('応募の確認').length, 3);
  t.check('取り込み：要対応に取り込みエラー1行', todo('取り込みエラー').length, 1);
  t.check('取り込み：応募者一覧に6行', rows(SHEET_NAMES.APPLICANT_LIST).length, 6);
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
  const view = todo('応募の確認');
  t.check('担当者操作：応募の確認は1行に減る', view.length, 1);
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
  t.check('宛先制限：要対応に返信の確認として表示', todo('返信の確認').length, 1);
  setCells(SHEET_NAMES.REVIEW_VIEW, blocked.outboxId, { '操作': '再処理許可', '操作理由': '下書きが作られていないことを確認' });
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

  // ---------------- 9. 旧レイアウトからの移行 ----------------
  // 新しい構成のデータを、旧レイアウト（旧シート名・返信/取り込みエラーの操作列・確認待ち一覧）に戻して再現する
  function toLegacyLayout() {
    const sheets = FAKE_GAS.state.sheets;
    const legacy = {};
    const back = {};
    Object.keys(LEGACY_SHEET_NAMES).forEach(function(from) { back[LEGACY_SHEET_NAMES[from]] = from; });
    Object.keys(sheets).forEach(function(name) {
      if (name === '要対応' || name === 'はじめに' || name === '応募者一覧') return;
      legacy[back[name] || name] = sheets[name].map(function(r) { return r.slice(); });
    });
    ['返信管理', '取り込みエラー'].forEach(function(name) {
      legacy[name] = legacy[name].map(function(r, i) { return r.concat(i === 0 ? ['操作', '操作理由', '処理結果'] : ['', '', '']); });
    });
    legacy['確認待ち一覧'] = [['種別', '対象ID', '操作', '紐付け先応募者ID', '入力案件ID', '操作理由', '処理結果'],
      ['応募履歴', 'E004', '', '', '', '', '完了：前回の結果']];
    const forms = FAKE_GAS.state.forms;
    const formCount = FAKE_GAS.state.formCount;
    FAKE_GAS.reset();
    FAKE_GAS.state.forms = forms; // 作成済みのフォームはそのまま（シートだけを旧レイアウトにする）
    FAKE_GAS.state.formCount = formCount;
    Object.keys(legacy).forEach(function(name) { FAKE_GAS.setSheet(name, legacy[name]); });
  }
  const applicationsBefore = rows(SHEET_NAMES.APPLICATIONS).length;
  const outboxBefore = rows(SHEET_NAMES.OUTBOX).length;
  const auditBefore = rows(SHEET_NAMES.AUDIT).length;
  toLegacyLayout();
  FAKE_GAS.setProps(validProps());

  let legacyError = '';
  try { runApplicantIntake(); } catch (e) { legacyError = e.message; }
  t.check('移行前：旧レイアウトでは取り込みを止めて移行を案内', legacyError.indexOf('シート構成を新しくする') !== -1, true);
  let legacySetup = '';
  try { gasSetupApplicantSheets(); } catch (e) { legacySetup = e.message; }
  t.check('移行前：初期設定も止めて二重のシートを作らない', legacySetup.indexOf('旧レイアウト') !== -1, true);

  // 実行していない操作の入力があれば、何も変更せずに止める
  FAKE_GAS.state.sheets['返信管理'][1][sheetHeaders_(SHEET_NAMES.OUTBOX).length] = '取消';
  const writesBeforeAbort = FAKE_GAS.writeLog().length;
  let abort = '';
  try { gasMigrateSheetLayout(); } catch (e) { abort = e.message; }
  t.check('移行：未実行の操作入力があれば中止', abort.indexOf('返信管理 2行目') !== -1, true);
  t.check('移行：中止したときは何も変更しない', FAKE_GAS.writeLog().length, writesBeforeAbort);
  FAKE_GAS.state.sheets['返信管理'][1][sheetHeaders_(SHEET_NAMES.OUTBOX).length] = '';

  FAKE_GAS.setProps(Object.assign(validProps(), { VERIFY_WRITE_UNTIL: '' }));
  expectLocked('移行：安全ロックの条件を満たさなければ停止', function() { gasMigrateSheetLayout(); }, '期限');
  FAKE_GAS.setProps(validProps());

  const migrated = gasMigrateSheetLayout();
  t.check('移行：完了', migrated.migrated, true);
  t.check('移行：新しい並び順', FAKE_GAS.sheetNames().join(','), SHEET_ORDER.join(','));
  t.check('移行：応募履歴を引き継ぐ', rows(SHEET_NAMES.APPLICATIONS).length, applicationsBefore);
  t.check('移行：返信を引き継ぐ', rows(SHEET_NAMES.OUTBOX).length, outboxBefore);
  t.check('移行：操作履歴を引き継ぐ', rows(SHEET_NAMES.AUDIT).length, auditBefore);
  t.check('移行：返信の操作列を削除', FAKE_GAS.sheet(SHEET_NAMES.OUTBOX)[0].length, sheetHeaders_(SHEET_NAMES.OUTBOX).length);
  t.check('移行：取り込みエラーの操作列を削除',
    FAKE_GAS.sheet(SHEET_NAMES.INTAKE_ERRORS)[0].length, sheetHeaders_(SHEET_NAMES.INTAKE_ERRORS).length);
  t.check('移行：確認待ち一覧を削除', FAKE_GAS.sheet('確認待ち一覧'), undefined);
  t.check('移行：応募者一覧を作成して表示', rows(SHEET_NAMES.APPLICANT_LIST).length, applicationsBefore + rows(SHEET_NAMES.REVIEW).length);
  t.check('移行：はじめにを作成して表示', rows(SHEET_NAMES.HOME).length > 5, true);
  t.check('移行：もう一度実行しても変更なし', gasMigrateSheetLayout().migrated, false);
  t.check('移行後：取り込みが動く', runApplicantIntake().intake.registered, 0);

  // ---------------- 10. 表示用シートの見出しの名前変更 ----------------
  const todoSheet = FAKE_GAS.sheet(SHEET_NAMES.REVIEW_VIEW);
  const dupCol = sheetHeaders_(SHEET_NAMES.REVIEW_VIEW).indexOf('確認待ちの重複（承認前に片方を却下）');
  todoSheet[0][dupCol] = '重複の疑い';
  t.check('見出し変更：以前の列名のままでも取り込める', runApplicantIntake().intake.registered, 0);
  gasSetupApplicantSheets();
  t.check('見出し変更：初期設定で新しい列名に書き換える', FAKE_GAS.sheet(SHEET_NAMES.REVIEW_VIEW)[0][dupCol], '確認待ちの重複（承認前に片方を却下）');
  const guideRows = buildHomeFlowGuide_().rows.length;
  t.check('フロー図：初期設定を繰り返しても図は1つ（描き直し）',
    FAKE_GAS.sheet(SHEET_NAMES.HOME).filter(function(r) { return r[3] === '操作の流れ（担当者がすること）'; }).length, 1);
  t.check('フロー図：保存しても図は消えない', (function() {
    runApplicantIntake();
    return FAKE_GAS.sheet(SHEET_NAMES.HOME)[guideRows - 1][3].indexOf('※') === 0;
  })(), true);
  // 古い説明の設定シートでも、初期設定で説明（C列）だけを最新にする。値（B列）は変えない
  const settingsSheet = FAKE_GAS.sheet(SHEET_NAMES.SETTINGS);
  const modeRow = settingsSheet.findIndex(function(r) { return r[0] === '返信モード'; });
  settingsSheet[modeRow][2] = '下書き／自動送信／停止（既定：下書き）';
  const modeValue = settingsSheet[modeRow][1];
  gasSetupApplicantSheets();
  t.check('設定の説明：最新の入力例に更新', FAKE_GAS.sheet(SHEET_NAMES.SETTINGS)[modeRow][2].indexOf('例：') !== -1, true);
  t.check('設定の説明：値はそのまま', FAKE_GAS.sheet(SHEET_NAMES.SETTINGS)[modeRow][1], modeValue);
  t.check('設定の説明：同じなら書き込まない', gasSyncSettingRows_(SpreadsheetApp.getActiveSpreadsheet()).notes, 0);
  // 古い設定シート（新しい項目がない）でも、初期設定で行を追加する。既存の値は変えない
  const noticeRow = FAKE_GAS.sheet(SHEET_NAMES.SETTINGS).findIndex(function(r) { return r[0] === '要対応の通知先'; });
  FAKE_GAS.sheet(SHEET_NAMES.SETTINGS).splice(noticeRow, 2);
  const settingSync = gasSyncSettingRows_(SpreadsheetApp.getActiveSpreadsheet());
  t.check('設定の行：足りない項目を追加', settingSync.added.join(), '要対応の通知先,通知の時刻（時）');
  t.check('設定の行：既存の値はそのまま', FAKE_GAS.sheet(SHEET_NAMES.SETTINGS)[modeRow][1], modeValue);
  t.check('設定の行：もう一度実行しても増えない', gasSyncSettingRows_(SpreadsheetApp.getActiveSpreadsheet()).added.length, 0);
  t.check('設定：返信モードはプルダウン', FAKE_GAS.state.validations['設定'] !== undefined, true);
  t.check('見出し変更：データ用シートの見出しはそのまま', FAKE_GAS.sheet(SHEET_NAMES.APPLICATIONS)[0][0], '応募ID');

  // ---------------- 11. 担当者操作の確認画面 ----------------
  const pendingTodo = todo('取り込みエラー')[0];
  FAKE_GAS.state.alerts = [];
  FAKE_GAS.state.nextAnswer = 'NO';
  t.check('確認画面：操作がなければ実行しない', menuRunStaffOperations(), null);
  t.check('確認画面：操作がないと案内', FAKE_GAS.state.alerts[0].message.indexOf('実行する操作がありません') === 0, true);
  setCells(SHEET_NAMES.REVIEW_VIEW, pendingTodo.targetId, { '操作': '対象外にする', '操作理由': '' });
  FAKE_GAS.state.alerts = [];
  menuRunStaffOperations();
  t.check('確認画面：エラーになる見込みを事前に表示', FAKE_GAS.state.alerts[0].message.indexOf('エラーになる見込み') !== -1, true);
  setCells(SHEET_NAMES.REVIEW_VIEW, pendingTodo.targetId, { '操作': '対象外にする', '操作理由': '営業メールのため' });
  const writesBeforeConfirm = FAKE_GAS.writeLog().length;
  FAKE_GAS.state.alerts = [];
  t.check('確認画面：「いいえ」なら実行しない', menuRunStaffOperations(), null);
  t.check('確認画面：件数と操作を表示', FAKE_GAS.state.alerts[0].message.indexOf('次の 1件の操作を実行します') === 0 &&
    FAKE_GAS.state.alerts[0].message.indexOf('対象外にする：1件') !== -1, true);
  t.check('確認画面：「いいえ」なら何も書き込まない', FAKE_GAS.writeLog().length, writesBeforeConfirm);
  FAKE_GAS.state.nextAnswer = 'YES';
  const confirmed = menuRunStaffOperations();
  t.check('確認画面：「はい」で実行', confirmed && confirmed.results[0].success, true);
  t.check('対象外にする：要対応から消える', todo('取り込みエラー').length, 0);
  t.check('対象外にする：はじめにの件数も0件', rows(SHEET_NAMES.HOME)[0].value.indexOf('0件') === 0, true);
  FAKE_GAS.state.nextAnswer = undefined;

  // ---------------- 12. 定期実行の開始・停止 ----------------
  FAKE_GAS.state.triggers = [];
  t.check('定期実行：最初は停止中', gasScheduleStatus().running, false);
  const started = gasStartScheduledIntake();
  t.check('定期実行：開始で1つ登録', FAKE_GAS.state.triggers.length, 1);
  t.check('定期実行：呼ぶ関数は runApplicantIntake（メニュー用ではない）', FAKE_GAS.state.triggers[0].getHandlerFunction(), 'runApplicantIntake');
  t.check('定期実行：1時間ごと', FAKE_GAS.state.triggers[0].spec.everyHours, 1);
  t.check('定期実行：開始時に返信の方法を表示', started.lines[1].indexOf('返信の方法：') === 0, true);
  gasStartScheduledIntake();
  t.check('定期実行：2回押しても1つだけ（二重に動かない）', FAKE_GAS.state.triggers.length, 1);
  t.check('定期実行：状態は動作中', gasScheduleStatus().running, true);
  FAKE_GAS.setProps(Object.assign(validProps(), { VERIFY_WRITE_UNTIL: '' }));
  expectLocked('定期実行：期限切れでは開始できない', function() { gasStartScheduledIntake(); }, '期限');
  t.check('定期実行：状態の確認は安全ロック中でもできる（読み取りのみ）', gasScheduleStatus().running, true);
  FAKE_GAS.setProps(validProps());
  t.check('定期実行：停止', gasStopScheduledIntake().lines[0].indexOf('停止しました（1件）') !== -1, true);
  t.check('定期実行：停止後は0件', FAKE_GAS.state.triggers.length, 0);

  // ---------------- 13. 要対応のお知らせ（実際の送信経路） ----------------
  // 要対応を1件作る：取り込みエラーになるメールを追加
  FAKE_GAS.setMails(getDemoMails_().concat([{ messageId: 'notice-err-001', threadId: 'th-notice', subject: 'ご案内', plainBody: '営業のご案内です', from: 'x@example.com', date: '2026-11-26T00:00:00.000Z' }]));
  setSetting('要対応の通知先', 'someone-else@example.com');
  FAKE_GAS.state.sent = [];
  const noticeSentBefore = FAKE_GAS.state.sent.length;
  // 時刻を固定して確かめる（日本時間 8:30 と 10:00）。安全ロックの期限もその時刻を基準に設定し直す
  const realDateNow = Date.now;
  const fixNow = function(iso) {
    const fixed = Date.parse(iso);
    Date.now = function() { return fixed; };
    FAKE_GAS.setProps(validProps());
  };
  try {
    fixNow('2026-11-26T08:30:00+09:00');
    t.check('お知らせ：日本時間9時前は送らない', runApplicantIntake().notice.reason, '通知の時刻前');
    fixNow('2026-11-26T10:00:00+09:00');
    const noticeRun = runApplicantIntake();
    t.check('お知らせ：テスト送信先以外へは安全ロックで送らない', noticeRun.notice.sent !== true && /安全ロック/.test(noticeRun.notice.error || ''), true);
    t.check('お知らせ：送れなくても同じ日に何度も試さない（送った日を先に記録）',
      FAKE_GAS.state.props.TODO_NOTICE_LAST_DATE, '2026-11-26');
    delete FAKE_GAS.state.props.TODO_NOTICE_LAST_DATE;
    setSetting('要対応の通知先', validProps().VERIFY_TEST_RECIPIENT);
    const okRun = runApplicantIntake();
    t.check('お知らせ：テスト送信先には送る', okRun.notice.sent, true);
    t.check('お知らせ：1通だけ', FAKE_GAS.state.sent.length - noticeSentBefore, 1);
    t.check('お知らせ：件名に件数', FAKE_GAS.state.sent[FAKE_GAS.state.sent.length - 1].subject.indexOf('【応募者管理】要対応が') === 0, true);
    t.check('お知らせ：同じ日の次の実行では送らない', runApplicantIntake().notice.reason, '今日は送信済み');
    fixNow('2026-11-27T10:00:00+09:00');
    t.check('お知らせ：翌日はまた送る', runApplicantIntake().notice.sent, true);
  } finally {
    Date.now = realDateNow;
    FAKE_GAS.setProps(validProps());
  }
  setSetting('要対応の通知先', '');

  return t.done();
}
