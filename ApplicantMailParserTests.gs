/**
 * メール解析・案件ID引き当てのテスト
 * ローカル検証専用・架空データのみ
 */
function runApplicantMailParserTests() {
  const t = createTestSuite_('メール解析テスト');

  function body(lines) { return lines.join('\n'); }

  const basic = parseApplicationMail_({
    messageId: ' m-001 ',
    subject: '応募通知',
    plainBody: body(['新しい応募がありました。', '', '氏名：田中 太郎', 'メールアドレス：Tanaka@Example.com', '応募職種：製造スタッフ'])
  });
  t.check('基本形式：解析成功', basic.ok, true);
  t.check('基本形式：氏名', basic.applicant.name, '田中 太郎');
  t.check('基本形式：メールは小文字化', basic.applicant.email, 'tanaka@example.com');
  t.check('基本形式：職種', basic.applicant.job, '製造スタッフ');
  t.check('基本形式：メッセージIDの空白除去', basic.applicant.messageId, 'm-001');
  t.check('基本形式：案件IDなしは空', basic.applicant.jobId, '');

  const variants = parseApplicationMail_({
    messageId: 'm-002',
    plainBody: body(['【お名前】 鈴木 花子', 'E-mail: 鈴木花子 <hanako.suzuki@example.com>', '職種 : 事務', '求人ID：ＪＯＢ－１０１'])
  });
  t.check('表記ゆれ：【】形式の氏名', variants.applicant.name, '鈴木 花子');
  t.check('表記ゆれ：表示名付きアドレス', variants.applicant.email, 'hanako.suzuki@example.com');
  t.check('表記ゆれ：半角コロン＋空白', variants.applicant.job, '事務');
  t.check('表記ゆれ：全角の案件ID', variants.applicant.jobId, 'JOB-101');

  const tricky = parseApplicationMail_({
    messageId: 'm-003',
    plainBody: body(['職種名：誤認してはいけない行', '応募職種：営業職', '氏名：佐藤一郎', 'メールアドレス：mailto:sato@example.com'])
  });
  t.check('誤認防止：「職種名」行を職種として扱わない', tricky.applicant.job, '営業職');
  t.check('誤認防止：mailto: を除去', tricky.applicant.email, 'sato@example.com');

  const missing = parseApplicationMail_({
    messageId: 'm-004',
    plainBody: body(['氏名：', 'メールアドレス：not-an-email', '応募職種：事務'])
  });
  t.check('不備：解析失敗', missing.ok, false);
  t.check('不備：氏名なしを検出', missing.errors.indexOf('氏名がありません') !== -1, true);
  t.check('不備：メール形式不正を検出', missing.errors.indexOf('メールアドレスの形式が不正です') !== -1, true);

  const noId = parseApplicationMail_({ plainBody: body(['氏名：A', 'メールアドレス：a@example.com', '応募職種：事務']) });
  t.check('不備：メッセージIDなしは失敗', noId.ok, false);

  t.check('本文全文は結果に含めない',
    JSON.stringify(basic).indexOf('新しい応募がありました') === -1, true);

  // ---------------- よくある通知メールの形式 ----------------
  const block = parseApplicationMail_({
    messageId: 'f-001',
    plainBody: body([
      '求人サイトより新しい応募がありました。',
      '',
      '■氏名',
      '山田 太郎',
      '■氏名（カナ）',
      'ヤマダ タロウ',
      '■メールアドレス',
      'taro.yamada@example.com',
      '■応募職種',
      '倉庫内軽作業',
      '■求人番号',
      'ＡＢ－１２３４'
    ])
  });
  t.check('見出しの次の行：解析成功', block.ok, true);
  t.check('見出しの次の行：氏名', block.applicant.name, '山田 太郎');
  t.check('見出しの次の行：カナの行を氏名にしない', block.applicant.name.indexOf('ヤマダ') === -1, true);
  t.check('見出しの次の行：メール', block.applicant.email, 'taro.yamada@example.com');
  t.check('見出しの次の行：職種', block.applicant.job, '倉庫内軽作業');
  t.check('見出しの次の行：求人番号を案件IDとして読む', block.applicant.jobId, 'AB-1234');

  const bracketBlock = parseApplicationMail_({
    messageId: 'f-002',
    plainBody: body(['【お名前】', '佐藤 花子', '【メールアドレス】', 'hanako@example.com', '【応募先】', '一般事務'])
  });
  t.check('【】見出しの次の行：氏名', bracketBlock.applicant.name, '佐藤 花子');
  t.check('【】見出しの次の行：応募先を職種として読む', bracketBlock.applicant.job, '一般事務');

  const spaced = parseApplicationMail_({
    messageId: 'f-003',
    plainBody: body(['名前 を入力してください。', '氏名　鈴木 一郎', 'Eメール　ichiro@example.com', '募集職種　製造スタッフ'])
  });
  t.check('空白区切り：氏名', spaced.applicant.name, '鈴木 一郎');
  t.check('空白区切り：文章の行は誤認しない', spaced.applicant.name.indexOf('入力') === -1, true);
  t.check('空白区切り：メール', spaced.applicant.email, 'ichiro@example.com');
  t.check('空白区切り：募集職種', spaced.applicant.job, '製造スタッフ');

  const kanji = parseApplicationMail_({
    messageId: 'f-004',
    plainBody: body(['●氏名(カナ)：タナカ ジロウ', '●氏名(漢字)：田中 次郎', '●PCメールアドレス：jiro@example.com', '●職種：販売'])
  });
  t.check('漢字・カナ併記：漢字の氏名を読む', kanji.applicant.name, '田中 次郎');
  t.check('漢字・カナ併記：PCメールアドレス', kanji.applicant.email, 'jiro@example.com');

  const emptyNext = parseApplicationMail_({
    messageId: 'f-005',
    plainBody: body(['■氏名', '■メールアドレス', 'x@example.com', '■職種', '事務'])
  });
  t.check('見出しが続く：次の見出しを値にしない', emptyNext.applicant.name, '');
  t.check('見出しが続く：氏名なしとして取り込みエラー', emptyNext.ok, false);

  const footer = parseApplicationMail_({
    messageId: 'f-006',
    plainBody: body(['Mail 配信のお知らせ', '氏名：林 三郎', 'メールアドレス：saburo@example.com', '職種：事務', '', 'Mail: support@jobs.example.com'])
  });
  t.check('誤認防止：「@」のない Mail 行はメールにしない', footer.applicant.email, 'saburo@example.com');

  // ---------------- 案件ID引き当て ----------------
  const master = getDemoJobMaster_();

  t.check('引き当て：本文の案件IDがマスターにある',
    resolveJobId_({ jobId: 'JOB-102', job: '何でも' }, '', master).jobId, 'JOB-102');

  const unknownId = resolveJobId_({ jobId: 'JOB-999', job: '事務スタッフ' }, '', master);
  t.check('引き当て：マスターにない案件IDは採用しない', unknownId.jobId, '');
  t.check('引き当て：マスターにない案件IDは警告', unknownId.warning !== '', true);

  t.check('引き当て：無効な案件IDは採用しない',
    resolveJobId_({ jobId: 'JOB-900', job: '' }, '', master).jobId, '');

  const byName = resolveJobId_({ jobId: '', job: '事務 スタッフ' }, '', master);
  t.check('引き当て：職種名（空白違い）で一致', byName.jobId, 'JOB-101');
  t.check('引き当て：方法は職種名', byName.source, '職種名');

  const bySubject = resolveJobId_({ jobId: '', job: 'ルート営業' }, '【応募】営業（法人）', master);
  t.check('引き当て：件名キーワードで一致', bySubject.jobId, 'JOB-103');

  const ambiguous = resolveJobId_(
    { jobId: '', job: '経理' }, '事務スタッフ・営業の兼任', master
  );
  t.check('引き当て：件名で複数該当なら空', ambiguous.jobId, '');
  t.check('引き当て：複数該当は警告', ambiguous.warning, '件名に該当する案件が複数あります');

  const inactive = resolveJobId_({ jobId: '', job: '倉庫スタッフ' }, '倉庫スタッフへの応募', master);
  t.check('引き当て：無効な案件には職種名・件名でも一致しない', inactive.jobId, '');

  t.check('引き当て：マスター未設定なら本文の案件IDを使う',
    resolveJobId_({ jobId: 'JOB-777', job: '' }, '', []).jobId, 'JOB-777');

  return t.done();
}
