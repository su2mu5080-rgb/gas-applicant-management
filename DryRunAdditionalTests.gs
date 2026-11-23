
/**
 * 応募者管理：追加ドライランテスト
 * 架空データのみ使用
 * Gmail・スプレッドシートにはアクセスしない
 *
 * DryRun.gs の simulateRecruitmentDryRun_() を使用
 */
function runDryRunAdditionalTests() {
  const tests = [
    {
      name: '氏名が空欄',
      existing: [],
      incoming: [
        { name: '', email: 'test1@example.com', job: '事務' }
      ],
      expected: '入力不備'
    },
    {
      name: 'メール形式が不正',
      existing: [],
      incoming: [
        { name: '山田太郎', email: 'yamada-example.com', job: '事務' }
      ],
      expected: '入力不備'
    },
    {
      name: '応募職種が空欄',
      existing: [],
      incoming: [
        { name: '山田太郎', email: 'test3@example.com', job: '' }
      ],
      expected: '入力不備'
    },
    {
      name: '別職種への再応募',
      existing: [
        { name: '山田太郎', email: 'test4@example.com', job: '事務' }
      ],
      incoming: [
        { name: '山田太郎', email: 'test4@example.com', job: '製造' }
      ],
      expected: '重複：登録しない'
    }
  ];

  let passed = 0;

  tests.forEach(function(test, index) {
    const result = simulateRecruitmentDryRun_(
      test.existing,
      test.incoming
    );

    const actual = result.items[0].decision;
    const success = actual === test.expected;

    if (success) passed++;

    console.log(
      'テスト' + (index + 1) + '：' + test.name +
      ' / ' + (success ? 'PASS' : 'FAIL') +
      ' / 実際：' + actual +
      ' / 期待：' + test.expected
    );
  });

  console.log(
    '追加テスト結果：' + passed + '/' + tests.length + '件成功'
  );
}
