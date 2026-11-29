/**
 * 検証用バンドルの動作確認（ダミーGAS環境）
 * バンドルを「1つのスクリプト」として読み込み、GASと同じ条件で動くことを確かめる。
 * テスト用の補助関数はバンドルに含まれないため、ここで最小限を用意する。
 */
function runBundleSmokeTests() {
  let passed = 0;
  let total = 0;
  function check(name, actual, expected) {
    total++;
    const success = actual === expected;
    if (success) passed++;
    console.log(name + ' / ' + (success ? 'PASS' : 'FAIL') + ' / 実際：' + actual + ' / 期待：' + expected);
  }

  check('バンドル：テスト用の関数を含まない', typeof createTestSuite_, 'undefined');
  check('バンドル：デモデータを含まない', typeof getDemoMails_, 'undefined');
  check('バンドル：検証用ロックを含む', typeof evaluateVerificationLock_, 'function');
  check('バンドル：メニューを含む', typeof onOpen, 'function');

  FAKE_GAS.reset();
  let message = '';
  try { gasSetupApplicantSheets(); } catch (e) { message = e.message; }
  check('バンドル：プロパティ未設定では停止', message.indexOf('安全ロック') === 0, true);

  FAKE_GAS.setProps({
    VERIFY_SPREADSHEET_ID: 'fake-sheet-id',
    VERIFY_WRITE_UNTIL: new Date(Date.now() + 3600 * 1000).toISOString(),
    VERIFY_TEST_RECIPIENT: 'tester@example.com'
  });
  check('バンドル：初期設定で12シート', gasSetupApplicantSheets().length, 12);

  FAKE_GAS.setMails([{
    messageId: 'b-001', threadId: 'b-th-001', subject: '【GAS応募通知テスト】事務',
    from: 'notify@jobs.example.com', date: '2026-11-21T01:00:00.000Z',
    plainBody: '氏名：束 一郎\nメールアドレス：taba@example.com\n応募職種：事務\n募集案件ID：JOB-1'
  }]);
  const settingsRows = FAKE_GAS.state.sheets['設定'];
  settingsRows.find(function(r) { return r[0] === 'テスト送信先'; })[1] = 'tester@example.com';

  const result = runApplicantIntake();
  check('バンドル：取り込み1件', result.intake.registered, 1);
  check('バンドル：テスト送信先宛ての下書き1件', FAKE_GAS.state.drafts.length === 1 && FAKE_GAS.state.drafts[0].to, 'tester@example.com');
  onOpen();
  check('バンドル：メニュー作成', FAKE_GAS.alerts().some(function(a) { return a.menu; }), true);

  console.log('検証用バンドルの動作確認結果：' + passed + '/' + total + '件成功');
}
