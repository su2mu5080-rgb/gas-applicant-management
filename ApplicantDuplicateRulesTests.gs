
/**
 * B＋C方式の重複判定テスト
 * 架空データのみ使用
 */
function runApplicantDuplicateRulesTests() {
  const existing = [
    {
      name: '山田太郎',
      email: 'yamada@example.com',
      job: '事務職',
      jobId: 'JOB001',
      messageId: 'MSG001'
    }
  ];

  const tests = [
    {
      name: '新規応募',
      applicant: {
        name: '鈴木花子',
        email: 'suzuki@example.com',
        job: '営業職',
        jobId: 'JOB003',
        messageId: 'MSG002'
      },
      expectedDecision: '新規応募',
      expectedReply: true
    },
    {
      name: '別職種への応募',
      applicant: {
        name: '山田太郎',
        email: 'yamada@example.com',
        job: '製造職',
        jobId: 'JOB002',
        messageId: 'MSG003'
      },
      expectedDecision: '別案件への応募',
      expectedReply: true
    },
    {
      name: '同一メールの再処理',
      applicant: {
        name: '山田太郎',
        email: 'yamada@example.com',
        job: '事務職',
        jobId: 'JOB001',
        messageId: 'MSG001'
      },
      expectedDecision: '同一メール再処理',
      expectedReply: false
    },
    {
      name: '同一案件への再応募',
      applicant: {
        name: '山田太郎',
        email: 'yamada@example.com',
        job: '事務職',
        jobId: 'JOB001',
        messageId: 'MSG004'
      },
      expectedDecision: '担当者確認待ち：同一案件への再応募',
      expectedReply: true
    },
    {
      name: '氏名不一致',
      applicant: {
        name: '山田花子',
        email: 'yamada@example.com',
        job: '製造職',
        jobId: 'JOB002',
        messageId: 'MSG005'
      },
      expectedDecision: '担当者確認待ち：氏名不一致',
      expectedReply: false
    }
  ];

  let passed = 0;

  tests.forEach(function(test, index) {
    const result = judgeApplicantApplication_(
      test.applicant,
      existing
    );

    const success =
      result.decision === test.expectedDecision &&
      result.shouldReply === test.expectedReply;

    if (success) passed++;

    console.log(
      'テスト' + (index + 1) +
      '：' + test.name +
      ' / ' + (success ? 'PASS' : 'FAIL') +
      ' / 判定：' + result.decision +
      ' / 返信：' + result.shouldReply
    );
  });

  console.log(
    '重複判定テスト結果：' +
    passed + '/' + tests.length + '件成功'
  );
}
