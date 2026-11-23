
/**
 * 募集案件ID設定機能のテスト
 * ローカル検証専用・架空データのみ
 */
function runApplicantJobIdManagerTests() {
  const store = createApplicantStore_();
  let passed = 0;
  const total = 13;

  function check(name, actual, expected) {
    const success = actual === expected;

    if (success) passed++;

    console.log(
      name + ' / ' + (success ? 'PASS' : 'FAIL') +
      ' / 実際：' + actual +
      ' / 期待：' + expected
    );
  }

  // 募集案件IDがない応募を登録
  const incoming = registerApplicationLocal_(store, {
    name: '山田太郎',
    email: 'yamada@example.com',
    job: '事務職',
    jobId: '',
    messageId: 'JOBTEST001'
  });

  check('確認待ちIDが発行される',
    incoming.reviewId, 'R001');

  // 空欄の案件IDは拒否
  const emptyResult = assignApplicantJobIdLocal_(
    store, incoming.reviewId, '  '
  );

  check('空欄の案件IDを拒否',
    emptyResult.success, false);

  // 存在しない確認IDは拒否
  const missingResult = assignApplicantJobIdLocal_(
    store, 'R999', 'JOB001'
  );

  check('存在しない確認IDを拒否',
    missingResult.success, false);

  // 正常な案件IDを設定
  const assignResult = assignApplicantJobIdLocal_(
    store, incoming.reviewId, ' JOB001 '
  );

  check('募集案件IDの設定成功',
    assignResult.success, true);

  const target = findReviewTarget_(
    store, incoming.reviewId
  );

  check('募集案件IDが保存される',
    target.jobId, 'JOB001');

  check('確認待ち状態を維持',
    target.reviewStatus, '確認待ち');

  check('送信保留状態を維持',
    target.replyStatus, '送信保留');

  // 同じ対象への再設定は拒否
  const duplicateResult = assignApplicantJobIdLocal_(
    store, incoming.reviewId, 'JOB002'
  );

  check('案件IDの再設定を拒否',
    duplicateResult.success, false);

  // 案件IDを設定しても正式登録はしない
  check('応募履歴を自動作成しない',
    store.applications.length, 0);

  
    // 案件ID後設定と確認待ちキューの重複検出テスト
  const duplicateStore = createApplicantStore_();

  // 先に案件IDが設定された確認待ち応募
  const firstPending = registerApplicationLocal_(
    duplicateStore,
    {
      name: '佐藤一郎',
      email: 'sato@example.com',
      job: '営業職',
      jobId: '',
      messageId: 'LINK001'
    }
  );

  assignApplicantJobIdLocal_(
    duplicateStore,
    firstPending.reviewId,
    'JOB100'
  );

  // 同一人物から別メッセージで応募
  const secondPending = registerApplicationLocal_(
    duplicateStore,
    {
      name: '佐藤一郎',
      email: 'sato@example.com',
      job: '営業職',
      jobId: '',
      messageId: 'LINK002'
    }
  );

  // 2件目にも同じ案件IDを後から設定
  const linkedResult = assignApplicantJobIdLocal_(
    duplicateStore,
    secondPending.reviewId,
    'JOB100'
  );

  const linkedTarget = findReviewTarget_(
    duplicateStore,
    secondPending.reviewId
  );

  check(
    '重複確認：案件ID設定成功',
    linkedResult.success,
    true
  );

  check(
    '重複確認：同一案件への再応募を検出',
    linkedTarget && linkedTarget.decision,
    '担当者確認待ち：同一案件への再応募'
  );

  check(
    '重複確認：確認待ちを維持',
    linkedTarget && linkedTarget.reviewStatus,
    '確認待ち'
  );

  check(
    '重複確認：送信保留を維持',
    linkedTarget && linkedTarget.replyStatus,
    '送信保留'
  );
  console.log(
    '募集案件ID設定テスト結果：' +
    passed + '/' + total + '件成功'
  );
}
