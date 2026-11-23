
/**
 * 担当者承認機能のローカルテスト
 * Gmail送信・スプレッドシート更新なし
 */
function runApplicantReviewApprovalTests() {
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

  // 既存応募者
  const first = registerApplicationLocal_(store, {
    name: '山田太郎',
    email: 'yamada@example.com',
    job: '事務職',
    jobId: 'JOB001',
    messageId: 'MSG001'
  });

  // 氏名不一致：既存応募者に紐付けるケース
  const mismatch = registerApplicationLocal_(store, {
    name: '山田花子',
    email: 'yamada@example.com',
    job: '製造職',
    jobId: 'JOB002',
    messageId: 'MSG002'
  });

  const approvedExisting = approveApplicantReviewLocal_(
    store,
    mismatch.reviewId,
    '既存応募者',
    first.applicantId
  );

  check('既存応募者への紐付け成功',
    approvedExisting.success, true);

  check('既存応募者IDの維持',
    approvedExisting.applicantId, first.applicantId);

  check('応募履歴の追加',
    store.applications.length, 2);

  check('確認待ちキューからの削除',
    store.reviewQueue.length, 0);

  const approvedApplication = store.applications.find(
    function(item) {
      return item.applicationId === approvedExisting.applicationId;
    }
  );

  check('承認後の返信状態',
    approvedApplication.replyStatus, '送信待ち');

  // 氏名不一致：新規応募者として登録するケース
  const mismatchNew = registerApplicationLocal_(store, {
    name: '山田次郎',
    email: 'yamada@example.com',
    job: '技術職',
    jobId: 'JOB003',
    messageId: 'MSG003'
  });

  const approvedNew = approveApplicantReviewLocal_(
    store,
    mismatchNew.reviewId,
    '新規応募者'
  );

  check('新規応募者としての承認成功',
    approvedNew.success, true);

  check('新しい応募者IDの発行',
    approvedNew.applicantId !== first.applicantId, true);

 
  // 同一案件への再応募：通常承認
  // 氏名不一致テストの影響を避けるため独立したデータを使用
  const normalStore = createApplicantStore_();

  registerApplicationLocal_(normalStore, {
    name: '鈴木一郎',
    email: 'suzuki@example.com',
    job: '事務職',
    jobId: 'JOB001',
    messageId: 'NORMAL001'
  });

 const reapply = registerApplicationLocal_(normalStore, {
    name: '鈴木一郎',
    email: 'suzuki@example.com',
    job: '事務職',
    jobId: 'JOB001',
    messageId: 'NORMAL002'
  });

  const approvedNormal = approveApplicantReviewLocal_(
  normalStore,
  reapply.applicationId,
  '通常承認'
);

  check('通常承認の成功',
    approvedNormal.success, true);

  const normalTarget = findReviewTarget_(
  normalStore,
  reapply.applicationId
);

  check('通常承認後の確認状態',
    normalTarget.reviewStatus, '承認済み');


  // 二重承認の防止
 const doubleApproval = approveApplicantReviewLocal_(
  normalStore,
  reapply.applicationId,
  '通常承認'
);

  check('二重承認の拒否',
    doubleApproval.success, false);

  // 存在しない対象ID
  const missing = approveApplicantReviewLocal_(
    store,
    'E999',
    '通常承認'
  );

  check('存在しない対象の拒否',
    missing.success, false);

  // 異なるメールアドレスへの誤紐付け防止
  const other = registerApplicationLocal_(store, {
    name: '佐藤一郎',
    email: 'sato@example.com',
    job: '営業職',
    jobId: 'JOB004',
    messageId: 'MSG005'
  });

  const mismatchOther = registerApplicationLocal_(store, {
    name: '山田三郎',
    email: 'yamada@example.com',
    job: '営業職',
    jobId: 'JOB005',
    messageId: 'MSG006'
  });

  const wrongLink = approveApplicantReviewLocal_(
    store,
    mismatchOther.reviewId,
    '既存応募者',
    other.applicantId
  );

  check('異なるメールアドレスへの紐付け拒否',
    wrongLink.success, false);

  // 募集案件ID未設定の承認拒否テスト
  const missingJobStore = createApplicantStore_();

  const missingJob = registerApplicationLocal_(
    missingJobStore,
    {
      name: '田中一郎',
      email: 'tanaka@example.com',
      job: '営業職',
      jobId: '',
      messageId: 'MISSING_JOB_001'
    }
  );

  
const missingJobApproval = approveApplicantReviewLocal_(
  missingJobStore,
  missingJob.reviewId,
  '通常承認'
);


  check(
    '募集案件ID未設定の承認拒否',
    missingJobApproval.success,
    false
  );

  
const missingJobTarget = findReviewTarget_(
  missingJobStore,
  missingJob.reviewId
);


  check(
    '承認拒否後も確認待ちを維持',
    missingJobTarget.reviewStatus,
    '確認待ち'
  );

  check(
    '承認拒否後も送信保留を維持',
    missingJobTarget.replyStatus,
    '送信保留'
  );
  // 確認待ちキュー内の重複承認防止テスト
  const duplicateStore = createApplicantStore_();

  const duplicateFirst = registerApplicationLocal_(
    duplicateStore,
    {
      name: '佐藤一郎',
      email: 'sato@example.com',
      job: '営業職',
      jobId: '',
      messageId: 'APPROVAL_DUP001'
    }
  );

  const duplicateSecond = registerApplicationLocal_(
    duplicateStore,
    {
      name: '佐藤一郎',
      email: 'sato@example.com',
      job: '営業職',
      jobId: '',
      messageId: 'APPROVAL_DUP002'
    }
  );

  // 2件目の入力不備を避けるため、
  // このテストでは両方とも正しい職種を指定する
  // ※ duplicateSecond の job は '営業職' にする

  assignApplicantJobIdLocal_(
    duplicateStore,
    duplicateFirst.reviewId,
    'JOB100'
  );

  assignApplicantJobIdLocal_(
    duplicateStore,
    duplicateSecond.reviewId,
    'JOB100'
  );

  const duplicateApproval = approveApplicantReviewLocal_(
    duplicateStore,
    duplicateFirst.reviewId,
    '新規応募者'
  );

  check(
    '重複応募の承認を拒否',
    duplicateApproval.success,
    false
  );

  check(
    '重複承認拒否後も確認待ち2件を維持',
    getPendingReviews_(duplicateStore).length,
    2
  );

  check(
    '重複承認拒否後に応募履歴を作成しない',
    duplicateStore.applications.length,
    0
  );

  check(
    '重複承認拒否後に応募者マスターを作成しない',
    duplicateStore.applicants.length,
    0
  );
  console.log(
    '担当者承認テスト結果：' +
    passed + '/' + total + '件成功'
  );
}
