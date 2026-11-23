/**
 * 応募者管理：ローカル履歴・確認待ち管理
 * Gmail送信・シート操作なし
 * ApplicantCore.gs / ApplicantDuplicateRules.gs と組み合わせて使用
 *
 * store の構成
 *   applicants   応募者マスター（応募者ID：A001…）
 *   applications 応募履歴（応募ID：E001…）。応募者IDが確定した応募のみ
 *   reviewQueue  確認待ちキュー（確認ID：R001…）。応募者IDを確定できない応募
 *   auditLog     操作履歴（L001…）。追記のみ
 *   outbox       返信管理（S001…）。応募1件につき最大1件（二重返信防止）
 *   intakeErrors 取り込みエラー（X001…）。解析できなかったメール
 */

/**
 * @param {object} [options]
 * @param {function(): string} [options.clock] 現在時刻を返す関数（テストで固定値を注入）
 */
function createApplicantStore_(options) {
  return {
    applicants: [],
    applications: [],
    reviewQueue: [],
    auditLog: [],
    outbox: [],
    intakeErrors: [],
    nextApplicantNumber: 1,
    nextApplicationNumber: 1,
    nextReviewNumber: 1,
    nextAuditNumber: 1,
    nextOutboxNumber: 1,
    nextIntakeErrorNumber: 1,
    clock: options && typeof options.clock === 'function' ? options.clock : null
  };
}

/**
 * シートなどから読み込んだデータに合わせて採番を再開する。
 * 既存IDの最大値＋1から採番するため、行の削除や並び替えがあっても
 * IDが重複しない。
 */
function restoreStoreCounters_(store) {
  function ids(items, field) {
    return (items || []).map(function(item) { return item[field]; });
  }

  store.nextApplicantNumber = nextNumberFromIds_('A', ids(store.applicants, 'applicantId'));
  store.nextApplicationNumber = nextNumberFromIds_('E', ids(store.applications, 'applicationId'));
  store.nextReviewNumber = nextNumberFromIds_('R', ids(store.reviewQueue, 'reviewId'));
  store.nextAuditNumber = nextNumberFromIds_('L', ids(store.auditLog, 'logId'));
  store.nextOutboxNumber = nextNumberFromIds_('S', ids(store.outbox, 'outboxId'));
  store.nextIntakeErrorNumber = nextNumberFromIds_('X', ids(store.intakeErrors, 'errorId'));
  return store;
}

function normalizeIncomingApplication_(incoming) {
  return {
    name: normalizeNameDisplay_(incoming.name),
    email: normalizeEmail_(incoming.email),
    job: String(incoming.job || '').trim(),
    jobId: normalizeIdentifier_(incoming.jobId),
    messageId: normalizeIdentifier_(incoming.messageId)
  };
}

function findApplicantsByEmail_(store, email) {
  const key = normalizeEmail_(email);
  return store.applicants.filter(function(item) {
    return normalizeEmail_(item.email) === key;
  });
}

/** 確認待ちキューへ登録（応募者IDは確定しない・返信は保留） */
function enqueueReview_(store, applicant, decision, context) {
  const reviewId = formatApplicantId_('R', store.nextReviewNumber++);
  const record = {
    ...applicant,
    reviewId: reviewId,
    applicantId: null,
    applicationId: null,
    decision: decision,
    reviewStatus: REVIEW_STATUS.PENDING,
    replyStatus: REPLY_STATUS.HOLD,
    receivedAt: storeNow_(store),
    reviewHistory: []
  };

  store.reviewQueue.push(record);

  appendAuditLog_(store, {
    action: AUDIT_ACTION.RECEIVE,
    at: record.receivedAt,
    targetId: reviewId,
    actor: getActor_(context),
    after: snapshotState_(record),
    message: decision
  });

  return {
    decision: decision,
    shouldReply: false,
    registered: true,
    applicantId: null,
    applicationId: null,
    reviewId: reviewId,
    reviewStatus: REVIEW_STATUS.PENDING,
    replyStatus: REPLY_STATUS.HOLD
  };
}

function registerApplicationLocal_(store, incoming, context) {
  const applicant = normalizeIncomingApplication_(incoming);

  // 通常履歴と確認待ちキューの両方で
  // 同一メッセージIDを先にチェックする（再実行しても二重登録しない）
  const alreadyProcessed = store.applications
    .concat(store.reviewQueue)
    .some(function(item) {
      return normalizeIdentifier_(item.messageId) === applicant.messageId;
    });

  if (applicant.messageId && alreadyProcessed) {
    return {
      decision: APPLICANT_DECISION.SAME_MESSAGE,
      shouldReply: false,
      registered: false,
      applicantId: null,
      applicationId: null
    };
  }

  // B＋C方式による判定
  const result = judgeApplicantApplication_(applicant, store.applications);

  // 入力不備・同一メール再処理は登録しない
  // （入力不備は応募者ID競合の判定より先に除外する）
  if (
    result.decision === APPLICANT_DECISION.INVALID ||
    result.decision === APPLICANT_DECISION.SAME_MESSAGE
  ) {
    return {
      ...result,
      registered: false,
      applicantId: null,
      applicationId: null
    };
  }

  // 同じメールアドレスの応募者IDが複数ある場合は自動紐付けしない
  const matchingApplicants = findApplicantsByEmail_(store, applicant.email);

  if (matchingApplicants.length >= 2) {
    return enqueueReview_(
      store, applicant, APPLICANT_DECISION.REVIEW_ID_CONFLICT, context
    );
  }

  let person = matchingApplicants[0] || null;

  // 新規応募でも案件IDが不明なら確認待ち
  if (result.decision === APPLICANT_DECISION.NEW && !applicant.jobId) {
    result.decision = APPLICANT_DECISION.REVIEW_NO_JOB_ID;
    result.shouldReply = false;
  }

  // 新規応募者で募集案件IDがない場合は
  // 応募者マスターに登録せず確認待ちキューへ保存する
  if (result.decision === APPLICANT_DECISION.REVIEW_NO_JOB_ID && !person) {
    return enqueueReview_(store, applicant, result.decision, context);
  }

  // 氏名不一致は既存人物に自動紐付けせず、独立した確認待ち記録にする
  if (result.decision === APPLICANT_DECISION.REVIEW_NAME_MISMATCH) {
    return enqueueReview_(store, applicant, result.decision, context);
  }

  const needsReview = isReviewDecision_(result.decision);

  // 新しい人物の場合のみマスター登録
  if (!person) {
    person = {
      applicantId: formatApplicantId_('A', store.nextApplicantNumber++),
      name: applicant.name,
      email: applicant.email
    };
    store.applicants.push(person);
  }

  const applicationId = formatApplicantId_('E', store.nextApplicationNumber++);

  // 確認待ちは自動返信しない
  const replyStatus = needsReview ? REPLY_STATUS.HOLD : REPLY_STATUS.READY;

  const application = {
    ...applicant,
    applicantId: person.applicantId,
    applicationId: applicationId,
    decision: result.decision,
    reviewStatus: needsReview ? REVIEW_STATUS.PENDING : REVIEW_STATUS.NOT_REQUIRED,
    replyStatus: replyStatus,
    receivedAt: storeNow_(store),
    reviewHistory: []
  };

  store.applications.push(application);

  appendAuditLog_(store, {
    action: AUDIT_ACTION.RECEIVE,
    at: application.receivedAt,
    targetId: applicationId,
    actor: getActor_(context),
    after: snapshotState_(application),
    message: result.decision
  });

  return {
    ...result,
    shouldReply: !needsReview && result.shouldReply,
    registered: true,
    applicantId: person.applicantId,
    applicationId: applicationId,
    reviewStatus: application.reviewStatus,
    replyStatus: replyStatus
  };
}

// 担当者確認待ちの応募を一覧取得
function getPendingReviews_(store) {
  const pendingApplications = store.applications.filter(function(item) {
    return item.reviewStatus === REVIEW_STATUS.PENDING;
  });

  const pendingUnmatched = store.reviewQueue.filter(function(item) {
    return item.reviewStatus === REVIEW_STATUS.PENDING;
  });

  return pendingApplications.concat(pendingUnmatched);
}
