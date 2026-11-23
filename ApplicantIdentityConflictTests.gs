
/**
 * 同一メールアドレス・複数応募者IDの検証
 * ローカルの架空データのみ使用
 */
function runApplicantIdentityConflictTests() {
  const store = createApplicantStore_();

  // 1人目を登録
  const first = registerApplicationLocal_(store, {
    name: '山田太郎',
    email: 'shared@example.com',
    job: '事務職',
    jobId: 'JOB001',
    messageId: 'IDENTITY001'
  });

  // 別人から同じメールアドレスで応募
  const second = registerApplicationLocal_(store, {
    name: '山田花子',
    email: 'shared@example.com',
    job: '製造職',
    jobId: 'JOB002',
    messageId: 'IDENTITY002'
  });

  // 担当者が別人と確認し、新規応募者として承認
  const approved = approveApplicantReviewLocal_(
    store,
    second.reviewId,
    '新規応募者'
  );

  // その後、1人目が別案件へ応募
  const third = registerApplicationLocal_(store, {
    name: '山田太郎',
    email: 'shared@example.com',
    job: '技術職',
    jobId: 'JOB003',
    messageId: 'IDENTITY003'
  });

  const sameEmailApplicants = store.applicants.filter(
    function(item) {
      return item.email === 'shared@example.com';
    }
  );

  console.log('=== 応募者ID競合の再現テスト ===');

  console.log(
    '1人目の応募者ID：' + first.applicantId
  );

  console.log(
    '2人目の応募者ID：' + approved.applicantId
  );

  console.log(
    '同じメールの応募者数：' +
    sameEmailApplicants.length
  );

  console.log(
    '3件目の判定：' + third.decision
  );

  console.log(
    '3件目の応募者ID：' + third.applicantId
  );

  console.log(
    '3件目の返信状態：' +
    (third.replyStatus || '未設定')
  );

  // 複数の応募者IDが存在する場合、
  // 本人確認なしの自動登録・自動返信を禁止する
  const safe =
    sameEmailApplicants.length > 1 &&
    third.shouldReply === false &&
    (
      third.replyStatus === '送信保留' ||
      third.replyStatus === undefined
    );

  console.log(
    '複数応募者ID時の自動返信防止：' +
    (safe ? 'PASS' : 'FAIL')
  );
}
