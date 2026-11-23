
/**
 * 担当者確認・承認管理機能のテスト
 * 保留継続・却下の検証
 * ローカルの架空データのみ使用
 */
function runApplicantReviewActionsTests() {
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

  // 既存応募者を登録
  registerApplicationLocal_(store, {
    name: '山田太郎',
    email: 'yamada@example.com',
    job: '事務職',
    jobId: 'JOB001',
    messageId: 'MSG001'
  });

  // 氏名不一致の応募を確認待ちに登録
  const mismatch = registerApplicationLocal_(store, {
    name: '山田花子',
    email: 'yamada@example.com',
    job: '製造職',
    jobId: 'JOB002',
    messageId: 'MSG002'
  });

  // 同一案件への再応募を確認待ちに登録
  const reapply = registerApplicationLocal_(store, {
    name: '山田太郎',
    email: 'yamada@example.com',
    job: '事務職',
    jobId: 'JOB001',
    messageId: 'MSG003'
  });

  // ① 氏名不一致の応募を保留継続
  const hold = processApplicantReviewLocal_(
    store,
    mismatch.reviewId,
    '保留',
    '応募者本人の氏名確認が必要'
  );

  check('保留操作の成功', hold.success, true);

  const heldTarget = findReviewTarget_(
    store,
    mismatch.reviewId
  );

  check('保留後の確認状態',
    heldTarget.reviewStatus, '確認待ち');

  check('保留後の返信状態',
    heldTarget.replyStatus, '送信保留');

  check('保留理由の保存',
    heldTarget.reviewReason,
    '応募者本人の氏名確認が必要');

  // ② 同一案件への再応募を却下
  const reject = processApplicantReviewLocal_(
    store,
    reapply.applicationId,
    '却下',
    '同一案件への重複応募と確認'
  );

  check('却下操作の成功', reject.success, true);

  const rejectedTarget = findReviewTarget_(
    store,
    reapply.applicationId
  );

  check('却下後の確認状態',
    rejectedTarget.reviewStatus, '却下');

  check('却下後の返信状態',
    rejectedTarget.replyStatus, '送信対象外');

  // ③ 理由なしの操作を拒否
  const noReason = processApplicantReviewLocal_(
    store,
    mismatch.reviewId,
    '保留',
    ''
  );

  check('理由なし操作の拒否',
    noReason.success, false);

  console.log(
    '担当者操作テスト結果：' +
    passed + '/' + total + '件成功'
  );
}
