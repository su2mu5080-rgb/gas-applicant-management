/**
 * 応募メールの取り込み処理
 * ローカル検証専用・Gmail／スプレッドシートへのアクセスなし
 *
 * メール（MailDTO）の配列を受け取り、解析 → 案件ID引き当て → 重複判定・登録を行う。
 * 解析できないメールは「取り込みエラー」に記録し、次回以降は自動では再処理しない
 * （担当者が再取り込みを許可した場合のみ再処理する）。
 */

function findIntakeError_(store, messageId) {
  return (store.intakeErrors || []).find(function(item) {
    return normalizeIdentifier_(item.messageId) === messageId;
  }) || null;
}

/** 取り込み済み（応募履歴・確認待ち・取り込みエラー）のメッセージIDか */
function isMessageAlreadyHandled_(store, messageId) {
  const registered = store.applications.concat(store.reviewQueue).some(function(item) {
    return normalizeIdentifier_(item.messageId) === messageId;
  });
  if (registered) return true;

  const error = findIntakeError_(store, messageId);
  return !!error && error.status !== INTAKE_ERROR_STATUS.RETRY;
}

function recordIntakeError_(store, mail, messageId, reason, context) {
  const existing = messageId ? findIntakeError_(store, messageId) : null;
  const now = storeNow_(store);

  if (existing) {
    // 再取り込みでも失敗した場合は同じ行を更新する（行を増やさない）
    existing.status = INTAKE_ERROR_STATUS.OPEN;
    existing.reason = reason;
    existing.recordedAt = now;
    appendAuditLog_(store, {
      action: AUDIT_ACTION.INTAKE_ERROR,
      at: now,
      targetId: existing.errorId,
      actor: getActor_(context),
      result: '失敗',
      message: reason
    });
    return existing;
  }

  const record = {
    errorId: formatApplicantId_('X', store.nextIntakeErrorNumber++),
    messageId: messageId || '',
    subject: String((mail && mail.subject) || ''),
    receivedAt: mail && mail.date ? String(mail.date) : '',
    recordedAt: now,
    reason: reason,
    status: INTAKE_ERROR_STATUS.OPEN
  };
  store.intakeErrors.push(record);

  appendAuditLog_(store, {
    action: AUDIT_ACTION.INTAKE_ERROR,
    at: now,
    targetId: record.errorId,
    actor: getActor_(context),
    result: '失敗',
    message: reason
  });
  return record;
}

/** 担当者が取り込みエラーの再取り込みを許可する（本文修正・案件マスター追加の後など） */
function allowIntakeRetry_(store, errorId, reason, context) {
  const target = (store.intakeErrors || []).find(function(item) {
    return item.errorId === errorId;
  });
  const note = String(reason || '').trim();

  if (!target) return denyReviewOperation_(store, errorId, context, '再取り込み許可', '対象が見つかりません');
  if (target.status !== INTAKE_ERROR_STATUS.OPEN) {
    return denyReviewOperation_(store, errorId, context, '再取り込み許可', '未対応の取り込みエラーではありません');
  }
  if (!note) return denyReviewOperation_(store, errorId, context, '再取り込み許可', '理由を入力してください');

  target.status = INTAKE_ERROR_STATUS.RETRY;
  appendAuditLog_(store, {
    action: AUDIT_ACTION.INTAKE_RETRY,
    targetId: errorId,
    actor: getActor_(context),
    reason: note
  });
  return { success: true, message: '次回の取り込みで再処理します', targetId: errorId };
}

/**
 * 担当者が取り込みエラーを「対象外」にする（応募ではないメールなど）。
 * 以後は「要対応」に表示せず、再取り込みもしない（記録は残す）。
 */
function dismissIntakeError_(store, errorId, reason, context) {
  const target = (store.intakeErrors || []).find(function(item) {
    return item.errorId === errorId;
  });
  const note = String(reason || '').trim();

  if (!target) return denyReviewOperation_(store, errorId, context, '対象外にする', '対象が見つかりません');
  if (target.status !== INTAKE_ERROR_STATUS.OPEN) {
    return denyReviewOperation_(store, errorId, context, '対象外にする', '未対応の取り込みエラーではありません');
  }
  if (!note) return denyReviewOperation_(store, errorId, context, '対象外にする', '理由を入力してください');

  const before = { status: target.status };
  target.status = INTAKE_ERROR_STATUS.DISMISSED;
  appendAuditLog_(store, {
    action: AUDIT_ACTION.INTAKE_DISMISS,
    targetId: errorId,
    actor: getActor_(context),
    reason: note,
    before: before,
    after: { status: target.status }
  });
  return { success: true, message: '対象外にしました（今後は取り込みません）', targetId: errorId };
}

/**
 * 受信日時の古い順に並べ替える（GmailApp.search は新しい順に返すため）。
 * 古い順に処理しないと、同じ人の2回の応募で後の応募が「新規」、先の応募が「再応募」になる。
 * 日時を読めないメールは末尾に置き、同じ日時は元の順序を保つ。
 */
function sortMailsByReceivedAt_(mails) {
  return (mails || [])
    .map(function(mail, index) {
      const time = Date.parse(mail && mail.date);
      return { mail: mail, index: index, time: isNaN(time) ? Infinity : time };
    })
    .sort(function(a, b) {
      if (a.time !== b.time) return a.time < b.time ? -1 : 1;
      return a.index - b.index;
    })
    .map(function(entry) { return entry.mail; });
}

/**
 * @param {object} store
 * @param {object[]} mails MailDTO の配列（順不同。受信日時の古い順に処理する）。
 *   フォームの回答は formResponsesToIntakeItems_() で同じ形にして混ぜて渡せる
 * @param {object} [options] { jobMaster: [], actor: 'system', shouldStop: function → true で打ち切り }
 * @returns {object} 処理結果の集計
 */
function processIncomingMails_(store, mails, options) {
  const opts = options || {};
  const context = { actor: opts.actor || 'system' };
  const summary = {
    fetched: 0,
    skipped: 0,
    registered: 0,
    replyReady: 0,
    review: 0,
    errors: 0,
    deferred: 0,
    items: []
  };

  sortMailsByReceivedAt_(mails).forEach(function(mail) {
    summary.fetched++;
    const messageId = normalizeIdentifier_(mail && mail.messageId);

    if (messageId && isMessageAlreadyHandled_(store, messageId)) {
      summary.skipped++;
      return;
    }

    // 実行時間の上限が近ければ、残りは次回に回す（未処理のメールは次回も検索で見つかる）
    if (typeof opts.shouldStop === 'function' && opts.shouldStop()) {
      summary.deferred++;
      return;
    }

    // フォームの回答など、解析済みの入力はそのまま使う
    const parsed = mail && mail.parsed ? mail.parsed : parseApplicationMail_(mail);
    const retrying = messageId ? findIntakeError_(store, messageId) : null;

    if (!parsed.ok) {
      const error = recordIntakeError_(store, mail, messageId, parsed.errors.join('／'), context);
      summary.errors++;
      summary.items.push({ messageId: messageId, result: '取り込みエラー', id: error.errorId });
      return;
    }

    const resolution = resolveJobId_(parsed.applicant, parsed.meta.subject, opts.jobMaster);
    const applicant = { ...parsed.applicant, jobId: resolution.jobId };
    const result = registerApplicationLocal_(store, applicant, context);

    if (!result.registered) {
      // 解析は通ったが登録条件を満たさない（入力不備など）
      const error = recordIntakeError_(store, mail, messageId, '登録できません：' + result.decision, context);
      summary.errors++;
      summary.items.push({ messageId: messageId, result: '取り込みエラー', id: error.errorId });
      return;
    }

    if (retrying) {
      retrying.status = INTAKE_ERROR_STATUS.RESOLVED;
      retrying.recordedAt = storeNow_(store);
    }

    // 取り込み時の補足（案件IDの引き当て方法・警告）を記録に残す
    const record = findReviewTarget_(store, result.applicationId || result.reviewId);
    if (record) {
      const notes = [];
      if (mail && mail.source) notes.push(mail.source);
      const jobNote = resolution.warning || (resolution.source ? '案件ID：' + resolution.source : '');
      if (jobNote) notes.push(jobNote);
      record.intakeNote = notes.join('／');
    }

    summary.registered++;
    if (result.replyStatus === REPLY_STATUS.READY) summary.replyReady++;
    if (result.reviewStatus === REVIEW_STATUS.PENDING) summary.review++;
    summary.items.push({
      messageId: messageId,
      result: result.decision,
      id: result.applicationId || result.reviewId
    });
  });

  return summary;
}
