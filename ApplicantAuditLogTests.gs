/**
 * 操作履歴・理由履歴・ID採番・正規化のテスト
 * ローカル検証専用・架空データのみ
 */
function runApplicantAuditLogTests() {
  const t = createTestSuite_('操作履歴・採番テスト');

  let tick = 0;
  function fixedClock() {
    tick++;
    return '2026-11-21T10:00:' + String(tick).padStart(2, '0') + '+09:00';
  }

  // ----------------------------------------------------------
  // 受付・担当者操作の操作履歴
  // ----------------------------------------------------------
  const s = createApplicantStore_({ clock: fixedClock });

  const first = registerApplicationLocal_(s, {
    name: '山田太郎', email: 'yamada@example.com', job: '事務職', jobId: 'JOB001', messageId: 'LOG-001'
  });
  t.check('受付：操作履歴が1件追加', s.auditLog.length, 1);
  t.check('受付：履歴IDはL001', s.auditLog[0].logId, 'L001');
  t.check('受付：種類は受付', s.auditLog[0].action, '受付');
  t.check('受付：対象は応募ID', s.auditLog[0].targetId, first.applicationId);
  t.check('受付：時刻は注入した時計の値', s.auditLog[0].at, '2026-11-21T10:00:01+09:00');
  t.check('受付：自動処理の実行者はsystem', s.auditLog[0].actor, 'system');
  t.check('受付：応募に受付時刻を記録', s.applications[0].receivedAt, '2026-11-21T10:00:01+09:00');

  registerApplicationLocal_(s, {
    name: '山田太郎', email: 'yamada@example.com', job: '事務職', jobId: 'JOB001', messageId: 'LOG-001'
  });
  t.check('再処理：同一メッセージは操作履歴を増やさない', s.auditLog.length, 1);

  const mismatch = registerApplicationLocal_(s, {
    name: '山田花子', email: 'yamada@example.com', job: '製造職', jobId: 'JOB002', messageId: 'LOG-002'
  });
  t.check('確認待ち受付：履歴の対象は確認ID',
    s.auditLog[s.auditLog.length - 1].targetId, mismatch.reviewId);

  processApplicantReviewLocal_(s, mismatch.reviewId, '保留', '本人に確認中', { actor: '担当者A' });
  processApplicantReviewLocal_(s, mismatch.reviewId, '保留', '回答待ち', { actor: '担当者B' });

  const target = findReviewTarget_(s, mismatch.reviewId);
  t.check('理由履歴：保留理由を2件とも保持', target.reviewHistory.length, 2);
  t.check('理由履歴：1件目の理由', target.reviewHistory[0].reason, '本人に確認中');
  t.check('理由履歴：2件目の担当者', target.reviewHistory[1].actor, '担当者B');
  t.check('理由履歴：最新理由は従来の項目にも保存', target.reviewReason, '回答待ち');

  const holdLog = s.auditLog[s.auditLog.length - 1];
  t.check('操作履歴：保留の担当者', holdLog.actor, '担当者B');
  t.check('操作履歴：保留理由', holdLog.reason, '回答待ち');
  t.check('操作履歴：変更前の状態', holdLog.before.reviewStatus, '確認待ち');

  const logCountBefore = s.auditLog.length;
  const denied = processApplicantReviewLocal_(s, mismatch.reviewId, '却下', '', { actor: '担当者A' });
  t.check('拒否：理由なしの却下は失敗', denied.success, false);
  t.check('拒否：拒否も操作履歴に残す', s.auditLog.length, logCountBefore + 1);
  t.check('拒否：結果は拒否', s.auditLog[s.auditLog.length - 1].result, '拒否');
  t.check('拒否：状態は変わらない', findReviewTarget_(s, mismatch.reviewId).reviewStatus, '確認待ち');

  const approved = approveApplicantReviewLocal_(
    s, mismatch.reviewId, '既存応募者', first.applicantId,
    { actor: '担当者A', reason: '旧姓での応募と本人確認済み' }
  );
  const approveLog = s.auditLog[s.auditLog.length - 1];
  t.check('承認：成功', approved.success, true);
  t.check('承認：操作履歴の種類', approveLog.action, '承認');
  t.check('承認：対象は確認ID', approveLog.targetId, mismatch.reviewId);
  t.check('承認：変更後の応募者ID', approveLog.after.applicantId, first.applicantId);
  t.check('承認：承認理由', approveLog.reason, '旧姓での応募と本人確認済み');

  const approvedApp = s.applications.find(function(a) {
    return a.applicationId === approved.applicationId;
  });
  t.check('承認：元の判定を保持', approvedApp.originalDecision, '担当者確認待ち：氏名不一致');
  t.check('承認：元の確認IDを保持', approvedApp.reviewId, mismatch.reviewId);
  t.check('承認：保留理由の履歴を引き継ぐ', approvedApp.reviewHistory.length, 3);
  t.check('承認：理由履歴と操作履歴の時刻が一致', approvedApp.reviewHistory[2].at, approveLog.at);
  t.check('保留：理由履歴と操作履歴の時刻が一致', target.reviewHistory[1].at, holdLog.at);

  const ids = s.auditLog.map(function(l) { return l.logId; });
  t.check('操作履歴：IDは重複しない', new Set(ids).size, ids.length);

  // ----------------------------------------------------------
  // 採番の復元（シートから読み込んだデータを想定）
  // ----------------------------------------------------------
  const loaded = createApplicantStore_();
  loaded.applicants.push(
    { applicantId: 'A001', name: '既存一', email: 'one@example.com' },
    { applicantId: 'A007', name: '既存七', email: 'seven@example.com' }
  );
  loaded.applications.push({
    applicationId: 'E003', applicantId: 'A001', name: '既存一', email: 'one@example.com',
    job: '事務職', jobId: 'JOB001', messageId: 'OLD-1', reviewStatus: '確認不要', replyStatus: '送信待ち'
  });
  loaded.reviewQueue.push({
    reviewId: 'R010', name: '保留中', email: 'hold@example.com', job: '事務職',
    jobId: '', messageId: 'OLD-2', reviewStatus: '確認待ち', replyStatus: '送信保留'
  });
  loaded.auditLog.push({ logId: 'L005' });

  restoreStoreCounters_(loaded);
  t.check('採番復元：応募者', loaded.nextApplicantNumber, 8);
  t.check('採番復元：応募', loaded.nextApplicationNumber, 4);
  t.check('採番復元：確認', loaded.nextReviewNumber, 11);
  t.check('採番復元：操作履歴', loaded.nextAuditNumber, 6);

  const fresh = registerApplicationLocal_(loaded, {
    name: '新人', email: 'new@example.com', job: '営業職', jobId: 'JOB002', messageId: 'NEW-1'
  });
  t.check('採番復元：新しい応募者IDは最大値の次', fresh.applicantId, 'A008');
  t.check('採番復元：新しい応募IDは最大値の次', fresh.applicationId, 'E004');
  t.check('採番復元：操作履歴IDは最大値の次', loaded.auditLog[loaded.auditLog.length - 1].logId, 'L006');

  t.check('採番：形式外のIDは無視', nextNumberFromIds_('A', ['A002', 'X999', '', null, 'A1x']), 3);
  t.check('採番：空なら1から', nextNumberFromIds_('E', []), 1);

  // ----------------------------------------------------------
  // 正規化・定数
  // ----------------------------------------------------------
  t.check('正規化：氏名の空白を無視', isSameName_('山田　太郎', ' 山田 太郎 '), true);
  t.check('正規化：全角英字の氏名', isSameName_('ＴＡＲＯ', 'TARO'), true);
  t.check('正規化：空の氏名同士は一致としない', isSameName_('', ' '), false);
  t.check('正規化：メールの全角・大文字', normalizeEmail_(' ＴＡＲＯ＠Example.COM '), 'taro@example.com');
  t.check('正規化：案件IDの全角', normalizeIdentifier_(' ＪＯＢ００１ '), 'JOB001');

  try { REVIEW_STATUS.PENDING = '改変'; } catch (e) { /* strictモードでは例外 */ }
  t.check('定数：状態値は書き換えできない', REVIEW_STATUS.PENDING, '確認待ち');

  return t.done();
}
