
/**
 * 募集案件ID設定から正式承認までの連携テスト
 * ローカル検証専用・架空データのみ
 */
function runApplicantJobApprovalFlowTests() {
  const store = createApplicantStore_();
  let passed = 0;
  let total = 0;

  function check(name, actual, expected) {
    total++;
    const success = actual === expected;
    if (success) passed++;

    console.log(
      name + ' / ' + (success ? 'PASS' : 'FAIL') +
      ' / 実際：' + actual +
      ' / 期待：' + expected
    );
  }

  // 1. 募集案件IDなしで応募を受け付ける
  const incoming = registerApplicationLocal_(store, {
    name: '田中一郎',
    email: 'tanaka@example.com',
    job: '営業職',
    jobId: '',
    messageId: 'FLOW001'
  });

  check('確認待ちIDの発行', incoming.reviewId, 'R001');
  check('受付時は送信保留', incoming.replyStatus, '送信保留');
  check('受付時はマスター未登録', store.applicants.length, 0);

  // 2. 募集案件IDがない状態で承認を試みる
  const premature = approveApplicantReviewLocal_(
    store, incoming.reviewId, '新規応募者'
  );

  check('案件ID未設定では承認拒否',
    premature.success, false);

  // 3. 担当者が募集案件IDを設定
  const assigned = assignApplicantJobIdLocal_(
    store, incoming.reviewId, 'JOB001'
  );

  check('案件ID設定成功', assigned.success, true);
  check('案件ID設定後も送信保留',
    assigned.replyStatus, '送信保留');

  // 4. 担当者が新規応募者として承認
  const approved = approveApplicantReviewLocal_(
    store, incoming.reviewId, '新規応募者'
  );

  check('正式承認成功', approved.success, true);
  check('応募者IDの発行', approved.applicantId, 'A001');
  check('応募IDの発行', approved.applicationId, 'E001');

  // 5. 正式な応募履歴への登録を確認
  check('応募者マスター登録', store.applicants.length, 1);
  check('応募履歴登録', store.applications.length, 1);
  check('確認待ちキューから削除', store.reviewQueue.length, 0);

  const application = store.applications[0];

  check('承認後の確認状態',
    application.reviewStatus, '承認済み');

  check('承認後は送信待ち',
    application.replyStatus, '送信待ち');

  // 6. 二重承認を防止
  const duplicateApproval = approveApplicantReviewLocal_(
    store, approved.applicationId, '通常承認'
  );

  check('二重承認を拒否',
    duplicateApproval.success, false);

  console.log(
    '募集案件ID設定・承認連携テスト結果：' +
    passed + '/' + total + '件成功'
  );
}
