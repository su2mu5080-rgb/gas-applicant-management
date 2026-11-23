/**
 * 確認待ちキューの重複検出テスト
 * ローカル検証専用
 */
function runApplicantPendingDuplicateGuardTests() {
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

  const store = createApplicantStore_();

  store.reviewQueue.push({
    reviewId: 'R001',
    email: 'yamada@example.com',
    jobId: 'JOB001',
    messageId: 'MSG001',
    reviewStatus: '確認待ち',
    decision: '担当者確認待ち：募集案件IDなし'
  });

  const duplicate = {
    reviewId: 'R002',
    email: 'yamada@example.com',
    jobId: 'JOB001',
    messageId: 'MSG002',
    reviewStatus: '確認待ち'
  };

  const result = findPendingDuplicateLocal_(
    store,
    duplicate
  );

  check(
    '同一人物・同一案件の重複検出',
    result.hasDuplicate,
    true
  );

  check(
    '重複候補の件数',
    result.matches.length,
    1
  );

  check(
    '重複候補の確認ID',
    result.matches[0].reviewId,
    'R001'
  );

  const differentJob = findPendingDuplicateLocal_(
    store,
    {
      email: 'yamada@example.com',
      jobId: 'JOB002',
      messageId: 'MSG003'
    }
  );

  check(
    '別案件は重複扱いしない',
    differentJob.hasDuplicate,
    false
  );

  const sameMessage = findPendingDuplicateLocal_(
    store,
    {
      email: 'yamada@example.com',
      jobId: 'JOB001',
      messageId: 'MSG001'
    }
  );

  check(
    '同一メッセージは重複候補から除外',
    sameMessage.hasDuplicate,
    false
  );

  console.log(
    '確認待ちキュー重複検出テスト結果：' +
    passed + '/' + total + '件成功'
  );
}