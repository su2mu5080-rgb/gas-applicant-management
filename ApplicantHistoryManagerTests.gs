
/**
 * 応募者ID・応募ID・応募履歴管理テスト
 * 架空データのみ使用
 */
function runApplicantHistoryManagerTests() {
  const store = createApplicantStore_();
  let passed = 0;

  const tests = [
    {
      name: '山田さん：事務職への初回応募',
      incoming: {
        name: '山田太郎',
        email: 'yamada@example.com',
        job: '事務職',
        jobId: 'JOB001',
        messageId: 'MSG001'
      },
      applicantId: 'A001',
      applicationId: 'E001',
      replyStatus: '送信待ち',
      registered: true
    },
    {
      name: '山田さん：製造職への追加応募',
      incoming: {
        name: '山田太郎',
        email: 'yamada@example.com',
        job: '製造職',
        jobId: 'JOB002',
        messageId: 'MSG002'
      },
      applicantId: 'A001',
      applicationId: 'E002',
      replyStatus: '送信待ち',
      registered: true
    },
    {
      name: '同じメールの再処理',
      incoming: {
        name: '山田太郎',
        email: 'yamada@example.com',
        job: '製造職',
        jobId: 'JOB002',
        messageId: 'MSG002'
      },
      applicantId: null,
      applicationId: null,
      registered: false
    },
    {
      name: '鈴木さん：新規応募',
      incoming: {
        name: '鈴木花子',
        email: 'suzuki@example.com',
        job: '営業職',
        jobId: 'JOB003',
        messageId: 'MSG003'
      },
      applicantId: 'A002',
      applicationId: 'E003',
      replyStatus: '送信待ち',
      registered: true
    },
    {
      name: '山田さん：同じ案件への再応募',
      incoming: {
        name: '山田太郎',
        email: 'yamada@example.com',
        job: '事務職',
        jobId: 'JOB001',
        messageId: 'MSG004'
      },
      applicantId: 'A001',
      applicationId: 'E004',
      replyStatus: '送信保留',
      registered: true,
      decision: '担当者確認待ち：同一案件への再応募'
    }
  ];

  tests.forEach(function(test, index) {
    const result = registerApplicationLocal_(
      store,
      test.incoming
    );

    const success =
      result.registered === test.registered &&
      result.applicantId === test.applicantId &&
      result.applicationId === test.applicationId &&
      (test.replyStatus === undefined ||
        result.replyStatus === test.replyStatus) &&
      (test.decision === undefined ||
        result.decision === test.decision);

    if (success) passed++;

    console.log(
      'テスト' + (index + 1) +
      '：' + test.name +
      ' / ' + (success ? 'PASS' : 'FAIL') +
      ' / 応募者ID：' + result.applicantId +
      ' / 応募ID：' + result.applicationId
    );
  });

  const countSuccess =
    store.applicants.length === 2 &&
    store.applications.length === 4;

  if (countSuccess) passed++;

  console.log(
    '件数確認：' + (countSuccess ? 'PASS' : 'FAIL') +
    ' / 応募者：' + store.applicants.length +
    '人 / 応募履歴：' + store.applications.length + '件'
  );

  console.log(
    '応募履歴管理テスト結果：' + passed + '/6件成功'
  );
}
