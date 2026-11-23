/**
 * 担当者確認・承認管理機能（保留継続・却下）
 * ローカル検証専用
 * Gmail送信・シート操作なし
 *
 * 変更点（2026-11-21）
 * - 第5引数 context（{actor: 担当者名}）を追加（省略可・既存呼び出しと互換）
 * - 理由は reviewReason（最新）に加え reviewHistory に全件残す
 * - 成功・拒否のいずれも操作履歴（auditLog）に記録する
 */

// 確認対象をIDから検索（応募ID → 確認IDの順）
function findReviewTarget_(store, targetId) {
  const application = store.applications.find(function(item) {
    return item.applicationId === targetId;
  });

  if (application) return application;

  return store.reviewQueue.find(function(item) {
    return item.reviewId === targetId;
  }) || null;
}

/** 担当者操作の拒否を操作履歴に残して返す */
function denyReviewOperation_(store, targetId, context, attempted, message) {
  appendAuditLog_(store, {
    action: AUDIT_ACTION.DENIED,
    targetId: targetId || null,
    actor: getActor_(context),
    result: '拒否',
    message: attempted + '：' + message
  });

  return {
    success: false,
    message: message
  };
}

function addReviewHistory_(store, target, action, note, context, at) {
  if (!Array.isArray(target.reviewHistory)) target.reviewHistory = [];
  target.reviewHistory.push({
    at: at || storeNow_(store),
    actor: getActor_(context),
    action: action,
    reason: note
  });
}

// 担当者による保留継続・却下
function processApplicantReviewLocal_(store, targetId, action, reason, context) {
  const target = findReviewTarget_(store, targetId);

  if (!target) {
    return denyReviewOperation_(store, targetId, context, action, '対象が見つかりません');
  }

  if (target.reviewStatus !== REVIEW_STATUS.PENDING) {
    return denyReviewOperation_(store, targetId, context, action, '確認待ちの応募ではありません');
  }

  const note = String(reason || '').trim();

  if (!note) {
    return denyReviewOperation_(store, targetId, context, action, '理由を入力してください');
  }

  const before = snapshotState_(target);
  const now = storeNow_(store);

  if (action === REVIEW_ACTION.HOLD) {
    target.reviewStatus = REVIEW_STATUS.PENDING;
    target.replyStatus = REPLY_STATUS.HOLD;
    target.reviewReason = note;
    addReviewHistory_(store, target, action, note, context, now);

    appendAuditLog_(store, {
      action: AUDIT_ACTION.HOLD,
      at: now,
      targetId: targetId,
      actor: getActor_(context),
      reason: note,
      before: before,
      after: snapshotState_(target)
    });

    return {
      success: true,
      message: '保留を継続しました',
      targetId: targetId
    };
  }

  if (action === REVIEW_ACTION.REJECT) {
    target.reviewStatus = REVIEW_STATUS.REJECTED;
    target.replyStatus = REPLY_STATUS.NOT_APPLICABLE;
    target.reviewReason = note;
    addReviewHistory_(store, target, action, note, context, now);

    appendAuditLog_(store, {
      action: AUDIT_ACTION.REJECT,
      at: now,
      targetId: targetId,
      actor: getActor_(context),
      reason: note,
      before: before,
      after: snapshotState_(target)
    });

    return {
      success: true,
      message: '応募情報を却下しました',
      targetId: targetId
    };
  }

  return denyReviewOperation_(store, targetId, context, String(action), '未対応の操作です');
}
