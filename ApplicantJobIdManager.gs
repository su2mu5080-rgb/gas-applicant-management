/**
 * 募集案件IDの設定機能
 * ローカル検証専用
 * Gmail送信・シート操作なし
 *
 * 案件IDを設定すると重複判定をやり直すが、承認・返信は行わない（確認待ち・送信保留のまま）。
 *
 * 変更点（2026-11-21）
 * - 第4引数 context（{actor}）を追加（省略可）。設定・拒否を操作履歴に記録
 */
function assignApplicantJobIdLocal_(store, targetId, jobId, context) {
  const normalizedJobId = normalizeIdentifier_(jobId);

  function deny(message) {
    return denyReviewOperation_(store, targetId, context, '案件ID設定', message);
  }

  if (!normalizedJobId) {
    return deny('募集案件IDを入力してください');
  }

  // 応募履歴と確認待ちキューの両方から検索
  const target = findReviewTarget_(store, targetId);

  if (!target) {
    return deny('確認対象が見つかりません');
  }

  if (target.reviewStatus !== REVIEW_STATUS.PENDING) {
    return deny('確認待ちの応募ではありません');
  }

  if (normalizeIdentifier_(target.jobId)) {
    return deny('募集案件IDは既に設定されています');
  }

  // 今回の応募自身を除いた既存履歴で再判定
  const existing = store.applications.filter(function(item) {
    return item !== target &&
      normalizeIdentifier_(item.messageId) !== normalizeIdentifier_(target.messageId);
  });

  const result = judgeApplicantApplication_(
    {
      name: target.name,
      email: target.email,
      job: target.job,
      jobId: normalizedJobId,
      messageId: target.messageId
    },
    existing
  );

  // 入力不備などの場合は変更しない
  if (
    result.decision === APPLICANT_DECISION.INVALID ||
    result.decision === APPLICANT_DECISION.SAME_MESSAGE
  ) {
    return deny('重複判定を更新できませんでした');
  }

  const before = snapshotState_(target);

  target.jobId = normalizedJobId;

  // 案件ID設定後、確認待ち応募の重複を検出
  const pendingDuplicate = findPendingDuplicateLocal_(store, target);

  // 応募者ID競合・氏名不一致の判定を優先
  if (
    pendingDuplicate.hasDuplicate &&
    target.decision !== APPLICANT_DECISION.REVIEW_ID_CONFLICT &&
    result.decision !== APPLICANT_DECISION.REVIEW_NAME_MISMATCH
  ) {
    result.decision = APPLICANT_DECISION.REVIEW_SAME_JOB;
  }

  // 応募者ID競合は再判定だけで解消しない
  if (target.decision !== APPLICANT_DECISION.REVIEW_ID_CONFLICT) {
    target.decision = result.decision;
  }

  // 案件ID設定だけでは承認・送信しない
  target.reviewStatus = REVIEW_STATUS.PENDING;
  target.replyStatus = REPLY_STATUS.HOLD;

  appendAuditLog_(store, {
    action: AUDIT_ACTION.ASSIGN_JOB_ID,
    targetId: targetId,
    actor: getActor_(context),
    before: before,
    after: snapshotState_(target),
    message: normalizedJobId
  });

  return {
    success: true,
    message: '募集案件IDを設定しました',
    targetId: targetId,
    jobId: normalizedJobId,
    decision: target.decision,
    reviewStatus: target.reviewStatus,
    replyStatus: target.replyStatus
  };
}
