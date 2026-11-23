
/**
 * 応募履歴管理の安全性追加テスト
 * 完全ローカル・架空データ専用
 */
function runApplicantHistorySafetyTests() {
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

  // ケースA：入力不備と応募者ID競合
  const storeA = createApplicantStore_();

  storeA.applicants.push(
    { applicantId: 'A001', name: '山田太郎', email: 'test@example.com' },
    { applicantId: 'A002', name: '山田太郎', email: 'test@example.com' }
  );

  const resultA = registerApplicationLocal_(storeA, {
    name: '',
    email: 'test@example.com',
    job: '事務職',
    jobId: 'JOB001',
    messageId: 'MSG001'
  });

  check('A：入力不備を優先',
    resultA.decision, '入力不備');

  check('A：確認待ちキューに追加しない',
    storeA.reviewQueue.length, 0);

  // ケースB：新規応募者の案件IDなし
  const storeB = createApplicantStore_();

  const resultB = registerApplicationLocal_(storeB, {
    name: '鈴木花子',
    email: 'suzuki@example.com',
    job: '営業職',
    jobId: '',
    messageId: 'MSG002'
  });

  check('B：担当者確認待ち',
    resultB.decision, '担当者確認待ち：募集案件IDなし');

  check('B：自動返信しない',
    resultB.shouldReply, false);

  check('B：マスター登録を保留',
    storeB.applicants.length, 0);

  check('B：確認待ちキューで管理',
    storeB.reviewQueue.length, 1);

  console.log(
    '応募履歴安全性テスト結果：' + passed + '/6件成功'
  );
}
