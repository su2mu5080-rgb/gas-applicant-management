/**
 * Googleフォームからの応募の取り込みテスト
 * ローカル検証専用・架空データのみ（メモリ上のシートで、本番と同じ処理の流れを実行）
 */
function runApplicantFormIntakeTests() {
  const t = createTestSuite_('フォーム取り込みテスト');

  function response(id, minute, name, email, choice) {
    const answers = {};
    answers['氏名'] = name;
    answers['メールアドレス'] = email;
    answers['応募職種'] = choice;
    return {
      responseId: id,
      timestamp: new Date(Date.UTC(2026, 10, 22, 0, minute)).toISOString(),
      answers: answers
    };
  }

  // ---------------- 選択肢と変換 ----------------
  const choices = buildFormJobChoices_(getDemoJobMaster_());
  t.check('選択肢：有効な案件のみ3件', choices.length, 3);
  t.check('選択肢：職種名（案件ID）の形', choices[0], '事務スタッフ（JOB-101）');
  t.check('選択肢の解析：案件ID', parseFormJobChoice_('製造スタッフ（JOB-102）').jobId, 'JOB-102');
  t.check('選択肢の解析：職種名', parseFormJobChoice_('製造スタッフ（JOB-102）').job, '製造スタッフ');
  t.check('選択肢の解析：半角括弧', parseFormJobChoice_('営業職 (JOB-103)').jobId, 'JOB-103');
  t.check('選択肢の解析：括弧なしは職種名のみ', parseFormJobChoice_('その他').jobId, '');

  const ok = formResponseToIntakeItem_(response('r1', 1, ' 前田 結 ', 'Yui.Maeda@Example.com', '事務スタッフ（JOB-101）'));
  t.check('変換：メッセージIDは form-回答ID', ok.messageId, 'form-r1');
  t.check('変換：解析済み', ok.parsed.ok, true);
  t.check('変換：氏名の前後空白を除去', ok.parsed.applicant.name, '前田 結');
  t.check('変換：メールを小文字化', ok.parsed.applicant.email, 'yui.maeda@example.com');
  t.check('変換：受付窓口を記録', ok.source, '受付：応募フォーム');

  const bad = formResponseToIntakeItem_(response('r9', 9, '', 'not-mail', ''));
  t.check('変換：不備を検出', bad.parsed.ok, false);
  t.check('変換：不備の内容', bad.parsed.errors.join('／'), '氏名がありません／メールアドレスの形式が不正です／応募職種がありません');

  // ---------------- 取り込み（Gmailと混在） ----------------
  const wb = createInMemoryWorkbook_({
    mails: [{
      messageId: 'g-1', threadId: 'g-th-1', subject: '【GAS応募通知テスト】事務スタッフ',
      from: 'notify@jobs.example.com', date: new Date(Date.UTC(2026, 10, 22, 0, 5)).toISOString(),
      plainBody: buildDemoMailBody_({ '氏名': '前田 結', 'メールアドレス': 'yui.maeda@example.com', '応募職種': '営業職', '募集案件ID': 'JOB-103' })
    }],
    formResponses: [
      response('r1', 1, '前田 結', 'yui.maeda@example.com', '事務スタッフ（JOB-101）'),
      response('r2', 2, '小川 湊', 'minato.ogawa@example.com', '製造スタッフ（JOB-102）'),
      response('r3', 3, '小川 湊', 'minato.ogawa@example.com', '製造スタッフ（JOB-102）'),
      response('r4', 4, '入力 不備', 'not-mail', '事務スタッフ（JOB-101）')
    ]
  });

  const off = runIntakeWorkflow_(wb.io);
  t.check('フォームID未設定：回答は取り込まない', off.intake.registered, 1);
  t.check('フォームID未設定：フォームを読まない', wb.state.formReads, 0);

  wb.setSetting('応募フォームID', 'form-test-1');
  const run1 = runIntakeWorkflow_(wb.io);
  function resultOf(id) {
    const item = run1.intake.items.find(function(i) { return i.messageId === id; });
    return item ? item.result : '(なし)';
  }
  t.check('取り込み：先にGmailで登録済みの人のフォーム応募は別案件', resultOf('form-r1'), '別案件への応募');
  t.check('取り込み：フォームの2人目', resultOf('form-r2'), '新規応募');
  t.check('取り込み：同じ人の同じ案件への再送信は確認待ち', resultOf('form-r3'), '担当者確認待ち：同一案件への再応募');
  t.check('取り込み：形式不正のメールは取り込みエラー', resultOf('form-r4'), '取り込みエラー');

  const applicants = wb.rows(SHEET_NAMES.APPLICANTS);
  t.check('窓口をまたぐ：Gmailとフォームの同じ人は同じ応募者ID',
    applicants.filter(function(a) { return a.email === 'yui.maeda@example.com'; }).length, 1);
  const yuiApps = wb.rows(SHEET_NAMES.APPLICATIONS).filter(function(a) { return a.email === 'yui.maeda@example.com'; });
  t.check('窓口をまたぐ：応募は2件（Gmail・フォーム）', yuiApps.length, 2);
  const formApp = yuiApps.find(function(a) { return a.messageId === 'form-r1'; });
  t.check('窓口をまたぐ：フォーム分は別案件への応募', formApp.decision, '別案件への応募');
  t.check('取り込みメモ：受付窓口を記録', formApp.intakeNote.indexOf('受付：応募フォーム') === 0, true);

  const drafts = wb.state.outgoing.filter(function(o) { return o.type === '下書き'; });
  t.check('返信：Gmail1件＋フォーム新規2件の下書き', drafts.length, 3);
  t.check('返信：フォームの応募者宛て',
    drafts.some(function(d) { return d.to === 'minato.ogawa@example.com'; }), true);
  t.check('返信：確認待ち・取り込みエラーには返信しない',
    drafts.every(function(d) { return d.to !== 'not-mail'; }), true);
  t.check('ラベル：フォームの応募にはGmailのラベルを付けない',
    Object.keys(wb.state.threadLabels).every(function(id) { return id.indexOf('g-th') === 0; }), true);

  const errors = wb.rows(SHEET_NAMES.INTAKE_ERRORS);
  t.check('取り込みエラー：フォーム回答の不備を記録', errors.length === 1 && errors[0].messageId, 'form-r4');
  t.check('取り込みエラー：件名に応募フォーム', errors[0].subject, '応募フォーム');

  // ---------------- 再実行 ----------------
  const run2 = runIntakeWorkflow_(wb.io);
  t.check('再実行：登録なし', run2.intake.registered, 0);
  t.check('再実行：下書きは増えない', wb.state.outgoing.length, 3);
  t.check('再実行：取り込み済みの回答は渡さない', run2.intake.fetched, 1);

  // ---------------- 送信後に案件を無効にした場合 ----------------
  const jobs = wb.state.tables[SHEET_NAMES.JOBS];
  jobs.find(function(r) { return r[0] === 'JOB-102'; })[3] = false;
  wb.addFormResponses([response('r5', 10, '後藤 葵', 'aoi.goto@example.com', '製造スタッフ（JOB-102）')]);
  const run3 = runIntakeWorkflow_(wb.io);
  t.check('無効な案件：自動では確定せず確認待ち', run3.intake.items[0].result, '担当者確認待ち：募集案件IDなし');
  const queued = wb.rows(SHEET_NAMES.REVIEW).find(function(r) { return r.messageId === 'form-r5'; });
  t.check('無効な案件：理由を取り込みメモに残す', queued.intakeNote.indexOf('「募集案件」シートにないか無効') !== -1, true);

  return t.done();
}
