/**
 * 担当者操作の一括実行
 * ローカル検証専用・Gmail／スプレッドシートへのアクセスなし
 *
 * 担当者は各シートの操作列に「操作」「理由」などを入力し、メニューから実行する。
 * ここでは入力内容（tablesToStore_() の staffInputs）を受け取り、既存の業務ロジックを呼ぶ。
 *
 * 操作できる内容
 *   確認待ち一覧：案件ID設定／保留／却下／承認：既存応募者に紐付け／承認：新規応募者として登録／承認：通常
 *   返信管理　　：再処理許可／取消
 *   取り込みエラー：再取り込み許可
 *
 * 安全のための規則
 *   - 案件ID設定以外は理由が必須（承認も含む）
 *   - 承認と案件ID設定を同じ行で同時に行わない（案件ID設定後の判定を担当者が確認してから承認する）
 *   - 1行ずつ独立に処理し、失敗した行は状態を変えずにエラーを返す
 */

const STAFF_APPROVAL_ACTIONS = Object.freeze({
  '承認：既存応募者に紐付け': APPROVAL_ACTION.LINK_EXISTING,
  '承認：新規応募者として登録': APPROVAL_ACTION.CREATE_NEW,
  '承認：通常': APPROVAL_ACTION.NORMAL
});

function applyOneStaffOperation_(store, input, context) {
  const ctx = { actor: getActor_(context), reason: input.reason };
  const id = input.targetId;
  const action = input.action;

  function deny(message) {
    return denyReviewOperation_(store, id, ctx, action || '（操作なし）', message);
  }

  if (!id) return deny('対象IDがありません');

  const allowed = STAFF_OPERATIONS_BY_SHEET[input.sheet] || [];
  if (allowed.indexOf(action) === -1) {
    return deny('このシートでは使えない操作です：' + action + '（使える操作：' + allowed.join('／') + '）');
  }

  if (input.sheet === SHEET_NAMES.REVIEW_VIEW) {
    if (action === STAFF_OPERATION.ASSIGN_JOB_ID) {
      return assignApplicantJobIdLocal_(store, id, input.jobId, ctx);
    }
    if (action === STAFF_OPERATION.HOLD || action === STAFF_OPERATION.REJECT) {
      return processApplicantReviewLocal_(store, id, action, input.reason, ctx);
    }
    if (!input.reason) return deny('承認の理由を入力してください');
    if (input.jobId) return deny('案件IDは「案件ID設定」で先に設定し、判定を確認してから承認してください');
    return approveApplicantReviewLocal_(
      store, id, STAFF_APPROVAL_ACTIONS[action], input.applicantId, ctx
    );
  }

  if (input.sheet === SHEET_NAMES.OUTBOX) {
    if (action === STAFF_OPERATION.REPLY_RETRY) return allowReplyRetry_(store, id, input.reason, ctx);
    return cancelReply_(store, id, input.reason, ctx);
  }

  if (input.sheet === SHEET_NAMES.INTAKE_ERRORS) {
    return allowIntakeRetry_(store, id, input.reason, ctx);
  }

  return deny('未対応のシートです');
}

/**
 * @param {object} store
 * @param {object[]} inputs tablesToStore_() の staffInputs
 * @param {object} [context] { actor }
 * @returns {Array<{sheet, targetId, action, success, message}>}
 */
function applyStaffOperations_(store, inputs, context) {
  return (inputs || []).map(function(input) {
    let result;
    try {
      result = applyOneStaffOperation_(store, input, context);
    } catch (e) {
      // 想定外の例外も1行の失敗として扱い、他の行の処理は続ける
      result = denyReviewOperation_(store, input.targetId, context, input.action,
        '想定外のエラー：' + (e && e.message));
    }
    return {
      sheet: input.sheet,
      targetId: input.targetId,
      action: input.action,
      success: result.success === true,
      message: result.message
    };
  });
}

function summarizeStaffResults_(results) {
  const ok = results.filter(function(r) { return r.success; }).length;
  const lines = ['担当者操作：' + results.length + '件（成功' + ok + '件／エラー' + (results.length - ok) + '件）'];
  results.forEach(function(r) {
    lines.push((r.success ? '  完了 ' : '  エラー ') + r.targetId + ' ' + r.action + '：' + r.message);
  });
  return lines;
}
