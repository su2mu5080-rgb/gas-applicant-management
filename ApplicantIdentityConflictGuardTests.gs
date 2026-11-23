function runApplicantIdentityConflictGuardTests() {
  let passed = 0;
  let total = 0;

  function check(label, actual, expected) {
    total++;
    const ok = actual === expected;

    if (ok) passed++;

    console.log(
      label + ' / ' + (ok ? 'PASS' : 'FAIL') +
      ' / 実際: ' + actual +
      ' / 期待: ' + expected
    );
  }

  function makeIncoming(messageId) {
    return {
      name: '山田太郎',
      email: 'yamada@example.com',
      job: '事務職',
      jobId: 'JOB-001',
      messageId: messageId
    };
  }

  console.log('=== 応募者ID競合防止テスト ===');

  // テスト1：正常な新規応募
  const normalStore = createApplicantStore_();
  const normal = registerApplicationLocal_(
    normalStore,
    makeIncoming('guard-001')
  );

  check('正常応募：登録成功', normal.registered, true);
  check('正常応募：応募者ID', normal.applicantId, 'A001');
  check('正常応募：返信状態', normal.replyStatus, '送信待ち');

  // テスト2：同一メールアドレスに異なる応募者IDが存在
  const conflictStore = createApplicantStore_();

  conflictStore.applicants.push(
    {
      applicantId: 'A001',
      name: '山田太郎',
      email: 'yamada@example.com'
    },
    {
      applicantId: 'A002',
      name: '山田太郎',
      email: 'yamada@example.com'
    }
  );

  const conflict = registerApplicationLocal_(
    conflictStore,
    makeIncoming('guard-002')
  );

  check(
    'ID競合：確認待ち判定',
    conflict.decision,
    '担当者確認待ち：応募者ID競合'
  );

  check(
    'ID競合：応募者IDを自動確定しない',
    conflict.applicantId,
    null
  );

  check(
    'ID競合：自動返信を許可しない',
    conflict.shouldReply,
    false
  );

  check(
    'ID競合：返信状態',
    conflict.replyStatus,
    '送信保留'
  );

  check(
    'ID競合：応募者マスターを増やさない',
    conflictStore.applicants.length,
    2
  );

  // テスト3：入力不備
  const invalidStore = createApplicantStore_();
  const invalid = registerApplicationLocal_(
    invalidStore,
    {
      ...makeIncoming('guard-003'),
      name: ''
    }
  );

  check('入力不備：登録しない', invalid.registered, false);
  check('入力不備：返信しない', invalid.shouldReply, false);

  // テスト4：同じメールの再処理
  const duplicateStore = createApplicantStore_();

  registerApplicationLocal_(
    duplicateStore,
    makeIncoming('guard-004')
  );

  const duplicate = registerApplicationLocal_(
    duplicateStore,
    makeIncoming('guard-004')
  );

  check(
    '同一メッセージ再処理：登録しない',
    duplicate.registered,
    false
  );

  check(
    '同一メッセージ再処理：返信しない',
    duplicate.shouldReply,
    false
  );

  console.log(
    '応募者ID競合防止テスト結果：' +
    passed + '/' + total + '件成功'
  );
}