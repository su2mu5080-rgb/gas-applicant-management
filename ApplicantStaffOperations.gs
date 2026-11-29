/**
 * 担当者操作の一括実行
 * ローカル検証専用・Gmail／スプレッドシートへのアクセスなし
 *
 * 担当者は「要対応」シートの操作列に「操作」「理由」などを入力し、メニューから実行する。
 * ここでは入力内容（tablesToStore_() の staffInputs）を受け取り、既存の業務ロジックを呼ぶ。
 *
 * 操作できる内容
 *   種類「応募の確認」　：案件ID設定／保留／却下／承認：既存応募者に紐付け／承認：新規応募者として登録／承認：通常
 *   種類「返信の確認」　：再処理許可／取消
 *   種類「取り込みエラー」：再取り込み許可／対象外にする
 *   （種類は対象IDから判定する。シートの「種類」列は表示用で、書き換えられても判定に使わない）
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

  const kind = todoKindOfTarget_(id);
  const allowed = STAFF_OPERATIONS_BY_KIND[kind] || [];
  if (allowed.indexOf(action) === -1) {
    return deny('「' + kind + '」では使えない操作です：' + (action || '（未選択）') + '（使える操作：' + allowed.join('／') + '）');
  }

  if (kind === TODO_KIND.REVIEW) {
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

  if (kind === TODO_KIND.REPLY) {
    if (action === STAFF_OPERATION.REPLY_RETRY) return allowReplyRetry_(store, id, input.reason, ctx);
    return cancelReply_(store, id, input.reason, ctx);
  }

  if (action === STAFF_OPERATION.INTAKE_DISMISS) return dismissIntakeError_(store, id, input.reason, ctx);
  return allowIntakeRetry_(store, id, input.reason, ctx);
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

/**
 * 実行前の確認メッセージ（メモリ上で試した結果から作る。シートは変更しない）
 * @param {object[]} results applyStaffOperations_() をメモリ上で実行した結果
 * @returns {{count: number, failures: number, lines: string[]}}
 */
function buildStaffConfirmMessage_(results) {
  const failures = results.filter(function(r) { return !r.success; });
  const byAction = {};
  results.forEach(function(r) { byAction[r.action] = (byAction[r.action] || 0) + 1; });
  const lines = ['次の ' + results.length + '件の操作を実行します。よろしいですか？', ''];
  Object.keys(byAction).forEach(function(action) { lines.push('・' + action + '：' + byAction[action] + '件'); });
  lines.push('');
  results.slice(0, 10).forEach(function(r) {
    lines.push((r.success ? '　' : '　⚠ ') + r.targetId + '　' + r.action + (r.success ? '' : '（エラーになります：' + r.message + '）'));
  });
  if (results.length > 10) lines.push('　ほか ' + (results.length - 10) + '件');
  if (failures.length) {
    lines.push('', '⚠ ' + failures.length + '件はエラーになる見込みです。「いいえ」を押して入力を直すこともできます。');
  }
  lines.push('', '「はい」で実行、「いいえ」で取りやめます（取りやめた場合は何も変更しません）。');
  return { count: results.length, failures: failures.length, lines: lines };
}

function summarizeStaffResults_(results) {
  const ok = results.filter(function(r) { return r.success; }).length;
  const lines = ['担当者操作：' + results.length + '件（成功' + ok + '件／エラー' + (results.length - ok) + '件）'];
  results.forEach(function(r) {
    lines.push((r.success ? '  完了 ' : '  エラー ') + r.targetId + ' ' + r.action + '：' + r.message);
  });
  return lines;
}
