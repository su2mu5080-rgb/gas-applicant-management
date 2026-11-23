/**
 * 取り込み処理のテスト（架空メール → 登録・確認待ち・取り込みエラー）
 * ローカル検証専用・架空データのみ
 */
function runApplicantIntakeTests() {
  const t = createTestSuite_('取り込み処理テスト');

  const s = createApplicantStore_({ clock: function() { return '2026-11-21T12:00:00+09:00'; } });
  const mails = getDemoMails_();
  const summary = processIncomingMails_(s, mails, { jobMaster: getDemoJobMaster_() });

  function resultOf(messageId) {
    const item = summary.items.find(function(i) { return i.messageId === messageId; });
    return item ? item.result : '(なし)';
  }

  t.check('件数：読み込み', summary.fetched, 7);
  t.check('件数：登録', summary.registered, 6);
  t.check('件数：返信対象', summary.replyReady, 3);
  t.check('件数：確認待ち', summary.review, 3);
  t.check('件数：取り込みエラー', summary.errors, 1);

  t.check('001：新規応募', resultOf('demo-msg-001'), '新規応募');
  t.check('002：職種名で案件を引き当てて新規応募', resultOf('demo-msg-002'), '新規応募');
  t.check('003：件名で案件を引き当てて新規応募', resultOf('demo-msg-003'), '新規応募');
  t.check('004：表記ゆれの同一人物の再応募', resultOf('demo-msg-004'), '担当者確認待ち：同一案件への再応募');
  t.check('005：同じメールで別の氏名', resultOf('demo-msg-005'), '担当者確認待ち：氏名不一致');
  t.check('006：メールアドレスなし', resultOf('demo-msg-006'), '取り込みエラー');
  t.check('007：案件を特定できない', resultOf('demo-msg-007'), '担当者確認待ち：募集案件IDなし');

  const e2 = s.applications.find(function(a) { return a.messageId === 'demo-msg-002'; });
  t.check('取り込みメモ：引き当て方法を記録', e2.intakeNote, '案件ID：職種名');
  const r7 = s.reviewQueue.find(function(r) { return r.messageId === 'demo-msg-007'; });
  t.check('取り込みメモ：特定できない理由を記録', r7.intakeNote, '案件IDを特定できません');

  t.check('取り込みエラー：1件記録', s.intakeErrors.length, 1);
  t.check('取り込みエラー：理由', s.intakeErrors[0].reason, 'メールアドレスがありません');
  t.check('取り込みエラー：状態は未対応', s.intakeErrors[0].status, '未対応');
  t.check('取り込みエラー：本文は保存しない',
    JSON.stringify(s.intakeErrors[0]).indexOf('GAS応募通知テスト（架空データ）') === -1, true);

  // ---------------- 再実行 ----------------
  const counts = [s.applicants.length, s.applications.length, s.reviewQueue.length, s.intakeErrors.length, s.auditLog.length];
  const again = processIncomingMails_(s, mails, { jobMaster: getDemoJobMaster_() });
  t.check('再実行：全件を取り込み済みとして対象外', again.skipped, 7);
  t.check('再実行：登録なし', again.registered, 0);
  t.check('再実行：データ件数が変わらない',
    JSON.stringify([s.applicants.length, s.applications.length, s.reviewQueue.length, s.intakeErrors.length, s.auditLog.length]),
    JSON.stringify(counts));

  // ---------------- 再取り込み ----------------
  const errorId = s.intakeErrors[0].errorId;
  t.check('再取り込み許可：理由なしは拒否', allowIntakeRetry_(s, errorId, '').success, false);
  t.check('再取り込み許可：成功', allowIntakeRetry_(s, errorId, '求人サイトで本文を確認した').success, true);

  const stillBroken = processIncomingMails_(s, [mails[5]], { jobMaster: getDemoJobMaster_() });
  t.check('再取り込み：直っていなければ再びエラー', stillBroken.errors, 1);
  t.check('再取り込み：エラー行を増やさない', s.intakeErrors.length, 1);
  t.check('再取り込み：状態は未対応に戻る', s.intakeErrors[0].status, '未対応');

  allowIntakeRetry_(s, errorId, '修正版を再取り込み');
  const fixed = { ...mails[5], plainBody: mails[5].plainBody.replace('応募職種：', 'メールアドレス：eto.minato@example.com\n応募職種：') };
  const resolved = processIncomingMails_(s, [fixed], { jobMaster: getDemoJobMaster_() });
  t.check('再取り込み：直っていれば登録', resolved.registered, 1);
  t.check('再取り込み：エラーは解決済み', s.intakeErrors[0].status, '解決済み');
  t.check('再取り込み：解決後の再実行は対象外',
    processIncomingMails_(s, [fixed], { jobMaster: getDemoJobMaster_() }).skipped, 1);

  // ---------------- 処理順（Gmailは新しい順に返す） ----------------
  const ordered = createApplicantStore_();
  const newestFirst = [
    { messageId: 'ord-2', threadId: 'ord-th-2', subject: '応募', date: '2026-11-21T11:00:00.000Z',
      plainBody: '氏名：順番 確認\nメールアドレス：order@example.com\n応募職種：事務スタッフ\n募集案件ID：JOB-101' },
    { messageId: 'ord-1', threadId: 'ord-th-1', subject: '応募', date: '2026-11-21T10:00:00.000Z',
      plainBody: '氏名：順番 確認\nメールアドレス：order@example.com\n応募職種：事務スタッフ\n募集案件ID：JOB-101' }
  ];
  const orderResult = processIncomingMails_(ordered, newestFirst, { jobMaster: getDemoJobMaster_() });
  t.check('処理順：先に届いた応募を新規として登録', orderResult.items[0].messageId + ':' + orderResult.items[0].result, 'ord-1:新規応募');
  t.check('処理順：後に届いた応募を再応募として判定', orderResult.items[1].result, '担当者確認待ち：同一案件への再応募');
  t.check('処理順：日時を読めないメールは末尾',
    sortMailsByReceivedAt_([{ messageId: 'x', date: '' }, { messageId: 'y', date: '2026-01-01T00:00:00Z' }])[0].messageId, 'y');
  t.check('処理順：元の配列は変更しない', newestFirst[0].messageId, 'ord-2');

  return t.done();
}
