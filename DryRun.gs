/**
 * 【旧ルールの参考実装】メールアドレスのみで重複判定する初期版のドライラン。
 * 現行の重複判定は ApplicantDuplicateRules.gs（B＋C方式）を使用する。
 * 既存テスト（DryRunAdditionalTests.gs）の互換のため、判定内容は変更していない。
 *
 * 採用管理ドライラン（完全オフライン・架空データ専用）
 * 既存のコード.gsの末尾に追加して使います。
 * SpreadsheetApp / GmailApp / MailApp 等の外部サービスは使用しません。
 * 既存の安全ロックを解除・変更しません。
 */
function runRecruitmentDryRunDemo() {
  const existingApplicants = [
    { name: '山田花子', email: 'hanako@example.com', job: '事務スタッフ', status: '未対応' },
    { name: '佐藤太郎', email: 'taro@example.com', job: '製造スタッフ', status: '受付メール送信済み' }
  ];
  const incomingApplicants = [
    { name: '鈴木一郎', email: 'ichiro@example.com', job: '製造スタッフ' },
    { name: '山田花子', email: ' HANAKO@example.com ', job: '事務スタッフ' },
    { name: '高橋美咲', email: 'misaki@example.com', job: '事務スタッフ' },
    { name: '高橋美咲', email: 'MISAKI@example.com', job: '事務スタッフ' }
  ];

  const result = simulateRecruitmentDryRun_(existingApplicants, incomingApplicants);
  console.log('=== 採用管理ドライラン（架空データ）===');
  result.items.forEach(function(item, index) {
    console.log((index + 1) + '. ' + item.name + ' / ' + item.email + ' / ' + item.decision);
    if (item.decision === '登録予定') {
      console.log('  送信予定先（実際には送信しません）：' + item.email);
      console.log('  件名：' + item.mailSubject);
      console.log('  本文：\n' + item.mailBody);
    }
  });
  console.log('登録予定：' + result.registrationCount + '件');
  console.log('重複により見送り：' + result.duplicateCount + '件');
  console.log('入力不備：' + result.invalidCount + '件');
  console.log('※シート変更・メール送信・Gmail検索は一切行っていません。');
  return result;
}

function simulateRecruitmentDryRun_(existingApplicants, incomingApplicants) {
  const seen = new Set();
  existingApplicants.forEach(function(applicant) {
    const email = String(applicant.email || '').trim().toLowerCase();
    if (email) seen.add(email);
  });

  const items = [];
  let registrationCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;

  incomingApplicants.forEach(function(applicant) {
    const name = String(applicant.name || '').trim();
    const email = String(applicant.email || '').trim().toLowerCase();
    const job = String(applicant.job || '').trim();
    if (!name || !email || !job || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      items.push({ name: name, email: email, decision: '入力不備' });
      invalidCount++;
      return;
    }
    if (seen.has(email)) {
      items.push({ name: name, email: email, decision: '重複：登録しない' });
      duplicateCount++;
      return;
    }
    seen.add(email);
    registrationCount++;
    items.push({
      name: name,
      email: email,
      decision: '登録予定',
      mailSubject: '【採用受付】ご応募ありがとうございます（ドライラン）',
      mailBody: name + ' 様\n\n' + job + 'へのご応募ありがとうございます。\nご応募を受け付けました。\n\n※これはドライラン表示です。実際のメールは送信されません。'
    });
  });
  return {
    items: items,
    registrationCount: registrationCount,
    duplicateCount: duplicateCount,
    invalidCount: invalidCount
  };
}
