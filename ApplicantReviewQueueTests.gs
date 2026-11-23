
/**
 * 担当者確認待ち管理のローカルテスト
 * Gmail・スプレッドシートへのアクセスなし
 */
function runApplicantReviewQueueTests() {
  const store = createApplicantStore_();
  let passed = 0;

  function check(name, actual, expected) {
    const success = actual === expected;
    if (success) passed++;

    console.log(
      name + ' / ' + (success ? 'PASS' : 'FAIL') +
      ' / 実際：' + actual +
      ' / 期待：' + expected
    );
  }

  // テスト用の既存応募者を登録
  registerApplicationLocal_(store, {
    name: '山田太郎',
    email: 'yamada@example.com',
    job: '事務職',
    jobId: 'JOB001',
    messageId: 'MSG001'
  });

  // ① 同じメールアドレスで氏名が異なる
  const mismatch = registerApplicationLocal_(store, {
    name: '山田花子',
    email: 'yamada@example.com',
    job: '製造職',
    jobId: 'JOB002',
    messageId: 'MSG002'
  });

  check('氏名不一致：確認ID', mismatch.reviewId, 'R001');
  check('氏名不一致：返信状態', mismatch.replyStatus, '送信保留');

  // ② 同一案件への再応募
  const reapply = registerApplicationLocal_(store, {
    name: '山田太郎',
    email: 'yamada@example.com',
    job: '事務職',
    jobId: 'JOB001',
    messageId: 'MSG003'
  });

  check('同一案件再応募：確認状態',
    reapply.reviewStatus, '確認待ち');
  check('同一案件再応募：返信状態',
    reapply.replyStatus, '送信保留');

  // ③ 募集案件IDがない新規応募
  const noJobId = registerApplicationLocal_(store, {
    name: '鈴木花子',
    email: 'suzuki@example.com',
    job: '営業職',
    jobId: '',
    messageId: 'MSG004'
  });

  check('案件IDなし：確認状態',
    noJobId.reviewStatus, '確認待ち');
  check('案件IDなし：返信状態',
    noJobId.replyStatus, '送信保留');

  // ④ 同じメールの再処理
  const duplicate = registerApplicationLocal_(store, {
    name: '山田花子',
    email: 'yamada@example.com',
    job: '製造職',
    jobId: 'JOB002',
    messageId: 'MSG002'
  });

  check('同一メール再処理：登録有無',
    duplicate.registered, false);

  // ⑤ 確認待ち一覧
  const pending = getPendingReviews_(store);

  check('確認待ち件数', pending.length, 3);
  check('応募者マスター件数', store.applicants.length, 1);
  check('応募履歴件数', store.applications.length, 2);
  check('氏名不一致の保留件数', store.reviewQueue.length, 2);

  console.log(
    '確認待ち管理テスト結果：' + passed + '/11件成功'
  );
}
