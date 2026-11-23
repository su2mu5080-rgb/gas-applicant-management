/**
 * デモ・テスト用の架空データ
 * 実在の人物・企業とは関係ありません。メールアドレスは全て example.com（RFC 2606 の予約ドメイン）。
 */

function getDemoJobMaster_() {
  return [
    { jobId: 'JOB-101', jobName: '事務スタッフ', subjectKeyword: '事務スタッフ', active: true },
    { jobId: 'JOB-102', jobName: '製造スタッフ', subjectKeyword: '製造スタッフ', active: true },
    { jobId: 'JOB-103', jobName: '営業職', subjectKeyword: '営業', active: true },
    { jobId: 'JOB-900', jobName: '倉庫スタッフ', subjectKeyword: '倉庫', active: false }
  ];
}

function buildDemoMailBody_(fields) {
  const lines = ['新しい応募がありました。', ''];
  Object.keys(fields).forEach(function(label) {
    lines.push(label + '：' + fields[label]);
  });
  lines.push('', '※このメールはGAS応募通知テスト（架空データ）です。');
  return lines.join('\n');
}

/**
 * 1回目の取り込みで想定する架空メール
 *   新規応募／職種名での案件引き当て／件名での引き当て／再応募／氏名不一致／入力不備／案件不明
 */
function getDemoMails_() {
  function mail(id, thread, subject, fields, day) {
    return {
      messageId: id,
      threadId: thread,
      subject: subject,
      from: '求人サイト通知 <notify@jobs.example.com>',
      date: '2026-11-' + day + 'T09:00:00.000Z',
      plainBody: buildDemoMailBody_(fields)
    };
  }

  return [
    mail('demo-msg-001', 'demo-th-001', '【GAS応募通知テスト】事務スタッフへの応募',
      { '氏名': '青木 陽菜', 'メールアドレス': 'aoki.hina@example.com', '応募職種': '事務スタッフ', '募集案件ID': 'JOB-101' }, '10'),
    mail('demo-msg-002', 'demo-th-002', '【GAS応募通知テスト】製造スタッフへの応募',
      { '氏名': '石井 蓮', 'メールアドレス': 'ishii.ren@example.com', '応募職種': '製造スタッフ' }, '11'),
    mail('demo-msg-003', 'demo-th-003', '【GAS応募通知テスト】営業（法人向け）',
      { 'お名前': '上田 結衣', 'メール': '上田 結衣 <ueda.yui@example.com>', '職種': 'ルート営業' }, '12'),
    mail('demo-msg-004', 'demo-th-004', '【GAS応募通知テスト】事務スタッフへの応募',
      { '氏名': '青木　陽菜', 'メールアドレス': 'AOKI.HINA@example.com', '応募職種': '事務スタッフ', '募集案件ID': 'JOB-101' }, '13'),
    mail('demo-msg-005', 'demo-th-005', '【GAS応募通知テスト】製造スタッフへの応募',
      { '氏名': '石井 花', 'メールアドレス': 'ishii.ren@example.com', '応募職種': '製造スタッフ' }, '14'),
    mail('demo-msg-006', 'demo-th-006', '【GAS応募通知テスト】応募',
      { '氏名': '江藤 湊', '応募職種': '事務スタッフ' }, '15'),
    mail('demo-msg-007', 'demo-th-007', '【GAS応募通知テスト】倉庫スタッフへの応募',
      { '氏名': '大野 さくら', 'メールアドレス': 'ono.sakura@example.com', '応募職種': '倉庫スタッフ' }, '16')
  ];
}
