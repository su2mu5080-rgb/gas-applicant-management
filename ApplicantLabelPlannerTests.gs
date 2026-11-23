/**
 * 表示用ラベルの計画のテスト
 * ローカル検証専用・Gmailへのアクセスなし
 */
function runApplicantLabelPlannerTests() {
  const t = createTestSuite_('表示用ラベルテスト');
  const settings = normalizeReplySettings_({});
  const names = buildThreadLabelNames_(settings);

  const s = createApplicantStore_();
  const mails = getDemoMails_();
  processIncomingMails_(s, mails, { jobMaster: getDemoJobMaster_() });

  const plan = planThreadLabels_(s, mails, settings);
  function planFor(threadId) {
    return plan.find(function(p) { return p.threadId === threadId; }) || { add: [], remove: [] };
  }

  t.check('ラベル名：接頭辞付き', names.registered, '応募管理/取り込み済み');
  t.check('計画：新規応募は取り込み済み', planFor('demo-th-001').add.join(','), names.registered);
  t.check('計画：確認待ちは2つ', planFor('demo-th-005').add.join(','), names.registered + ',' + names.review);
  t.check('計画：取り込みエラー', planFor('demo-th-006').add.join(','), names.error);

  // 付け済みの状態を反映すると、計画は空になる（冪等）
  const labeled = mails.map(function(m) {
    const p = planFor(m.threadId);
    return { ...m, threadLabels: p.add.concat(['個人用ラベル']) };
  });
  t.check('冪等：付け済みなら変更なし', planThreadLabels_(s, labeled, settings).length, 0);

  // 承認されたら「確認待ち」を外す
  const r1 = s.reviewQueue.find(function(r) { return r.messageId === 'demo-msg-005'; });
  approveApplicantReviewLocal_(s, r1.reviewId, '新規応募者', null, { reason: '別人と確認' });
  const afterApprove = planThreadLabels_(s, labeled, settings);
  const th5 = afterApprove.find(function(p) { return p.threadId === 'demo-th-005'; });
  t.check('承認後：確認待ちラベルを外す', th5 && th5.remove.join(','), names.review);
  t.check('承認後：取り込み済みは残す', th5 && th5.add.length, 0);
  t.check('管理対象外のラベルには触れない',
    afterApprove.every(function(p) { return p.remove.indexOf('個人用ラベル') === -1; }), true);

  // 取り込みエラーが解決したらエラーラベルを外して取り込み済みにする
  allowIntakeRetry_(s, s.intakeErrors[0].errorId, '本文を修正');
  const fixed = { ...mails[5], plainBody: mails[5].plainBody.replace('応募職種：', 'メールアドレス：eto.minato@example.com\n応募職種：') };
  processIncomingMails_(s, [fixed], { jobMaster: getDemoJobMaster_() });
  const th6 = planThreadLabels_(s, labeled, settings).find(function(p) { return p.threadId === 'demo-th-006'; });
  t.check('エラー解決後：エラーラベルを外す', th6 && th6.remove.join(','), names.error);
  t.check('エラー解決後：取り込み済みを付ける', th6 && th6.add.join(','), names.registered);

  // 同じスレッドに後から別の応募が届いた場合（ラベルはスレッド単位）
  const sameThread = createApplicantStore_();
  const first = { ...mails[0] };
  processIncomingMails_(sameThread, [first], { jobMaster: getDemoJobMaster_() });
  const followUp = {
    ...mails[0], messageId: 'demo-msg-001b',
    plainBody: mails[0].plainBody, threadLabels: [names.registered]
  };
  const mixed = [{ ...first, threadLabels: [names.registered] }, followUp];
  const beforeIntake = planThreadLabels_(sameThread, mixed, settings);
  t.check('同一スレッド：ラベルが付いていても新しいメールは取り込まれる',
    processIncomingMails_(sameThread, mixed, { jobMaster: getDemoJobMaster_() }).registered, 1);
  t.check('同一スレッド：取り込み前は変更なし', beforeIntake.length, 0);
  const afterIntake = planThreadLabels_(sameThread, mixed, settings);
  t.check('同一スレッド：再応募の確認待ちラベルを追加', afterIntake[0].add.join(','), names.review);

  t.check('無効設定：計画なし', planThreadLabels_(s, mails, { ...settings, labelEnabled: false }).length, 0);
  t.check('設定：「しない」で無効', normalizeReplySettings_({ labelEnabled: 'しない' }).labelEnabled, false);
  t.check('設定：接頭辞の前後のスラッシュを除去', normalizeReplySettings_({ labelPrefix: '/採用/' }).labelPrefix, '採用');

  const logStore = createApplicantStore_();
  recordLabelResult_(logStore, [{ threadId: 'a' }, { threadId: 'b' }], { applied: 1, failed: [{ threadId: 'b', error: '権限なし' }] });
  t.check('結果記録：一部失敗を記録', logStore.auditLog[0].result, '一部失敗');
  t.check('結果記録：計画なしなら記録しない', recordLabelResult_(logStore, [], {}), null);

  return t.done();
}
