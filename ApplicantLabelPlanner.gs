/**
 * Gmailの表示用ラベルの計画
 * ローカル検証専用・Gmailへのアクセスなし
 *
 * 位置づけ
 *   ラベルは担当者がGmail上で状況を把握するための「目印」であり、処理済みかどうかの判定には使わない。
 *   判定は常にシート上のメッセージIDで行う（ラベルはスレッド単位のため、1通ずつの判定に使えない）。
 *
 * 計算方法
 *   シートの状態から各メッセージのあるべきラベルを決め、スレッド単位でまとめる。
 *   現在のラベルとの差分（付ける／外す）だけを返すため、毎回実行しても結果は同じ（冪等）。
 *   保存後にラベル付けが失敗しても、次回の実行で自動的に追いつく。
 *   このシステムが管理する3種類のラベル以外には触れない。
 */

function buildThreadLabelNames_(settings) {
  const prefix = (settings && settings.labelPrefix) || DEFAULT_REPLY_SETTINGS.labelPrefix;
  return {
    registered: prefix + '/' + THREAD_LABEL_KIND.REGISTERED,
    review: prefix + '/' + THREAD_LABEL_KIND.REVIEW,
    error: prefix + '/' + THREAD_LABEL_KIND.ERROR
  };
}

/** 1通のメッセージに対するラベル（該当なしは空配列） */
function desiredLabelsForMessage_(store, messageId, names) {
  const id = normalizeIdentifier_(messageId);
  if (!id) return [];

  const labels = [];
  const application = store.applications.find(function(a) {
    return normalizeIdentifier_(a.messageId) === id;
  });
  const queued = store.reviewQueue.find(function(r) {
    return normalizeIdentifier_(r.messageId) === id;
  });

  if (application || queued) {
    labels.push(names.registered);
    const pending = (application && application.reviewStatus === REVIEW_STATUS.PENDING) ||
      (queued && queued.reviewStatus === REVIEW_STATUS.PENDING);
    if (pending) labels.push(names.review);
    return labels;
  }

  const error = findIntakeError_(store, id);
  if (error && error.status !== INTAKE_ERROR_STATUS.RESOLVED && error.status !== INTAKE_ERROR_STATUS.DISMISSED) {
    labels.push(names.error);
  }
  return labels;
}

/**
 * @param {object} store
 * @param {object[]} mails MailDTO（threadLabels：スレッドに付いているラベル名の配列）
 * @param {object} settings
 * @returns {Array<{threadId, add: string[], remove: string[]}>} 変更が必要なスレッドのみ
 */
function planThreadLabels_(store, mails, settings) {
  if (!settings || settings.labelEnabled === false) return [];

  const names = buildThreadLabelNames_(settings);
  const managed = [names.registered, names.review, names.error];
  const threads = {};
  const order = [];

  (mails || []).forEach(function(mail) {
    const threadId = String(mail.threadId || '');
    if (!threadId) return;
    if (!threads[threadId]) {
      threads[threadId] = { desired: {}, existing: mail.threadLabels || [] };
      order.push(threadId);
    }
    desiredLabelsForMessage_(store, mail.messageId, names).forEach(function(label) {
      threads[threadId].desired[label] = true;
    });
  });

  const plan = [];
  order.forEach(function(threadId) {
    const info = threads[threadId];
    const existing = info.existing.filter(function(l) { return managed.indexOf(l) !== -1; });
    const add = managed.filter(function(l) { return info.desired[l] && existing.indexOf(l) === -1; });
    const remove = existing.filter(function(l) { return !info.desired[l]; });
    if (add.length || remove.length) {
      plan.push({ threadId: threadId, add: add, remove: remove });
    }
  });
  return plan;
}

/** ラベル付けの結果を操作履歴に1件だけ記録する（失敗しても取り込み結果には影響させない） */
function recordLabelResult_(store, plan, result, context) {
  if (!plan || plan.length === 0) return null;
  const failed = (result && result.failed) || [];
  return appendAuditLog_(store, {
    action: AUDIT_ACTION.LABEL,
    actor: getActor_(context),
    result: failed.length ? '一部失敗' : '成功',
    message: '対象スレッド' + plan.length + '件' +
      (failed.length ? '／失敗' + failed.length + '件：' + failed.map(function(f) {
        return f.threadId + '（' + f.error + '）';
      }).join('、') : '')
  });
}
