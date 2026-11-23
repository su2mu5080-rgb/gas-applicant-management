/**
 * 不具合修正の回帰テスト（2026-11-21）
 * ローカル検証専用・架空データのみ
 *
 * 重点：誤った応募者への紐付け／二重登録／二重返信／承認できない状態からの誤承認／再実行
 */
function runApplicantBugfixRegressionTests() {
  const t = createTestSuite_('不具合修正の回帰テスト');

  function countByEmail(store, email) {
    return store.applicants.filter(function(p) { return p.email === email; }).length;
  }

  // ----------------------------------------------------------
  // P1：同じメールの応募者がいるのに「新規応募者」で承認できた
  // ----------------------------------------------------------
  (function() {
    const s = createApplicantStore_();
    const queued = registerApplicationLocal_(s, {
      name: '佐藤一郎', email: 'sato@example.com', job: '営業職', jobId: '', messageId: 'P1-001'
    });
    const later = registerApplicationLocal_(s, {
      name: '佐藤一郎', email: 'sato@example.com', job: '事務職', jobId: 'JOB002', messageId: 'P1-002'
    });
    assignApplicantJobIdLocal_(s, queued.reviewId, 'JOB001');

    const asNew = approveApplicantReviewLocal_(s, queued.reviewId, '新規応募者');
    t.check('P1：既存応募者がいる場合の新規応募者承認を拒否', asNew.success, false);
    t.check('P1：拒否後も応募者IDは1つ', countByEmail(s, 'sato@example.com'), 1);
    t.check('P1：拒否後も確認待ちを維持',
      findReviewTarget_(s, queued.reviewId).reviewStatus, '確認待ち');

    const linked = approveApplicantReviewLocal_(s, queued.reviewId, '既存応募者', later.applicantId);
    t.check('P1：既存応募者への紐付け承認は成功', linked.success, true);
    t.check('P1：紐付け先は既存の応募者ID', linked.applicantId, later.applicantId);
    t.check('P1：承認後も応募者IDは1つ', countByEmail(s, 'sato@example.com'), 1);
    t.check('P1：応募履歴は2件', s.applications.length, 2);
  })();

  // 登録済み応募者がいない確認待ちは、既存応募者への紐付けを拒否
  (function() {
    const s = createApplicantStore_();
    s.applicants.push({ applicantId: 'A001', name: '別人', email: 'other@example.com' });
    s.nextApplicantNumber = 2;
    const queued = registerApplicationLocal_(s, {
      name: '田中一郎', email: 'tanaka@example.com', job: '営業職', jobId: '', messageId: 'P1-101'
    });
    assignApplicantJobIdLocal_(s, queued.reviewId, 'JOB001');
    const wrong = approveApplicantReviewLocal_(s, queued.reviewId, '既存応募者', 'A001');
    t.check('P1：未登録の人を別人の応募者IDへ紐付けできない', wrong.success, false);
    t.check('P1：誤紐付け拒否後に応募履歴を作らない', s.applications.length, 0);
  })();

  // ----------------------------------------------------------
  // P2：応募者ID競合を「新規応募者」で承認するとIDが増えた
  // ----------------------------------------------------------
  (function() {
    const s = createApplicantStore_();
    s.applicants.push(
      { applicantId: 'A001', name: '山田太郎', email: 'yamada@example.com' },
      { applicantId: 'A002', name: '山田太郎', email: 'yamada@example.com' },
      { applicantId: 'A003', name: '鈴木花子', email: 'suzuki@example.com' }
    );
    s.nextApplicantNumber = 4;

    const conflict = registerApplicationLocal_(s, {
      name: '山田太郎', email: 'yamada@example.com', job: '事務職', jobId: 'JOB001', messageId: 'P2-001'
    });
    t.check('P2：応募者ID競合として確認待ち', conflict.decision, '担当者確認待ち：応募者ID競合');

    const asNew = approveApplicantReviewLocal_(s, conflict.reviewId, '新規応募者');
    t.check('P2：ID競合の新規応募者承認を拒否', asNew.success, false);
    t.check('P2：応募者IDを増やさない', countByEmail(s, 'yamada@example.com'), 2);

    const normal = approveApplicantReviewLocal_(s, conflict.reviewId, '通常承認');
    t.check('P2：ID競合の通常承認を拒否', normal.success, false);

    const wrongPerson = approveApplicantReviewLocal_(s, conflict.reviewId, '既存応募者', 'A003');
    t.check('P2：別メールの応募者IDへの紐付けを拒否', wrongPerson.success, false);

    const linked = approveApplicantReviewLocal_(s, conflict.reviewId, '既存応募者', 'A002');
    t.check('P2：担当者が選んだ既存IDへの紐付けは成功', linked.success, true);
    t.check('P2：紐付け先はA002', linked.applicantId, 'A002');
    t.check('P2：承認後も応募者IDは2つのまま', countByEmail(s, 'yamada@example.com'), 2);
  })();

  // ----------------------------------------------------------
  // P5：応募履歴側の確認待ち同士の重複が検出されず、両方承認できた
  // ----------------------------------------------------------
  (function() {
    const s = createApplicantStore_();
    registerApplicationLocal_(s, {
      name: '高橋美咲', email: 'misaki@example.com', job: '事務職', jobId: 'JOB001', messageId: 'P5-001'
    });
    const re1 = registerApplicationLocal_(s, {
      name: '高橋美咲', email: 'misaki@example.com', job: '事務職', jobId: 'JOB001', messageId: 'P5-002'
    });
    const re2 = registerApplicationLocal_(s, {
      name: '高橋美咲', email: 'misaki@example.com', job: '事務職', jobId: 'JOB001', messageId: 'P5-003'
    });

    const dup = findPendingDuplicateLocal_(s, findReviewTarget_(s, re1.applicationId));
    t.check('P5：応募履歴側の確認待ち重複を検出', dup.hasDuplicate, true);

    const a1 = approveApplicantReviewLocal_(s, re1.applicationId, '通常承認');
    const a2 = approveApplicantReviewLocal_(s, re2.applicationId, '通常承認');
    t.check('P5：重複疑い中は1件目を承認しない', a1.success, false);
    t.check('P5：重複疑い中は2件目も承認しない', a2.success, false);

    processApplicantReviewLocal_(s, re2.applicationId, '却下', '重複応募のため却下');
    const after = approveApplicantReviewLocal_(s, re1.applicationId, '通常承認');
    t.check('P5：片方を却下すると残りは承認できる', after.success, true);

    const ready = s.applications.filter(function(a) {
      return a.email === 'misaki@example.com' && a.replyStatus === '送信待ち';
    });
    t.check('P5：送信待ちは初回＋承認した1件の計2件', ready.length, 2);
  })();

  // 確認待ちキューと応募履歴の間の重複も検出する
  (function() {
    const s = createApplicantStore_();
    registerApplicationLocal_(s, {
      name: '伊藤大輔', email: 'ito@example.com', job: '製造職', jobId: 'JOB001', messageId: 'P5-101'
    });
    const pendingApp = registerApplicationLocal_(s, {
      name: '伊藤大輔', email: 'ito@example.com', job: '製造職', jobId: 'JOB001', messageId: 'P5-102'
    });
    s.reviewQueue.push({
      reviewId: 'R050', name: '伊藤大輔', email: 'ito@example.com', job: '製造職',
      jobId: 'JOB001', messageId: 'P5-103', reviewStatus: '確認待ち',
      decision: '担当者確認待ち：応募者ID競合'
    });
    const res = approveApplicantReviewLocal_(s, pendingApp.applicationId, '通常承認');
    t.check('P5：キューと履歴をまたぐ重複も承認しない', res.success, false);
  })();

  // ----------------------------------------------------------
  // P3：氏名の表記ゆれ・紐付け後の永続的な氏名不一致
  // ----------------------------------------------------------
  (function() {
    const s = createApplicantStore_();
    const first = registerApplicationLocal_(s, {
      name: '山田太郎', email: 'yamada@example.com', job: '事務職', jobId: 'JOB001', messageId: 'P3-001'
    });

    const halfSpace = registerApplicationLocal_(s, {
      name: '山田 太郎', email: 'yamada@example.com', job: '製造職', jobId: 'JOB002', messageId: 'P3-002'
    });
    t.check('P3：半角空白の違いは同一人物', halfSpace.decision, '別案件への応募');
    t.check('P3：同じ応募者IDに紐付く', halfSpace.applicantId, first.applicantId);

    const fullSpace = registerApplicationLocal_(s, {
      name: '山田　太郎', email: 'yamada@example.com', job: '技術職', jobId: 'JOB003', messageId: 'P3-003'
    });
    t.check('P3：全角空白の違いは同一人物', fullSpace.decision, '別案件への応募');

    const fullWidthEmail = registerApplicationLocal_(s, {
      name: '山田太郎', email: 'ＹＡＭＡＤＡ＠ｅｘａｍｐｌｅ．ｃｏｍ', job: '営業職', jobId: 'JOB004', messageId: 'P3-004'
    });
    t.check('P3：全角メールアドレスも同一人物', fullWidthEmail.applicantId, first.applicantId);
    t.check('P3：応募者マスターは1人', s.applicants.length, 1);

    const otherName = registerApplicationLocal_(s, {
      name: '山田花子', email: 'yamada@example.com', job: '事務職', jobId: 'JOB005', messageId: 'P3-005'
    });
    t.check('P3：別の氏名は引き続き氏名不一致', otherName.decision, '担当者確認待ち：氏名不一致');

    approveApplicantReviewLocal_(s, otherName.reviewId, '既存応募者', first.applicantId,
      { actor: '担当者A', reason: '旧姓と確認' });

    const nextAlias = registerApplicationLocal_(s, {
      name: '山田花子', email: 'yamada@example.com', job: '製造職', jobId: 'JOB006', messageId: 'P3-006'
    });
    t.check('P3：紐付け承認後は別名でも氏名不一致にならない', nextAlias.decision, '別案件への応募');
    t.check('P3：別名の応募も同じ応募者ID', nextAlias.applicantId, first.applicantId);

    const nextOriginal = registerApplicationLocal_(s, {
      name: '山田太郎', email: 'yamada@example.com', job: '技術職', jobId: 'JOB007', messageId: 'P3-007'
    });
    t.check('P3：紐付け承認後も本来の氏名は通常処理', nextOriginal.decision, '別案件への応募');

    const stranger = registerApplicationLocal_(s, {
      name: '山田次郎', email: 'yamada@example.com', job: '技術職', jobId: 'JOB008', messageId: 'P3-008'
    });
    t.check('P3：未確認の第三の氏名は氏名不一致', stranger.decision, '担当者確認待ち：氏名不一致');
  })();

  // ----------------------------------------------------------
  // 再実行（同一メッセージの再処理）と誤承認
  // ----------------------------------------------------------
  (function() {
    const s = createApplicantStore_();
    const queued = registerApplicationLocal_(s, {
      name: '小林拓也', email: 'kobayashi@example.com', job: '営業職', jobId: '', messageId: 'RERUN-001'
    });
    assignApplicantJobIdLocal_(s, queued.reviewId, 'JOB001');
    approveApplicantReviewLocal_(s, queued.reviewId, '新規応募者');

    const rerun = registerApplicationLocal_(s, {
      name: '小林拓也', email: 'kobayashi@example.com', job: '営業職', jobId: '', messageId: 'RERUN-001'
    });
    t.check('再実行：承認後に同じメールを再処理しても登録しない', rerun.registered, false);
    t.check('再実行：応募履歴は1件のまま', s.applications.length, 1);
    t.check('再実行：確認待ちキューは空のまま', s.reviewQueue.length, 0);

    const rerunSpaces = registerApplicationLocal_(s, {
      name: '小林拓也', email: 'kobayashi@example.com', job: '営業職', jobId: '', messageId: ' RERUN-001 '
    });
    t.check('再実行：前後空白付きのメッセージIDも同一扱い', rerunSpaces.registered, false);

    const firstApp = registerApplicationLocal_(s, {
      name: '中村愛', email: 'nakamura@example.com', job: '事務職', jobId: 'JOB009', messageId: 'RERUN-002'
    });
    const reapply = registerApplicationLocal_(s, {
      name: '中村愛', email: 'nakamura@example.com', job: '事務職', jobId: 'JOB009', messageId: 'RERUN-003'
    });
    processApplicantReviewLocal_(s, reapply.applicationId, '却下', '重複のため');
    const approveRejected = approveApplicantReviewLocal_(s, reapply.applicationId, '通常承認');
    t.check('誤承認：却下済みの応募は承認できない', approveRejected.success, false);
    t.check('誤承認：却下済みは送信対象外のまま',
      findReviewTarget_(s, reapply.applicationId).replyStatus, '送信対象外');
    t.check('誤承認：確認不要の応募は承認操作の対象外',
      approveApplicantReviewLocal_(s, firstApp.applicationId, '通常承認').success, false);
  })();

  // 判定の shouldReply は「承認後に返信対象となりうるか」。登録時は保留される
  (function() {
    const s = createApplicantStore_();
    registerApplicationLocal_(s, {
      name: '木村健', email: 'kimura@example.com', job: '事務職', jobId: 'JOB001', messageId: 'REPLY-001'
    });
    const reapply = registerApplicationLocal_(s, {
      name: '木村健', email: 'kimura@example.com', job: '事務職', jobId: 'JOB001', messageId: 'REPLY-002'
    });
    t.check('返信：同一案件への再応募は登録時に返信しない', reapply.shouldReply, false);
    t.check('返信：同一案件への再応募は送信保留', reapply.replyStatus, '送信保留');
  })();

  return t.done();
}
