/**
 * 担当者による応募承認機能
 * ローカル検証専用
 * Gmail送信・スプレッドシート更新なし
 *
 * action:
 *   '既存応募者' → 指定した応募者IDに紐付け
 *   '新規応募者' → 新しい応募者IDを発行
 *   '通常承認'   → 既に応募履歴に登録済みの応募を承認
 *
 * 対象ごとに許可される操作
 *   応募履歴の確認待ち（応募者ID確定済み）     → 通常承認のみ
 *   確認待ちキュー：応募者ID競合               → 既存応募者のみ（同じメールの応募者IDを指定）
 *   確認待ちキュー：氏名不一致                 → 既存応募者 または 新規応募者
 *   確認待ちキュー：その他（案件IDなし等）
 *       同じメールの応募者が登録済み           → 既存応募者のみ
 *       同じメールの応募者が未登録             → 新規応募者のみ
 *
 * 変更点（2026-11-21）
 * - 同じメールアドレスの応募者が既にいるのに「新規応募者」で承認でき、
 *   同一人物に応募者IDが2つできる不具合を修正
 * - 応募者ID競合の確認待ちを「新規応募者」で承認でき、IDが3つ目に増える不具合を修正
 * - 確認待ちキューの応募を既存応募者に紐付ける操作を、氏名不一致以外でも可能にした
 * - 第5引数 context（{actor, reason}）を追加（省略可）。承認・拒否を操作履歴に記録
 */
function approveApplicantReviewLocal_(store, targetId, action, applicantId, context) {
  const target = findReviewTarget_(store, targetId);

  function deny(message) {
    return denyReviewOperation_(store, targetId, context, '承認（' + action + '）', message);
  }

  if (!target) {
    return deny('対象が見つかりません');
  }

  if (target.reviewStatus !== REVIEW_STATUS.PENDING) {
    return deny('確認待ちの応募ではありません');
  }

  // 募集案件IDが未設定の場合は承認を禁止
  if (!normalizeIdentifier_(target.jobId)) {
    return deny('募集案件IDが未設定のため承認できません');
  }

  // 確認待ち応募の重複を検出（確認待ちキュー・応募履歴の両方）
  const pendingDuplicate = findPendingDuplicateLocal_(store, target);

  if (pendingDuplicate.hasDuplicate) {
    return deny('同一応募者・同一案件の重複疑いがあるため承認できません');
  }

  const isReviewQueue = store.reviewQueue.includes(target);
  const sameEmailApplicants = findApplicantsByEmail_(store, target.email);

  // 操作の妥当性チェック
  if (!isReviewQueue) {
    if (action !== APPROVAL_ACTION.NORMAL) {
      return deny('通常承認を指定してください');
    }
  } else if (target.decision === APPLICANT_DECISION.REVIEW_ID_CONFLICT) {
    if (action !== APPROVAL_ACTION.LINK_EXISTING) {
      return deny('応募者ID競合のため、既存応募者IDを指定して紐付けてください');
    }
  } else if (target.decision === APPLICANT_DECISION.REVIEW_NAME_MISMATCH) {
    if (action !== APPROVAL_ACTION.LINK_EXISTING &&
        action !== APPROVAL_ACTION.CREATE_NEW) {
      return deny('応募者の紐付け方法を指定してください');
    }
  } else if (sameEmailApplicants.length > 0) {
    if (action !== APPROVAL_ACTION.LINK_EXISTING) {
      return deny('同じメールアドレスの応募者が登録済みです。既存応募者として紐付けてください');
    }
  } else if (action !== APPROVAL_ACTION.CREATE_NEW) {
    return deny('登録済みの応募者がいないため、新規応募者として承認してください');
  }

  let person = null;

  if (action === APPROVAL_ACTION.LINK_EXISTING) {
    person = store.applicants.find(function(item) {
      return item.applicantId === applicantId;
    });

    if (!person) {
      return deny('指定した応募者IDが存在しません');
    }

    // メールアドレスが異なる応募者への誤紐付けを防止
    if (normalizeEmail_(person.email) !== normalizeEmail_(target.email)) {
      return deny('メールアドレスが一致しません');
    }
  }

  if (action === APPROVAL_ACTION.NORMAL) {
    person = store.applicants.find(function(item) {
      return item.applicantId === target.applicantId;
    });

    if (!person) {
      return deny('登録済み応募者が見つかりません');
    }
  }

  const before = snapshotState_(target);
  const now = storeNow_(store);

  if (action === APPROVAL_ACTION.CREATE_NEW) {
    person = {
      applicantId: formatApplicantId_('A', store.nextApplicantNumber++),
      name: target.name,
      email: target.email
    };

    store.applicants.push(person);
  }

  const note = String((context && context.reason) || '').trim();

  if (isReviewQueue) {
    const applicationId = formatApplicantId_('E', store.nextApplicationNumber++);
    const history = (target.reviewHistory || []).slice();
    history.push({
      at: now,
      actor: getActor_(context),
      action: '承認（' + action + '）',
      reason: note
    });

    store.applications.push({
      name: target.name,
      email: target.email,
      job: target.job,
      jobId: target.jobId,
      messageId: target.messageId,
      applicantId: person.applicantId,
      applicationId: applicationId,
      decision: APPLICANT_DECISION.APPROVED,
      originalDecision: target.decision,
      reviewId: target.reviewId,
      reviewStatus: REVIEW_STATUS.APPROVED,
      replyStatus: REPLY_STATUS.READY,
      receivedAt: target.receivedAt,
      reviewHistory: history
    });

    // 確認待ちキューから削除
    store.reviewQueue = store.reviewQueue.filter(function(item) {
      return item !== target;
    });

    appendAuditLog_(store, {
      action: AUDIT_ACTION.APPROVE,
      at: now,
      targetId: target.reviewId,
      actor: getActor_(context),
      reason: note,
      before: before,
      after: {
        decision: APPLICANT_DECISION.APPROVED,
        reviewStatus: REVIEW_STATUS.APPROVED,
        replyStatus: REPLY_STATUS.READY,
        applicantId: person.applicantId,
        jobId: target.jobId
      },
      message: action + ' → ' + applicationId
    });

    return {
      success: true,
      message: '応募を承認しました',
      applicantId: person.applicantId,
      applicationId: applicationId
    };
  }

  // 既に応募履歴に登録済みの場合
  target.reviewStatus = REVIEW_STATUS.APPROVED;
  target.replyStatus = REPLY_STATUS.READY;
  if (!Array.isArray(target.reviewHistory)) target.reviewHistory = [];
  target.reviewHistory.push({
    at: now,
    actor: getActor_(context),
    action: '承認（' + action + '）',
    reason: note
  });

  appendAuditLog_(store, {
    action: AUDIT_ACTION.APPROVE,
    at: now,
    targetId: target.applicationId,
    actor: getActor_(context),
    reason: note,
    before: before,
    after: snapshotState_(target),
    message: action
  });

  return {
    success: true,
    message: '応募を承認しました',
    applicantId: person.applicantId,
    applicationId: target.applicationId
  };
}
