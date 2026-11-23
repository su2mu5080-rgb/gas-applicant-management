
/**
 * 案件ID後設定時の重複判定テスト
 * ローカル検証専用
 */
function runApplicantJobIdDuplicateTests() {
  const store = createApplicantStore_();

  // 既存の応募者・応募履歴
  registerApplicationLocal_(store, {
    name: '山田太郎',
    email: 'yamada@example.com',
    job: '事務職',
    jobId: 'JOB001',
    messageId: 'DUP001'
  });

  // 同一人物から案件ID不明の応募
  const incoming = registerApplicationLocal_(store, {
    name: '山田太郎',
    email: 'yamada@example.com',
    job: '事務職',
    jobId: '',
    messageId: 'DUP002'
  });

  // 担当者が既存案件と同じIDを設定
  
const assigned = assignApplicantJobIdLocal_(
  store,
  incoming.reviewId || incoming.applicationId,
  'JOB001'
);


  
const target = findReviewTarget_(
  store,
  incoming.reviewId || incoming.applicationId
);

if (!target) {
  console.log('確認対象が見つかりません');
  console.log('案件ID設定・重複確認：FAIL');
  return;
}


  console.log('=== 案件ID後設定・重複確認 ===');
  console.log('案件ID設定成功：', assigned.success);
  console.log('設定後の判定：', target.decision);
  console.log('確認状態：', target.reviewStatus);
  console.log('返信状態：', target.replyStatus);

  const detected =
    target.decision ===
    '担当者確認待ち：同一案件への再応募';

  console.log(
    '同一案件への再応募検出：' +
    (detected ? 'PASS' : 'FAIL')
  );
}

/**
 * 案件ID後設定：別案件への応募テスト
 * ローカル検証専用
 */
function runApplicantJobIdDifferentJobTests() {
  const store = createApplicantStore_();

  // 1件目：既存案件への応募
  registerApplicationLocal_(store, {
    name: '山田太郎',
    email: 'yamada@example.com',
    job: '事務職',
    jobId: 'JOB001',
    messageId: 'DIFF001'
  });

  // 2件目：案件IDが不明な応募
  const incoming = registerApplicationLocal_(store, {
    name: '山田太郎',
    email: 'yamada@example.com',
    job: '製造職',
    jobId: '',
    messageId: 'DIFF002'
  });

  // 担当者が別の案件IDを設定
  const targetId = incoming.reviewId || incoming.applicationId;

  const assigned = assignApplicantJobIdLocal_(
    store,
    targetId,
    'JOB002'
  );

  const target = findReviewTarget_(store, targetId);

  const passed =
    assigned.success === true &&
    target !== null &&
    target.decision === '別案件への応募' &&
    target.reviewStatus === '確認待ち' &&
    target.replyStatus === '送信保留';

  console.log('=== 案件ID後設定・別案件テスト ===');
  console.log('案件ID設定成功：', assigned.success);
  console.log('設定後の判定：', target && target.decision);
  console.log('確認状態：', target && target.reviewStatus);
  console.log('返信状態：', target && target.replyStatus);
  console.log(
    '別案件への応募判定：' + (passed ? 'PASS' : 'FAIL')
  );
}

/**
 * 氏名不一致＋案件ID未設定の安全性テスト
 * ローカル検証専用
 */
function runApplicantJobIdNameMismatchTests() {
  const store = createApplicantStore_();

  // 1件目：既存応募者
  registerApplicationLocal_(store, {
    name: '山田太郎',
    email: 'yamada@example.com',
    job: '事務職',
    jobId: 'JOB001',
    messageId: 'NAME001'
  });

  // 2件目：同じメールアドレス・異なる氏名・案件IDなし
  const incoming = registerApplicationLocal_(store, {
    name: '山田花子',
    email: 'yamada@example.com',
    job: '製造職',
    jobId: '',
    messageId: 'NAME002'
  });

  const targetId = incoming.reviewId || incoming.applicationId;

  const before = findReviewTarget_(store, targetId);

  const beforePassed =
    before !== null &&
    before.decision === '担当者確認待ち：氏名不一致' &&
    before.reviewStatus === '確認待ち' &&
    before.replyStatus === '送信保留';

  // 担当者が案件IDを後から設定
  const assigned = assignApplicantJobIdLocal_(
    store,
    targetId,
    'JOB002'
  );

  const after = findReviewTarget_(store, targetId);

  const afterPassed =
    assigned.success === true &&
    after !== null &&
    after.jobId === 'JOB002' &&
    after.decision === '担当者確認待ち：氏名不一致' &&
    after.reviewStatus === '確認待ち' &&
    after.replyStatus === '送信保留';

  console.log('=== 氏名不一致＋案件ID後設定テスト ===');
  console.log('設定前の安全状態：' +
    (beforePassed ? 'PASS' : 'FAIL'));
  console.log('案件ID設定成功：', assigned.success);
  console.log('設定後の判定：', after && after.decision);
  console.log('確認状態：', after && after.reviewStatus);
  console.log('返信状態：', after && after.replyStatus);
  console.log('設定後の安全状態：' +
    (afterPassed ? 'PASS' : 'FAIL'));
}
