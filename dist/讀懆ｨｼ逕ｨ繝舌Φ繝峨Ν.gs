// ============================================================
// GAS応募者管理システム【検証用バンドル】
// 新しく作成した検証用スプレッドシート専用。本番用プロジェクトには入れないこと。
// 書き込みはスクリプトプロパティの3条件（検証用シートID・期限・テスト送信先）を
// 全て満たすときだけ許可される。期限を過ぎると自動的に停止に戻る。
// 生成元：tools/build-verification-bundle.cjs
// ============================================================

// ---------------- ApplicantCore.gs ----------------
/**
 * 応募者管理：共通定義（状態値・正規化・ID採番・操作履歴）
 * ローカル検証専用・Gmail／スプレッドシートへのアクセスなし
 *
 * 状態を表す文字列はこのファイルにだけ定義し、各機能から参照する。
 * 値（日本語の文字列）は既存データ・既存テストとの互換のため変更しない。
 */

/** 重複判定の結果 */
const APPLICANT_DECISION = Object.freeze({
  INVALID: '入力不備',
  SAME_MESSAGE: '同一メール再処理',
  NEW: '新規応募',
  OTHER_JOB: '別案件への応募',
  REVIEW_NAME_MISMATCH: '担当者確認待ち：氏名不一致',
  REVIEW_NO_JOB_ID: '担当者確認待ち：募集案件IDなし',
  REVIEW_SAME_JOB: '担当者確認待ち：同一案件への再応募',
  REVIEW_ID_CONFLICT: '担当者確認待ち：応募者ID競合',
  APPROVED: '担当者承認済み'
});

/** 担当者確認の状態 */
const REVIEW_STATUS = Object.freeze({
  NOT_REQUIRED: '確認不要',
  PENDING: '確認待ち',
  APPROVED: '承認済み',
  REJECTED: '却下'
});

/**
 * 返信の状態（応募ごと）
 *   送信保留 → （承認）→ 送信待ち → 返信処理待ち → 下書き作成済み／送信済み／要確認
 */
const REPLY_STATUS = Object.freeze({
  READY: '送信待ち',
  HOLD: '送信保留',
  NOT_APPLICABLE: '送信対象外',
  QUEUED: '返信処理待ち',
  DRAFTED: '下書き作成済み',
  SENT: '送信済み',
  UNKNOWN: '要確認'
});

/** 返信管理（送信管理表）の状態 */
const OUTBOX_STATUS = Object.freeze({
  WAITING: '処理待ち',
  IN_PROGRESS: '処理中',
  DRAFTED: '下書き作成済み',
  SENT: '送信済み',
  UNKNOWN: '要確認',
  CANCELLED: '取消'
});

/** 返信モード */
const REPLY_MODE = Object.freeze({
  DRAFT: '下書き',
  SEND: '自動送信',
  OFF: '停止'
});

/** 取り込みエラーの状態 */
const INTAKE_ERROR_STATUS = Object.freeze({
  OPEN: '未対応',
  RETRY: '再取り込み',
  RESOLVED: '解決済み'
});

/** 担当者の保留・却下操作 */
const REVIEW_ACTION = Object.freeze({
  HOLD: '保留',
  REJECT: '却下'
});

/** 担当者の承認操作 */
const APPROVAL_ACTION = Object.freeze({
  LINK_EXISTING: '既存応募者',
  CREATE_NEW: '新規応募者',
  NORMAL: '通常承認'
});

/** 操作履歴の種類 */
const AUDIT_ACTION = Object.freeze({
  RECEIVE: '受付',
  ASSIGN_JOB_ID: '案件ID設定',
  HOLD: '保留',
  REJECT: '却下',
  APPROVE: '承認',
  DENIED: '操作拒否',
  INTAKE_ERROR: '取り込みエラー',
  INTAKE_RETRY: '再取り込み許可',
  REPLY_QUEUE: '返信登録',
  REPLY_DRAFT: '下書き作成',
  REPLY_SEND: '自動送信',
  REPLY_UNKNOWN: '返信結果不明',
  REPLY_RETRY: '再処理許可',
  REPLY_CANCEL: '返信取消',
  LABEL: '表示用ラベル'
});

/** 担当者が操作列で選ぶ値 */
const STAFF_OPERATION = Object.freeze({
  ASSIGN_JOB_ID: '案件ID設定',
  HOLD: '保留',
  REJECT: '却下',
  APPROVE_LINK: '承認：既存応募者に紐付け',
  APPROVE_NEW: '承認：新規応募者として登録',
  APPROVE_NORMAL: '承認：通常',
  REPLY_RETRY: '再処理許可',
  REPLY_CANCEL: '取消',
  INTAKE_RETRY: '再取り込み許可'
});

/** 表示用ラベルの種類（実際のラベル名は「接頭辞/種類」） */
const THREAD_LABEL_KIND = Object.freeze({
  REGISTERED: '取り込み済み',
  REVIEW: '確認待ち',
  ERROR: '取り込みエラー'
});

function isReviewDecision_(decision) {
  return String(decision || '').indexOf('担当者確認待ち') === 0;
}

// ------------------------------------------------------------
// 正規化
// ------------------------------------------------------------

function nfkc_(value) {
  const text = String(value === undefined || value === null ? '' : value);
  return typeof text.normalize === 'function' ? text.normalize('NFKC') : text;
}

/** メールアドレス：全角→半角、前後空白除去、小文字化 */
function normalizeEmail_(value) {
  return nfkc_(value).trim().toLowerCase();
}

/**
 * 氏名の比較用キー：全角→半角、空白（全角空白を含む）を全て除去
 * 表示・保存には元の氏名を使い、比較にだけこのキーを使う。
 */
function normalizeNameKey_(value) {
  return nfkc_(value).replace(/\s+/g, '');
}

/** 氏名の保存用：前後空白のみ除去 */
function normalizeNameDisplay_(value) {
  return String(value === undefined || value === null ? '' : value).trim();
}

/** 案件ID・メッセージIDなどの識別子：全角→半角、前後空白除去 */
function normalizeIdentifier_(value) {
  return nfkc_(value).trim();
}

function isValidEmail_(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ''));
}

function isSameName_(a, b) {
  const keyA = normalizeNameKey_(a);
  return keyA !== '' && keyA === normalizeNameKey_(b);
}

// ------------------------------------------------------------
// ID採番
// ------------------------------------------------------------

function formatApplicantId_(prefix, number) {
  return prefix + String(number).padStart(3, '0');
}

/** 'A012' → 12。形式が違う場合は 0 */
function parseIdNumber_(prefix, id) {
  const match = new RegExp('^' + prefix + '(\\d+)$').exec(String(id || ''));
  return match ? parseInt(match[1], 10) : 0;
}

/** 既存IDの最大値＋1。シートから読み込んだデータの採番再開に使う */
function nextNumberFromIds_(prefix, ids) {
  let max = 0;
  ids.forEach(function(id) {
    const n = parseIdNumber_(prefix, id);
    if (n > max) max = n;
  });
  return max + 1;
}

// ------------------------------------------------------------
// 時刻・操作履歴
// ------------------------------------------------------------

function storeNow_(store) {
  if (store && typeof store.clock === 'function') {
    return store.clock();
  }
  return new Date().toISOString();
}

/**
 * 操作履歴を追記する。履歴は追記のみで、更新・削除はしない。
 * @param {object} store
 * @param {object} entry {action, targetId, actor, reason, before, after, result, message, at}
 */
function appendAuditLog_(store, entry) {
  if (!store) return null;
  if (!Array.isArray(store.auditLog)) store.auditLog = [];
  if (!store.nextAuditNumber) {
    store.nextAuditNumber = nextNumberFromIds_(
      'L',
      store.auditLog.map(function(item) { return item.logId; })
    );
  }

  const record = {
    logId: formatApplicantId_('L', store.nextAuditNumber++),
    at: entry.at || storeNow_(store),
    actor: String((entry && entry.actor) || 'system'),
    action: entry.action,
    targetId: entry.targetId || null,
    reason: entry.reason || '',
    before: entry.before || null,
    after: entry.after || null,
    result: entry.result || '成功',
    message: entry.message || ''
  };

  store.auditLog.push(record);
  return record;
}

/** 状態の写し（操作履歴の before/after 用） */
function snapshotState_(item) {
  if (!item) return null;
  return {
    decision: item.decision || '',
    reviewStatus: item.reviewStatus || '',
    replyStatus: item.replyStatus || '',
    applicantId: item.applicantId || null,
    jobId: item.jobId || ''
  };
}

function getActor_(context) {
  return String((context && context.actor) || 'system').trim() || 'system';
}

// ---------------- ApplicantDuplicateRules.gs ----------------
/**
 * 応募者管理：B＋C方式の重複判定
 * ローカル検証専用
 * Gmail・スプレッドシートへのアクセスなし
 *
 * 判定の優先順位：
 *   1. 入力不備（氏名・メール・職種・メッセージIDのいずれかが欠落、またはメール形式不正）
 *   2. 同一メール再処理（同じメッセージID）
 *   3. 新規応募（同じメールアドレスの履歴なし）
 *   4. 氏名不一致（同じメールアドレスの履歴に、同じ氏名が1件もない）
 *   5. 募集案件IDなし
 *   6. 同一案件への再応募
 *   7. 別案件への応募
 *
 * 戻り値の shouldReply は「承認後に返信対象となりうるか」を表す。
 * 担当者確認待ちの場合、実際の返信可否は registerApplicationLocal_() が
 * 送信保留に上書きする（承認前に返信されることはない）。
 *
 * 変更点（2026-11-21）
 * - メールアドレスを全角→半角で正規化
 * - 氏名は空白・全角半角の違いを無視して比較
 * - 氏名不一致は「同じメールの履歴に同じ氏名が1件もない」場合のみ。
 *   担当者が別名を既存応募者に紐付けた後、本人の次回応募が
 *   毎回氏名不一致になる問題を解消
 */
function judgeApplicantApplication_(applicant, existingApplications) {
  const email = normalizeEmail_(applicant.email);
  const name = normalizeNameDisplay_(applicant.name);
  const job = String(applicant.job || '').trim();
  const messageId = normalizeIdentifier_(applicant.messageId);
  const jobId = normalizeIdentifier_(applicant.jobId);
  const existing = existingApplications || [];

  if (!name || !email || !job || !messageId || !isValidEmail_(email)) {
    return {
      decision: APPLICANT_DECISION.INVALID,
      shouldReply: false
    };
  }

  const sameMessage = existing.find(function(item) {
    return normalizeIdentifier_(item.messageId) === messageId;
  });

  if (sameMessage) {
    return {
      decision: APPLICANT_DECISION.SAME_MESSAGE,
      shouldReply: false
    };
  }

  const samePerson = existing.filter(function(item) {
    return normalizeEmail_(item.email) === email;
  });

  if (samePerson.length === 0) {
    return {
      decision: APPLICANT_DECISION.NEW,
      shouldReply: true
    };
  }

  const nameMatched = samePerson.some(function(item) {
    return isSameName_(item.name, name);
  });

  if (!nameMatched) {
    return {
      decision: APPLICANT_DECISION.REVIEW_NAME_MISMATCH,
      shouldReply: false
    };
  }

  if (!jobId) {
    return {
      decision: APPLICANT_DECISION.REVIEW_NO_JOB_ID,
      shouldReply: false
    };
  }

  const sameJob = samePerson.some(function(item) {
    return normalizeIdentifier_(item.jobId) === jobId;
  });

  if (sameJob) {
    return {
      decision: APPLICANT_DECISION.REVIEW_SAME_JOB,
      shouldReply: true
    };
  }

  return {
    decision: APPLICANT_DECISION.OTHER_JOB,
    shouldReply: true
  };
}

// ---------------- ApplicantHistoryManager.gs ----------------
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

// ---------------- ApplicantPendingDuplicateGuard.gs ----------------
/**
 * 確認待ち応募の重複疑いを検出
 * ローカル検証専用
 * Gmail送信・シート操作なし
 *
 * 同じメールアドレス・同じ募集案件IDで「確認待ち」の応募が他にあれば重複疑いとする。
 *
 * 変更点（2026-11-21）
 * - 確認待ちキューだけでなく、応募履歴側の確認待ち（同一案件への再応募など）も検索する。
 *   以前は応募履歴側の確認待ちが2件あっても両方承認でき、二重返信のおそれがあった。
 */
function findPendingDuplicateLocal_(store, target) {
  if (!store || !target) {
    return {
      hasDuplicate: false,
      matches: []
    };
  }

  const email = normalizeEmail_(target.email);
  const jobId = normalizeIdentifier_(target.jobId);
  const messageId = normalizeIdentifier_(target.messageId);

  // 案件IDやメールアドレスが不明なら判定しない
  if (!email || !jobId) {
    return {
      hasDuplicate: false,
      matches: []
    };
  }

  const candidates = (store.reviewQueue || []).concat(store.applications || []);

  const matches = candidates.filter(function(item) {
    if (item === target) return false;

    // 同一メッセージの再処理は別扱い
    if (messageId && normalizeIdentifier_(item.messageId) === messageId) {
      return false;
    }

    return (
      item.reviewStatus === REVIEW_STATUS.PENDING &&
      normalizeEmail_(item.email) === email &&
      normalizeIdentifier_(item.jobId) === jobId
    );
  });

  return {
    hasDuplicate: matches.length > 0,
    matches: matches.map(function(item) {
      return {
        reviewId: item.reviewId,
        applicationId: item.applicationId,
        jobId: item.jobId,
        decision: item.decision
      };
    })
  };
}

// ---------------- ApplicantReviewActions.gs ----------------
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

// ---------------- ApplicantReviewApproval.gs ----------------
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

// ---------------- ApplicantJobIdManager.gs ----------------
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

// ---------------- ApplicantMailParser.gs ----------------
/**
 * 応募通知メールの解析
 * ローカル検証専用・Gmail／スプレッドシートへのアクセスなし
 *
 * 入力はGmailから取り出した値だけを持つ単純なオブジェクト（MailDTO）：
 *   { messageId, threadId, subject, from, date, plainBody }
 * Gmailとの接続は GasAdapters.gs の gasFetchMails_() が担当する。
 *
 * 個人情報保護のため、解析結果に本文全文は含めない。
 */

/** 本文の項目名（NFKC正規化後の文字列で照合。長い名前を優先するため、正規表現側で順に試す） */
const MAIL_FIELD_LABELS = Object.freeze({
  name: ['氏名(漢字)', 'お名前(漢字)', '応募者氏名', '応募者名', '氏名', 'お名前', '名前'],
  email: ['PCメールアドレス', '連絡先メールアドレス', 'メールアドレス', 'Eメール', 'E-mail', 'Email', 'Mail', 'メール'],
  job: ['応募職種', '募集職種', '応募求人', '求人タイトル', '求人名', '応募先', '職種'],
  jobId: ['募集案件ID', '案件ID', '求人ID', '求人番号', '求人No.', '求人No', 'お仕事No.', 'お仕事No', '仕事番号']
});

/** 見出しの先頭に付く記号（■氏名、●お名前、・職種 など） */
const MAIL_LABEL_MARKS = '[■□●○◆◇▼▽▶▷★☆・*\\-]*';

function escapeRegExp_(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 見出しらしい行か（「項目名の次の行に値」の形式で、次の行が別の見出しなら値として扱わない） */
function isLabelLikeLine_(line) {
  const text = String(line || '').trim();
  if (!text) return false;
  if (/^mailto:/i.test(text)) return false;
  if (/^[■□●○◆◇▼▽▶▷★☆・]/.test(text)) return true;
  if (/^[【\[][^】\]]+[】\]]/.test(text)) return true;
  return /^[^:\s@]{1,20}\s*:/.test(text);
}

/**
 * 本文から項目の値を取り出す。対応する書き方：
 *   氏名：山田 太郎 ／ 氏名: 山田 太郎 ／ 【氏名】山田 太郎 ／ ■氏名：山田 太郎
 *   氏名　山田 太郎（空白区切り）
 *   ■氏名        ← 見出しだけの行
 *   山田 太郎     ← 次の行が値（次の行が別の見出しなら値なしとする）
 * 項目名の直後は「】」「:」「空白」に限る（「職種名：」を「職種」と誤認しない、
 * 「氏名（カナ）：」を氏名と誤認しない）。最初に見つかった行を採用する。
 */
function extractMailField_(lines, labels, accept) {
  const alt = '(?:' + labels.map(escapeRegExp_).join('|') + ')';
  // 区切りの種類を後で判別できるよう、空白区切りは別のグループにする
  const pattern = new RegExp(
    '^\\s*' + MAIL_LABEL_MARKS + '\\s*(?:[【\\[]\\s*' + alt + '\\s*[】\\]]\\s*:?|' + alt + '(?:\\s*:|(\\s+)|$))\\s*(.*)$',
    'i'
  );
  const ok = typeof accept === 'function' ? accept : function() { return true; };
  let firstValue = '';

  for (let i = 0; i < lines.length; i++) {
    const match = pattern.exec(lines[i]);
    if (!match) continue;

    const spaceSeparated = !!match[1];
    let value = match[2].trim();

    // 空白区切りは文章の行（「名前 を入力してください。」など）を誤認しやすいため、文末の句点がある行は除く
    if (spaceSeparated && /。/.test(value)) continue;

    if (!value) {
      // 見出しだけの行：次の空でない行を値とみなす（2行先まで。別の見出しなら値なし）
      for (let j = i + 1; j < lines.length && j <= i + 2; j++) {
        const next = String(lines[j] || '').trim();
        if (!next) continue;
        value = isLabelLikeLine_(next) ? '' : next;
        break;
      }
    }

    if (value && ok(value)) return value;
    // 条件に合う値がなかった場合に備えて、最初の値を覚えておく（形式不正として利用者に知らせるため）
    if (value && !firstValue) firstValue = value;
    if (!value && !spaceSeparated && !firstValue) return '';
  }
  return firstValue;
}

/** 「山田 <taro@example.com>」「mailto:…」などからアドレスだけを取り出す */
function extractEmailAddress_(value) {
  const text = nfkc_(value).trim();
  if (!text) return '';

  const angle = /<\s*([^<>\s]+@[^<>\s]+)\s*>/.exec(text);
  if (angle) return normalizeEmail_(angle[1].replace(/^mailto:/i, ''));

  const plain = /(?:mailto:)?([^\s<>()"'、，,;]+@[^\s<>()"'、，,;]+)/i.exec(text);
  return plain ? normalizeEmail_(plain[1]) : normalizeEmail_(text);
}

/**
 * @param {object} mail MailDTO
 * @returns {{ok: boolean, errors: string[], applicant: object, meta: object}}
 */
function parseApplicationMail_(mail) {
  const source = mail || {};
  const body = nfkc_(source.plainBody || '');
  const lines = body.split(/\r?\n/);
  const errors = [];

  const applicant = {
    name: normalizeNameDisplay_(extractMailField_(lines, MAIL_FIELD_LABELS.name)),
    // メールは「@」を含む候補だけを採用（署名の「Mail: 〜」より前の行に本人の値がなくても誤認しにくくする）
    email: extractEmailAddress_(extractMailField_(lines, MAIL_FIELD_LABELS.email, function(v) {
      return v.indexOf('@') !== -1;
    })),
    job: String(extractMailField_(lines, MAIL_FIELD_LABELS.job) || '').trim(),
    jobId: normalizeIdentifier_(extractMailField_(lines, MAIL_FIELD_LABELS.jobId)),
    messageId: normalizeIdentifier_(source.messageId)
  };

  if (!applicant.messageId) errors.push('メッセージIDがありません');
  if (!applicant.name) errors.push('氏名がありません');
  if (!applicant.email) errors.push('メールアドレスがありません');
  else if (!isValidEmail_(applicant.email)) errors.push('メールアドレスの形式が不正です');
  if (!applicant.job) errors.push('応募職種がありません');

  return {
    ok: errors.length === 0,
    errors: errors,
    applicant: applicant,
    meta: {
      subject: String(source.subject || ''),
      receivedAt: source.date ? String(source.date) : '',
      threadId: String(source.threadId || '')
    }
  };
}

/**
 * 案件IDの引き当て
 * 優先順位：本文の案件ID（案件マスターに存在するもの）→ 職種名の完全一致 → 件名キーワード
 * 該当なし・複数該当の場合は空にし、担当者確認に回す。
 *
 * @param {object} applicant parseApplicationMail_() の applicant
 * @param {string} subject メール件名
 * @param {Array<{jobId, jobName, subjectKeyword, active}>} jobMaster 案件マスター
 * @returns {{jobId: string, source: string, warning: string}}
 */
function resolveJobId_(applicant, subject, jobMaster) {
  const master = (jobMaster || []).filter(function(row) {
    return row && normalizeIdentifier_(row.jobId) && row.active !== false;
  });
  const bodyJobId = normalizeIdentifier_(applicant && applicant.jobId);

  if (bodyJobId) {
    if (master.length === 0) {
      return { jobId: bodyJobId, source: '本文（案件マスター未設定）', warning: '' };
    }
    const found = master.find(function(row) {
      return normalizeIdentifier_(row.jobId) === bodyJobId;
    });
    if (found) return { jobId: bodyJobId, source: '本文', warning: '' };
    return {
      jobId: '',
      source: '',
      warning: '本文の案件ID「' + bodyJobId + '」は案件マスターにないか無効です'
    };
  }

  if (master.length === 0) {
    return { jobId: '', source: '', warning: '案件IDを特定できません（案件マスター未設定）' };
  }

  const byName = master.filter(function(row) {
    return row.jobName && isSameName_(row.jobName, applicant && applicant.job);
  });
  if (byName.length === 1) {
    return { jobId: normalizeIdentifier_(byName[0].jobId), source: '職種名', warning: '' };
  }
  if (byName.length > 1) {
    return { jobId: '', source: '', warning: '職種名に該当する案件が複数あります' };
  }

  const normalizedSubject = nfkc_(subject);
  const bySubject = master.filter(function(row) {
    const keyword = nfkc_(row.subjectKeyword).trim();
    return keyword && normalizedSubject.indexOf(keyword) !== -1;
  });
  if (bySubject.length === 1) {
    return { jobId: normalizeIdentifier_(bySubject[0].jobId), source: '件名', warning: '' };
  }
  if (bySubject.length > 1) {
    return { jobId: '', source: '', warning: '件名に該当する案件が複数あります' };
  }

  return { jobId: '', source: '', warning: '案件IDを特定できません' };
}

// ---------------- ApplicantFormIntake.gs ----------------
/**
 * Googleフォームからの応募の取り込み（回答 → 応募者情報）
 * ローカル検証専用・フォーム／Gmail／スプレッドシートへのアクセスなし
 *
 * フォームの回答は項目ごとに分かれているため、メール本文のような解析は不要。
 * 回答は「メールと同じ形の入力（MailDTO＋解析済みの結果）」に変換し、
 * processIncomingMails_() でGmailの応募と同じ重複判定・確認待ち・返信の流れに乗せる。
 *
 * 二重取り込みの防止：回答IDに接頭辞を付けた値（form-<回答ID>）をメッセージIDとして扱う。
 *
 * フォームの読み取り・作成は GasAdapters.gs（gasFetchFormResponses_ / gasCreateApplicationForm）。
 */

const APPLICATION_FORM = Object.freeze({
  TITLE: '応募フォーム',
  Q_NAME: '氏名',
  Q_EMAIL: 'メールアドレス',
  Q_JOB: '応募職種',
  ID_PREFIX: 'form-',
  SOURCE_LABEL: '受付：応募フォーム'
});

/** 案件マスターの有効な案件から、フォームの職種の選択肢を作る（例：事務スタッフ（JOB-101）） */
function buildFormJobChoices_(jobMaster) {
  return (jobMaster || [])
    .filter(function(row) {
      return row && row.active !== false && normalizeIdentifier_(row.jobId) && String(row.jobName || '').trim();
    })
    .map(function(row) {
      return String(row.jobName).trim() + '（' + normalizeIdentifier_(row.jobId) + '）';
    });
}

/** 選択肢「事務スタッフ（JOB-101）」から職種名と案件IDを取り出す。括弧がなければ職種名のみ */
function parseFormJobChoice_(text) {
  const value = nfkc_(text).trim();
  const match = /^(.*?)\s*\(\s*([^()]+?)\s*\)\s*$/.exec(value);
  if (!match) return { job: value, jobId: '' };
  return { job: match[1].trim(), jobId: normalizeIdentifier_(match[2]) };
}

function formMessageId_(responseId) {
  return APPLICATION_FORM.ID_PREFIX + String(responseId || '').trim();
}

/**
 * フォームの回答1件を、取り込み処理に渡す形に変換する
 * @param {object} response { responseId, timestamp, answers: { 質問タイトル: 回答 } }
 * @returns {object} MailDTO と同じ項目＋ parsed（解析済みの結果）
 */
function formResponseToIntakeItem_(response) {
  const source = response || {};
  const answers = source.answers || {};
  const errors = [];
  const choice = parseFormJobChoice_(answers[APPLICATION_FORM.Q_JOB]);
  const responseId = String(source.responseId || '').trim();

  const applicant = {
    name: normalizeNameDisplay_(answers[APPLICATION_FORM.Q_NAME]),
    email: extractEmailAddress_(answers[APPLICATION_FORM.Q_EMAIL]),
    job: choice.job,
    jobId: choice.jobId,
    messageId: responseId ? formMessageId_(responseId) : ''
  };

  if (!responseId) errors.push('回答IDがありません');
  if (!applicant.name) errors.push('氏名がありません');
  if (!applicant.email) errors.push('メールアドレスがありません');
  else if (!isValidEmail_(applicant.email)) errors.push('メールアドレスの形式が不正です');
  if (!applicant.job) errors.push('応募職種がありません');

  return {
    messageId: applicant.messageId,
    threadId: '',
    subject: APPLICATION_FORM.TITLE,
    from: '',
    date: source.timestamp ? String(source.timestamp) : '',
    source: APPLICATION_FORM.SOURCE_LABEL,
    parsed: {
      ok: errors.length === 0,
      errors: errors,
      applicant: applicant,
      meta: { subject: APPLICATION_FORM.TITLE, receivedAt: source.timestamp || '', threadId: '' }
    }
  };
}

function formResponsesToIntakeItems_(responses) {
  return (responses || []).map(formResponseToIntakeItem_);
}

// ---------------- ApplicantIntakeService.gs ----------------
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

// ---------------- ApplicantReplyManager.gs ----------------
/**
 * 返信管理（下書き作成／自動送信の切り替え式）
 * ローカル検証専用・Gmail／スプレッドシートへのアクセスなし
 *
 * 実際の下書き作成・送信は、引数で受け取る mailer オブジェクトに委ねる。
 *   mailer.createDraft(to, subject, body, options) → { id }
 *   mailer.sendEmail(to, subject, body, options)
 * GAS用の mailer は GasAdapters.gs の createGasMailer_()（安全ロック付き）が作る。
 * テストではダミーの mailer を渡す。
 *
 * 二重返信を防ぐ仕組み
 *   1. 応募1件につき返信管理の行は最大1件（応募IDで一意）
 *   2. 下書き作成・送信の「前」に状態を「処理中」にして保存する
 *   3. 次回実行時に「処理中」が残っていたら、結果不明として「要確認」にし、自動では再処理しない
 *   4. 失敗・結果不明は全て「要確認」。担当者が理由を付けて再処理を許可した場合のみ再処理
 *
 * 自動送信の条件（どれか1つでも欠けると送信しない）
 *   - 設定の返信モードが「自動送信」
 *   - 設定の「自動送信の確認」が有効（モードの入力ミスだけで送信が始まらないようにする）
 *   - GAS側の安全ロック assertGASWriteEnabled_() が許可している（現在は常に禁止）
 */

const DEFAULT_REPLY_SETTINGS = Object.freeze({
  replyMode: REPLY_MODE.DRAFT,
  autoSendConfirmed: false,
  maxPerRun: 20,
  testRecipient: '',
  companyName: '株式会社サンプル',
  senderName: '採用担当',
  gmailQuery: 'subject:"GAS応募通知テスト" newer_than:30d',
  labelEnabled: true,
  labelPrefix: '応募管理',
  timeBudgetSec: 270,
  formId: '',
  subjectTemplate: '【{{会社名}}】ご応募ありがとうございます（{{応募職種}}）',
  bodyTemplate: [
    '{{氏名}} 様',
    '',
    'この度は、{{会社名}}の「{{応募職種}}」にご応募いただき、',
    '誠にありがとうございます。',
    '',
    'ご応募を受け付けました。',
    '今後の選考につきましては、担当者より改めてご連絡いたします。',
    '',
    '{{署名}}'
  ].join('\n')
});

const MAX_REPLIES_PER_RUN = 100;

function parseBooleanSetting_(value) {
  if (value === true) return true;
  const text = nfkc_(value).trim().toLowerCase();
  return ['true', 'yes', 'on', '1', 'はい', '有効', '確認済み'].indexOf(text) !== -1;
}

/**
 * 設定値の検証。不明な値は安全側（停止・下書き）に倒す。
 * @returns {object} 正規化済み設定（warnings に注意事項）
 */
function normalizeReplySettings_(raw) {
  const input = raw || {};
  const warnings = [];
  const settings = { ...DEFAULT_REPLY_SETTINGS };

  const modeText = nfkc_(input.replyMode).trim();
  if (!modeText) {
    settings.replyMode = REPLY_MODE.DRAFT;
  } else if (modeText === REPLY_MODE.DRAFT || /^draft$/i.test(modeText)) {
    settings.replyMode = REPLY_MODE.DRAFT;
  } else if (modeText === REPLY_MODE.SEND || /^send$/i.test(modeText)) {
    settings.replyMode = REPLY_MODE.SEND;
  } else if (modeText === REPLY_MODE.OFF || /^off$/i.test(modeText)) {
    settings.replyMode = REPLY_MODE.OFF;
  } else {
    settings.replyMode = REPLY_MODE.OFF;
    warnings.push('返信モード「' + modeText + '」は不明なため停止にしました');
  }

  settings.autoSendConfirmed = parseBooleanSetting_(input.autoSendConfirmed);
  if (settings.replyMode === REPLY_MODE.SEND && !settings.autoSendConfirmed) {
    settings.replyMode = REPLY_MODE.DRAFT;
    warnings.push('自動送信の確認が有効でないため、下書き作成で動作します');
  }

  if (input.maxPerRun !== undefined && input.maxPerRun !== '') {
    const n = parseInt(nfkc_(input.maxPerRun), 10);
    if (isNaN(n) || n < 0) {
      warnings.push('1回の最大処理件数が不正なため既定値を使います');
    } else {
      settings.maxPerRun = Math.min(n, MAX_REPLIES_PER_RUN);
      if (n > MAX_REPLIES_PER_RUN) warnings.push('1回の最大処理件数は' + MAX_REPLIES_PER_RUN + '件までです');
    }
  }

  const testRecipient = normalizeEmail_(input.testRecipient);
  if (testRecipient) {
    if (isValidEmail_(testRecipient)) {
      settings.testRecipient = testRecipient;
    } else {
      // 不正なテスト送信先のまま応募者本人へ送らないよう、停止にする
      settings.replyMode = REPLY_MODE.OFF;
      warnings.push('テスト送信先の形式が不正なため返信を停止しました');
    }
  }

  if (input.labelEnabled !== undefined && String(input.labelEnabled).trim() !== '') {
    const labelText = nfkc_(input.labelEnabled).trim();
    settings.labelEnabled = parseBooleanSetting_(labelText) || labelText === 'する';
  }

  if (input.timeBudgetSec !== undefined && String(input.timeBudgetSec).trim() !== '') {
    const sec = parseInt(nfkc_(input.timeBudgetSec), 10);
    if (isNaN(sec)) {
      warnings.push('実行時間の上限が不正なため既定値を使います');
    } else {
      // GASの上限は6分（360秒）。保存の時間を残すため60〜330秒に収める
      settings.timeBudgetSec = Math.min(Math.max(sec, 60), 330);
      if (sec !== settings.timeBudgetSec) warnings.push('実行時間の上限は60〜330秒の範囲にしました');
    }
  }

  const prefix = nfkc_(input.labelPrefix).trim().replace(/^\/+|\/+$/g, '');
  if (prefix) settings.labelPrefix = prefix;

  settings.formId = String(input.formId === undefined || input.formId === null ? '' : input.formId).trim();

  ['companyName', 'senderName', 'gmailQuery', 'subjectTemplate', 'bodyTemplate'].forEach(function(key) {
    const value = input[key] === undefined || input[key] === null ? '' : String(input[key]);
    if (value.trim()) settings[key] = value;
  });

  settings.warnings = warnings;
  return settings;
}

/** {{項目名}} を置換する。未定義の項目が残る場合は missing に返す */
function renderReplyTemplate_(template, vars) {
  const missing = [];
  const text = String(template || '').replace(/\{\{\s*([^{}]+?)\s*\}\}/g, function(all, key) {
    if (Object.prototype.hasOwnProperty.call(vars, key) && String(vars[key]) !== '') {
      return String(vars[key]);
    }
    missing.push(key);
    return all;
  });
  return { text: text, missing: missing };
}

function buildReplyContent_(application, settings) {
  const vars = {
    '氏名': application.name,
    '応募職種': application.job,
    '会社名': settings.companyName,
    '署名': settings.senderName,
    '応募ID': application.applicationId
  };
  const subject = renderReplyTemplate_(settings.subjectTemplate, vars);
  const body = renderReplyTemplate_(settings.bodyTemplate, vars);
  return {
    subject: subject.text,
    body: body.text,
    missing: subject.missing.concat(body.missing)
  };
}

function findOutboxByApplication_(store, applicationId) {
  return (store.outbox || []).find(function(item) {
    return item.applicationId === applicationId;
  }) || null;
}

function findApplicationById_(store, applicationId) {
  return store.applications.find(function(item) {
    return item.applicationId === applicationId;
  }) || null;
}

/**
 * 「送信待ち」の応募を返信管理に登録する（下書き・送信はまだ行わない）
 * @returns {{queued: number, skipped: Array}}
 */
function enqueueReplies_(store, settings, context) {
  const result = { queued: 0, skipped: [] };
  if (!Array.isArray(store.outbox)) store.outbox = [];

  store.applications.forEach(function(application) {
    if (application.replyStatus !== REPLY_STATUS.READY) return;

    if (findOutboxByApplication_(store, application.applicationId)) {
      // 既に返信管理にある応募は登録しない（二重返信防止）
      result.skipped.push({ applicationId: application.applicationId, reason: '返信管理に登録済み' });
      return;
    }

    if (!isValidEmail_(application.email)) {
      result.skipped.push({ applicationId: application.applicationId, reason: '宛先が不正' });
      return;
    }

    const content = buildReplyContent_(application, settings);
    if (content.missing.length > 0) {
      result.skipped.push({
        applicationId: application.applicationId,
        reason: 'テンプレートの未設定項目：' + content.missing.join('、')
      });
      return;
    }

    const now = storeNow_(store);
    const item = {
      outboxId: formatApplicantId_('S', store.nextOutboxNumber++),
      applicationId: application.applicationId,
      applicantId: application.applicantId,
      to: application.email,
      subject: content.subject,
      body: content.body,
      status: OUTBOX_STATUS.WAITING,
      mode: '',
      createdAt: now,
      startedAt: '',
      finishedAt: '',
      attempts: 0,
      draftId: '',
      actualTo: '',
      error: ''
    };
    store.outbox.push(item);
    application.replyStatus = REPLY_STATUS.QUEUED;

    appendAuditLog_(store, {
      action: AUDIT_ACTION.REPLY_QUEUE,
      at: now,
      targetId: item.outboxId,
      actor: getActor_(context),
      message: application.applicationId
    });
    result.queued++;
  });

  return result;
}

/** 前回実行で「処理中」のまま残った返信を「要確認」にする（自動では再処理しない） */
function recoverStaleReplies_(store, context) {
  let count = 0;
  (store.outbox || []).forEach(function(item) {
    if (item.status !== OUTBOX_STATUS.IN_PROGRESS) return;
    item.status = OUTBOX_STATUS.UNKNOWN;
    item.error = '前回の処理が完了したか確認できません（' + (item.mode || '方式不明') + '）';
    item.finishedAt = storeNow_(store);
    const application = findApplicationById_(store, item.applicationId);
    if (application) application.replyStatus = REPLY_STATUS.UNKNOWN;

    appendAuditLog_(store, {
      action: AUDIT_ACTION.REPLY_UNKNOWN,
      targetId: item.outboxId,
      actor: getActor_(context),
      result: '要確認',
      message: item.error
    });
    count++;
  });
  return count;
}

/** 実行内容の計画（ドライラン用）。状態は変更しない */
function planReplyDispatch_(store, settings) {
  if (settings.replyMode === REPLY_MODE.OFF) return [];
  return (store.outbox || [])
    .filter(function(item) { return item.status === OUTBOX_STATUS.WAITING; })
    .slice(0, settings.maxPerRun)
    .map(function(item) {
      return {
        outboxId: item.outboxId,
        applicationId: item.applicationId,
        mode: settings.replyMode,
        to: settings.testRecipient || item.to,
        originalTo: item.to,
        subject: (settings.testRecipient ? '[テスト] ' : '') + item.subject
      };
    });
}

/**
 * 返信の下書き作成・送信を行う
 * @param {object} store
 * @param {object} settings normalizeReplySettings_() の結果
 * @param {object} mailer createDraft / sendEmail を持つオブジェクト
 * @param {function(object)} persist 状態を保存する関数（GASではシート保存）
 * @param {object} [context] { actor, shouldStop: function → true で打ち切り }
 */
function dispatchReplies_(store, settings, mailer, persist, context) {
  const summary = {
    mode: settings.replyMode,
    recovered: 0,
    processed: 0,
    drafted: 0,
    sent: 0,
    unknown: 0,
    deferred: 0,
    stoppedReason: ''
  };

  summary.recovered = recoverStaleReplies_(store, context);

  if (settings.replyMode === REPLY_MODE.OFF) {
    summary.stoppedReason = '返信モードが停止のため処理しません';
    persist(store);
    return summary;
  }

  if (settings.replyMode === REPLY_MODE.SEND && settings.autoSendConfirmed !== true) {
    // normalizeReplySettings_() を通さずに渡された場合の二重チェック
    summary.stoppedReason = '自動送信の確認が有効でないため処理しません';
    persist(store);
    return summary;
  }

  const plan = planReplyDispatch_(store, settings);
  if (summary.recovered > 0 && plan.length === 0) persist(store);

  for (let i = 0; i < plan.length; i++) {
    // 実行時間の上限が近ければ打ち切る（残りは「処理待ち」のまま次回に処理）
    if (context && typeof context.shouldStop === 'function' && context.shouldStop()) {
      summary.deferred = plan.length - i;
      summary.stoppedReason = '実行時間の上限が近いため、残り' + summary.deferred + '件は次回に処理します';
      return summary;
    }

    const item = store.outbox.find(function(o) { return o.outboxId === plan[i].outboxId; });
    const application = findApplicationById_(store, item.applicationId);

    // 1. 処理中にして保存してから外部処理を行う
    item.status = OUTBOX_STATUS.IN_PROGRESS;
    item.mode = settings.replyMode;
    item.attempts = (Number(item.attempts) || 0) + 1;
    item.startedAt = storeNow_(store);
    item.actualTo = plan[i].to;
    item.error = '';

    try {
      persist(store);
    } catch (e) {
      // 保存できない場合は外部処理を行わずに中止する
      item.status = OUTBOX_STATUS.WAITING;
      item.attempts--;
      summary.stoppedReason = '処理中の状態を保存できないため中止しました：' + (e && e.message);
      return summary;
    }

    // 2. 下書き作成または送信
    const options = { name: settings.senderName };
    try {
      if (settings.replyMode === REPLY_MODE.DRAFT) {
        const draft = mailer.createDraft(plan[i].to, plan[i].subject, item.body, options);
        item.draftId = draft && draft.id ? String(draft.id) : '';
        item.status = OUTBOX_STATUS.DRAFTED;
        if (application) application.replyStatus = REPLY_STATUS.DRAFTED;
        summary.drafted++;
      } else {
        mailer.sendEmail(plan[i].to, plan[i].subject, item.body, options);
        item.status = OUTBOX_STATUS.SENT;
        if (application) application.replyStatus = REPLY_STATUS.SENT;
        summary.sent++;
      }
      item.finishedAt = storeNow_(store);
      appendAuditLog_(store, {
        action: settings.replyMode === REPLY_MODE.DRAFT ? AUDIT_ACTION.REPLY_DRAFT : AUDIT_ACTION.REPLY_SEND,
        targetId: item.outboxId,
        actor: getActor_(context),
        message: (settings.testRecipient ? 'テスト送信先：' : '宛先：') + plan[i].to
      });
    } catch (e) {
      // 失敗しても実際には作成・送信された可能性があるため、自動では再処理しない
      item.status = OUTBOX_STATUS.UNKNOWN;
      item.error = String(e && e.message || e);
      item.finishedAt = storeNow_(store);
      if (application) application.replyStatus = REPLY_STATUS.UNKNOWN;
      summary.unknown++;
      appendAuditLog_(store, {
        action: AUDIT_ACTION.REPLY_UNKNOWN,
        targetId: item.outboxId,
        actor: getActor_(context),
        result: '要確認',
        message: item.error
      });
    }
    summary.processed++;

    // 3. 結果を保存。失敗した場合はシート上「処理中」のまま残り、次回「要確認」になる
    try {
      persist(store);
    } catch (e) {
      summary.stoppedReason = '処理結果を保存できないため中止しました：' + (e && e.message);
      return summary;
    }
  }

  return summary;
}

/** 担当者が「要確認」の返信を再処理待ちに戻す（実際に届いていないことを確認した後） */
function allowReplyRetry_(store, outboxId, reason, context) {
  const item = (store.outbox || []).find(function(o) { return o.outboxId === outboxId; });
  const note = String(reason || '').trim();

  if (!item) return denyReviewOperation_(store, outboxId, context, '再処理許可', '対象が見つかりません');
  if (item.status !== OUTBOX_STATUS.UNKNOWN) {
    return denyReviewOperation_(store, outboxId, context, '再処理許可', '要確認の返信ではありません');
  }
  if (!note) return denyReviewOperation_(store, outboxId, context, '再処理許可', '理由を入力してください');

  const before = { status: item.status };
  item.status = OUTBOX_STATUS.WAITING;
  item.error = '';
  const application = findApplicationById_(store, item.applicationId);
  if (application) application.replyStatus = REPLY_STATUS.QUEUED;

  appendAuditLog_(store, {
    action: AUDIT_ACTION.REPLY_RETRY,
    targetId: outboxId,
    actor: getActor_(context),
    reason: note,
    before: before,
    after: { status: item.status }
  });
  return { success: true, message: '次回の処理で再度実行します', targetId: outboxId };
}

/** 担当者が返信を取り消す（処理待ち・要確認のみ） */
function cancelReply_(store, outboxId, reason, context) {
  const item = (store.outbox || []).find(function(o) { return o.outboxId === outboxId; });
  const note = String(reason || '').trim();

  if (!item) return denyReviewOperation_(store, outboxId, context, '返信取消', '対象が見つかりません');
  if (item.status !== OUTBOX_STATUS.WAITING && item.status !== OUTBOX_STATUS.UNKNOWN) {
    return denyReviewOperation_(store, outboxId, context, '返信取消', '処理待ち・要確認の返信のみ取り消せます');
  }
  if (!note) return denyReviewOperation_(store, outboxId, context, '返信取消', '理由を入力してください');

  const before = { status: item.status };
  item.status = OUTBOX_STATUS.CANCELLED;
  const application = findApplicationById_(store, item.applicationId);
  if (application) application.replyStatus = REPLY_STATUS.NOT_APPLICABLE;

  appendAuditLog_(store, {
    action: AUDIT_ACTION.REPLY_CANCEL,
    targetId: outboxId,
    actor: getActor_(context),
    reason: note,
    before: before,
    after: { status: item.status }
  });
  return { success: true, message: '返信を取り消しました', targetId: outboxId };
}

// ---------------- ApplicantSheetSchema.gs ----------------
/**
 * スプレッドシート構成と、store ⇔ シートの行データの相互変換
 * ローカル検証専用・スプレッドシートへのアクセスなし（純粋関数のみ）
 *
 * 実際の読み書きは GasAdapters.gs が行う。ここでは2次元配列（getValues()の形）だけを扱う。
 *
 * シートの種類
 *   システム管理：応募者マスター／応募履歴／確認待ちキュー／返信管理／取り込みエラー（全件書き換え）
 *   追記のみ　　：操作履歴（既存行は変更しない）
 *   一覧（生成）：確認待ち一覧（担当者が確認・操作する画面。毎回作り直す）
 *   担当者が入力：案件マスター／設定（システムは書き込まない）
 *
 * 担当者の操作列（input: true）
 *   確認待ち一覧・返信管理・取り込みエラーの右端にある。
 *   書き換え時は対象IDごとに引き継ぎ、操作が成功した行だけ入力を消して処理結果を表示する。
 */

const SHEET_NAMES = Object.freeze({
  REVIEW_VIEW: '確認待ち一覧',
  APPLICANTS: '応募者マスター',
  APPLICATIONS: '応募履歴',
  REVIEW: '確認待ちキュー',
  OUTBOX: '返信管理',
  INTAKE_ERRORS: '取り込みエラー',
  AUDIT: '操作履歴',
  JOBS: '案件マスター',
  SETTINGS: '設定'
});

const INPUT_COLUMNS_REVIEW = [
  { header: '操作', key: 'inputAction', input: true },
  { header: '紐付け先応募者ID', key: 'inputApplicantId', input: true },
  { header: '入力案件ID', key: 'inputJobId', input: true },
  { header: '操作理由', key: 'inputReason', input: true },
  { header: '処理結果', key: 'inputResult', input: true, result: true }
];

const INPUT_COLUMNS_SIMPLE = [
  { header: '操作', key: 'inputAction', input: true },
  { header: '操作理由', key: 'inputReason', input: true },
  { header: '処理結果', key: 'inputResult', input: true, result: true }
];

/**
 * 列定義
 *   type: string（既定）| number | bool | json
 *   input: true … 担当者の操作列（store には保存しない）
 */
const SHEET_SCHEMAS = Object.freeze({
  '確認待ち一覧': [
    { header: '対象ID', key: 'targetId' },
    { header: '種別', key: 'kind' },
    { header: '氏名', key: 'name' },
    { header: 'メールアドレス', key: 'email' },
    { header: '応募職種', key: 'job' },
    { header: '募集案件ID', key: 'jobId' },
    { header: '判定', key: 'decision' },
    { header: '受付日時', key: 'receivedAt' },
    { header: '取り込みメモ', key: 'intakeNote' },
    { header: '最新の理由', key: 'reviewReason' },
    { header: '同じメールの応募者ID', key: 'candidateIds' },
    { header: '重複疑い', key: 'duplicateIds' }
  ].concat(INPUT_COLUMNS_REVIEW),
  '応募者マスター': [
    { header: '応募者ID', key: 'applicantId' },
    { header: '氏名', key: 'name' },
    { header: 'メールアドレス', key: 'email' }
  ],
  '応募履歴': [
    { header: '応募ID', key: 'applicationId' },
    { header: '応募者ID', key: 'applicantId' },
    { header: '氏名', key: 'name' },
    { header: 'メールアドレス', key: 'email' },
    { header: '応募職種', key: 'job' },
    { header: '募集案件ID', key: 'jobId' },
    { header: 'メッセージID', key: 'messageId' },
    { header: '判定', key: 'decision' },
    { header: '元の判定', key: 'originalDecision' },
    { header: '確認ID', key: 'reviewId' },
    { header: '確認状態', key: 'reviewStatus' },
    { header: '返信状態', key: 'replyStatus' },
    { header: '受付日時', key: 'receivedAt' },
    { header: '取り込みメモ', key: 'intakeNote' },
    { header: '最新の理由', key: 'reviewReason' },
    { header: '理由履歴', key: 'reviewHistory', type: 'json' }
  ],
  '確認待ちキュー': [
    { header: '確認ID', key: 'reviewId' },
    { header: '氏名', key: 'name' },
    { header: 'メールアドレス', key: 'email' },
    { header: '応募職種', key: 'job' },
    { header: '募集案件ID', key: 'jobId' },
    { header: 'メッセージID', key: 'messageId' },
    { header: '判定', key: 'decision' },
    { header: '確認状態', key: 'reviewStatus' },
    { header: '返信状態', key: 'replyStatus' },
    { header: '受付日時', key: 'receivedAt' },
    { header: '取り込みメモ', key: 'intakeNote' },
    { header: '最新の理由', key: 'reviewReason' },
    { header: '理由履歴', key: 'reviewHistory', type: 'json' }
  ],
  '返信管理': [
    { header: '送信ID', key: 'outboxId' },
    { header: '応募ID', key: 'applicationId' },
    { header: '応募者ID', key: 'applicantId' },
    { header: '宛先', key: 'to' },
    { header: '件名', key: 'subject' },
    { header: '本文', key: 'body' },
    { header: '状態', key: 'status' },
    { header: '方式', key: 'mode' },
    { header: '作成日時', key: 'createdAt' },
    { header: '処理開始', key: 'startedAt' },
    { header: '処理完了', key: 'finishedAt' },
    { header: '試行回数', key: 'attempts', type: 'number' },
    { header: '下書きID', key: 'draftId' },
    { header: '実際の宛先', key: 'actualTo' },
    { header: 'エラー', key: 'error' }
  ].concat(INPUT_COLUMNS_SIMPLE),
  '取り込みエラー': [
    { header: 'エラーID', key: 'errorId' },
    { header: 'メッセージID', key: 'messageId' },
    { header: '件名', key: 'subject' },
    { header: '受信日時', key: 'receivedAt' },
    { header: '記録日時', key: 'recordedAt' },
    { header: '理由', key: 'reason' },
    { header: '状態', key: 'status' }
  ].concat(INPUT_COLUMNS_SIMPLE),
  '操作履歴': [
    { header: '履歴ID', key: 'logId' },
    { header: '日時', key: 'at' },
    { header: '実行者', key: 'actor' },
    { header: '操作', key: 'action' },
    { header: '対象ID', key: 'targetId' },
    { header: '理由', key: 'reason' },
    { header: '変更前', key: 'before', type: 'json' },
    { header: '変更後', key: 'after', type: 'json' },
    { header: '結果', key: 'result' },
    { header: 'メッセージ', key: 'message' }
  ],
  '案件マスター': [
    { header: '案件ID', key: 'jobId' },
    { header: '職種名', key: 'jobName' },
    { header: '件名キーワード', key: 'subjectKeyword' },
    { header: '有効', key: 'active', type: 'bool' }
  ],
  '設定': [
    { header: '項目', key: 'label' },
    { header: '値', key: 'value' },
    { header: '説明', key: 'note' }
  ]
});

/** store の配列とシートの対応（全件書き換えの対象） */
const STORE_TABLES = Object.freeze([
  { sheet: '応募者マスター', field: 'applicants' },
  { sheet: '応募履歴', field: 'applications' },
  { sheet: '確認待ちキュー', field: 'reviewQueue' },
  { sheet: '返信管理', field: 'outbox', idKey: 'outboxId' },
  { sheet: '取り込みエラー', field: 'intakeErrors', idKey: 'errorId' }
]);

/** 操作列があるシートと、行を特定する列 */
const INPUT_SHEETS = Object.freeze([
  { sheet: '確認待ち一覧', idKey: 'targetId' },
  { sheet: '返信管理', idKey: 'outboxId' },
  { sheet: '取り込みエラー', idKey: 'errorId' }
]);

/** 各シートの操作列で選べる値（初期設定でプルダウンにする） */
const STAFF_OPERATIONS_BY_SHEET = Object.freeze({
  '確認待ち一覧': [
    STAFF_OPERATION.ASSIGN_JOB_ID,
    STAFF_OPERATION.HOLD,
    STAFF_OPERATION.REJECT,
    STAFF_OPERATION.APPROVE_LINK,
    STAFF_OPERATION.APPROVE_NEW,
    STAFF_OPERATION.APPROVE_NORMAL
  ],
  '返信管理': [STAFF_OPERATION.REPLY_RETRY, STAFF_OPERATION.REPLY_CANCEL],
  '取り込みエラー': [STAFF_OPERATION.INTAKE_RETRY]
});

/** 設定シートの項目 → 設定キー */
const SETTING_ROWS = Object.freeze([
  { label: '返信モード', key: 'replyMode', note: '下書き／自動送信／停止（既定：下書き）' },
  { label: '自動送信の確認', key: 'autoSendConfirmed', note: '自動送信する場合のみ「確認済み」と入力' },
  { label: '1回の最大処理件数', key: 'maxPerRun', note: '1回の実行で下書き・送信する上限（最大100）' },
  { label: 'テスト送信先', key: 'testRecipient', note: '入力すると全ての返信をこのアドレス宛にする' },
  { label: '会社名', key: 'companyName', note: 'テンプレートの{{会社名}}' },
  { label: '署名', key: 'senderName', note: 'テンプレートの{{署名}}・差出人名' },
  { label: 'Gmail検索条件', key: 'gmailQuery', note: '取り込むメールの検索条件' },
  { label: '応募フォームID', key: 'formId', note: '「Googleフォームを作成」で自動入力。空欄ならフォームは取り込まない' },
  { label: '表示用ラベル', key: 'labelEnabled', note: 'する／しない（既定：する）。処理済みの判定には使わない' },
  { label: 'ラベル名の接頭辞', key: 'labelPrefix', note: '例：応募管理 → 「応募管理/取り込み済み」' },
  { label: '1回の実行時間の上限（秒）', key: 'timeBudgetSec', note: '超えそうなら打ち切り、残りは次回（60〜330、既定270）' },
  { label: '件名テンプレート', key: 'subjectTemplate', note: '使える項目：{{氏名}}{{応募職種}}{{会社名}}{{署名}}{{応募ID}}' },
  { label: '本文テンプレート', key: 'bodyTemplate', note: '同上' }
]);

function sheetHeaders_(sheetName) {
  return SHEET_SCHEMAS[sheetName].map(function(col) { return col.header; });
}

// ------------------------------------------------------------
// セル値の変換
// ------------------------------------------------------------

function cellToText_(value) {
  if (value === null || value === undefined) return '';
  if (Object.prototype.toString.call(value) === '[object Date]') {
    return isNaN(value.getTime()) ? '' : value.toISOString();
  }
  return String(value);
}

function cellToValue_(value, col) {
  const type = col.type || 'string';
  if (type === 'number') {
    const n = Number(value);
    return value === '' || value === null || isNaN(n) ? 0 : n;
  }
  if (type === 'bool') {
    if (value === '' || value === null || value === undefined) return true; // 空欄は有効扱い
    return value === true || parseBooleanSetting_(value);
  }
  if (type === 'json') {
    const text = cellToText_(value).trim();
    if (!text) return col.key === 'reviewHistory' ? [] : null;
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new Error('「' + col.header + '」列のJSONを読み取れません：' + text.slice(0, 30));
    }
  }
  return cellToText_(value);
}

function valueToCell_(value, col) {
  const type = col.type || 'string';
  if (value === undefined || value === null) {
    return type === 'number' ? 0 : '';
  }
  if (type === 'json') return JSON.stringify(value);
  if (type === 'number') return Number(value) || 0;
  if (type === 'bool') return value === true;
  // 数式として解釈される入力を無効化（メール本文等からの数式インジェクション対策）
  const text = String(value);
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

/** 書き込み時に付けた先頭の ' を読み込み時に外す */
function stripFormulaGuard_(text) {
  return /^'[=+\-@]/.test(text) ? text.slice(1) : text;
}

// ------------------------------------------------------------
// 読み込み：シート → store
// ------------------------------------------------------------

function assertHeaders_(sheetName, values) {
  const expected = sheetHeaders_(sheetName);
  const actual = (values && values[0] ? values[0] : []).slice(0, expected.length).map(cellToText_);
  const same = expected.length === actual.length && expected.every(function(h, i) {
    return h === String(actual[i]).trim();
  });
  if (!same) {
    throw new Error(
      '「' + sheetName + '」シートの見出しが想定と異なります。列の追加・並び替えをせず、' +
      '初期設定で作成した構成のまま使用してください。'
    );
  }
}

function rowsToObjects_(sheetName, values) {
  const schema = SHEET_SCHEMAS[sheetName];
  assertHeaders_(sheetName, values);

  const objects = [];
  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const isEmpty = row.every(function(cell) { return cellToText_(cell).trim() === ''; });
    if (isEmpty) continue;

    const obj = {};
    schema.forEach(function(col, c) {
      let value = cellToValue_(row[c], col);
      if (typeof value === 'string') value = stripFormulaGuard_(value);
      obj[col.key] = value;
    });
    objects.push(obj);
  }
  return objects;
}

function stripInputColumns_(sheetName, objects) {
  const inputKeys = SHEET_SCHEMAS[sheetName]
    .filter(function(col) { return col.input; })
    .map(function(col) { return col.key; });
  return objects.map(function(obj) {
    const copy = { ...obj };
    inputKeys.forEach(function(key) { delete copy[key]; });
    return copy;
  });
}

/** 操作列に「操作」が入力された行を取り出す */
function extractStaffInputs_(sheetName, idKey, objects) {
  return objects
    .filter(function(row) { return String(row.inputAction || '').trim() !== ''; })
    .map(function(row) {
      return {
        sheet: sheetName,
        targetId: String(row[idKey] || '').trim(),
        action: nfkc_(row.inputAction).trim().replace(':', '：'),
        applicantId: normalizeIdentifier_(row.inputApplicantId),
        jobId: normalizeIdentifier_(row.inputJobId),
        reason: String(row.inputReason || '').trim()
      };
    });
}

/**
 * @param {object} tables { シート名: getValues()の2次元配列 | null }
 * @param {object} [options] { allowMissing: true … シートがなくても空として扱う（ドライラン用） }
 * @returns {{store, settings, jobMaster, staffInputs}}
 */
function tablesToStore_(tables, options) {
  const opts = options || {};
  const store = createApplicantStore_(opts.clock ? { clock: opts.clock } : undefined);

  function read(sheetName) {
    const values = tables ? tables[sheetName] : null;
    if (!values || values.length === 0) {
      if (opts.allowMissing) return [];
      throw new Error('「' + sheetName + '」シートがありません。初期設定を実行してください。');
    }
    return rowsToObjects_(sheetName, values);
  }

  const raw = {};
  STORE_TABLES.forEach(function(def) {
    raw[def.sheet] = read(def.sheet);
    store[def.field] = stripInputColumns_(def.sheet, raw[def.sheet]);
  });
  raw[SHEET_NAMES.REVIEW_VIEW] = read(SHEET_NAMES.REVIEW_VIEW);

  let staffInputs = [];
  INPUT_SHEETS.forEach(function(def) {
    staffInputs = staffInputs.concat(extractStaffInputs_(def.sheet, def.idKey, raw[def.sheet]));
  });

  store.auditLog = read(SHEET_NAMES.AUDIT);
  // 読み込み時点の件数を記録し、保存時はそれ以降だけを追記する
  store.persistedAuditCount = store.auditLog.length;

  const jobMaster = read(SHEET_NAMES.JOBS);

  const rawSettings = {};
  read(SHEET_NAMES.SETTINGS).forEach(function(row) {
    const def = SETTING_ROWS.find(function(s) { return s.label === String(row.label).trim(); });
    if (def) rawSettings[def.key] = row.value;
  });

  restoreStoreCounters_(store);

  // 読み込んだ時点のシートの内容を覚える（操作列は保存直前に読み直すため、ここでは読み込み時の値）
  const currentInputs = {};
  INPUT_SHEETS.forEach(function(def) { currentInputs[def.sheet] = tables ? tables[def.sheet] : null; });
  seedWrittenSnapshot_(store, currentInputs);

  return {
    store: store,
    settings: normalizeReplySettings_(rawSettings),
    jobMaster: jobMaster,
    staffInputs: staffInputs
  };
}

// ------------------------------------------------------------
// 保存：store → シート
// ------------------------------------------------------------

/** 確認待ち一覧の行（応募履歴側の確認待ちと確認待ちキューの両方） */
function buildReviewViewItems_(store) {
  return getPendingReviews_(store).map(function(item) {
    const isQueue = store.reviewQueue.indexOf(item) !== -1;
    const duplicates = findPendingDuplicateLocal_(store, item).matches.map(function(m) {
      return m.applicationId || m.reviewId;
    });
    return {
      targetId: isQueue ? item.reviewId : item.applicationId,
      kind: isQueue ? '確認待ちキュー' : '応募履歴',
      name: item.name,
      email: item.email,
      job: item.job,
      jobId: item.jobId,
      decision: item.decision,
      receivedAt: item.receivedAt,
      intakeNote: item.intakeNote,
      reviewReason: item.reviewReason,
      candidateIds: findApplicantsByEmail_(store, item.email).map(function(p) {
        return p.applicantId;
      }).join('、'),
      duplicateIds: duplicates.join('、')
    };
  });
}

function formatOperationResult_(result, at) {
  return (result.success ? '完了：' : 'エラー：') + result.message + (at ? '（' + at + '）' : '');
}

/**
 * 行データの作成（操作列の引き継ぎ付き）
 *  - 今回処理して成功した行：操作列を消し、処理結果を表示
 *  - 今回処理して失敗した行：操作列を残し、処理結果にエラーを表示
 *  - それ以外：保存直前のシートの操作列をそのまま引き継ぐ
 */
function buildRowsWithInputs_(sheetName, idKey, items, currentValues, results, at) {
  const schema = SHEET_SCHEMAS[sheetName];
  const carried = {};
  if (currentValues && currentValues.length > 0) {
    rowsToObjects_(sheetName, currentValues).forEach(function(row) {
      if (row[idKey]) carried[row[idKey]] = row;
    });
  }
  const resultById = {};
  (results || []).forEach(function(r) {
    if (r.sheet === sheetName) resultById[r.targetId] = r;
  });

  return items.map(function(item) {
    const id = item[idKey];
    const previous = carried[id] || null;
    const result = resultById[id] || null;

    return schema.map(function(col) {
      if (!col.input) return valueToCell_(item[col.key], col);
      if (result) {
        if (col.result) return valueToCell_(formatOperationResult_(result, at), col);
        return result.success ? '' : valueToCell_(previous ? previous[col.key] : '', col);
      }
      return previous ? valueToCell_(previous[col.key], col) : '';
    });
  });
}

/**
 * @param {object} store
 * @param {object} [currentTables] 保存直前に読み込んだ操作列のあるシートの値 { シート名: values }
 * @param {object[]} [results] 今回の担当者操作の結果（applyStaffOperations_ の戻り値）
 * @returns {{replace: object, append: object}}
 *   replace: { シート名: データ行（見出しを除く）}  … 全件書き換え
 *   append:  { シート名: データ行 }                 … 追記
 */
function storeToTables_(store, currentTables, results) {
  const current = currentTables || {};
  const at = storeNow_(store);
  const replace = {};

  STORE_TABLES.forEach(function(def) {
    const items = store[def.field] || [];
    if (def.idKey) {
      replace[def.sheet] = buildRowsWithInputs_(def.sheet, def.idKey, items, current[def.sheet], results, at);
    } else {
      const schema = SHEET_SCHEMAS[def.sheet];
      replace[def.sheet] = items.map(function(item) {
        return schema.map(function(col) { return valueToCell_(item[col.key], col); });
      });
    }
  });

  replace[SHEET_NAMES.REVIEW_VIEW] = buildRowsWithInputs_(
    SHEET_NAMES.REVIEW_VIEW, 'targetId', buildReviewViewItems_(store),
    current[SHEET_NAMES.REVIEW_VIEW], results, at
  );

  const auditSchema = SHEET_SCHEMAS[SHEET_NAMES.AUDIT];
  const from = Number(store.persistedAuditCount) || 0;
  const append = {};
  append[SHEET_NAMES.AUDIT] = (store.auditLog || []).slice(from).map(function(entry) {
    return auditSchema.map(function(col) { return valueToCell_(entry[col.key], col); });
  });

  return { replace: replace, append: append };
}

/** 保存が成功した後に呼ぶ（操作履歴の追記位置を進め、書き込んだ内容を覚える） */
function markStorePersisted_(store, plan) {
  store.persistedAuditCount = (store.auditLog || []).length;
  if (plan) rememberWrittenTables_(store, plan);
}

// ------------------------------------------------------------
// 変更のないシートは書き込まない（実行時間の短縮）
// ------------------------------------------------------------

function rowsSignature_(rows) {
  return JSON.stringify(rows);
}

/** 読み込み直後のシートの内容を覚える（この内容と同じなら、保存時に書き込まない） */
function seedWrittenSnapshot_(store, currentTables) {
  const plan = storeToTables_(store, currentTables);
  store.writtenSignatures = {};
  Object.keys(plan.replace).forEach(function(name) {
    store.writtenSignatures[name] = rowsSignature_(plan.replace[name]);
  });
}

/** 前回書き込んだ（または読み込んだ）内容と同じシートを除いた計画を返す */
function filterUnchangedTables_(plan, store) {
  const known = (store && store.writtenSignatures) || {};
  const replace = {};
  Object.keys(plan.replace).forEach(function(name) {
    if (known[name] !== rowsSignature_(plan.replace[name])) replace[name] = plan.replace[name];
  });
  const append = {};
  Object.keys(plan.append).forEach(function(name) {
    if (plan.append[name].length > 0) append[name] = plan.append[name];
  });
  return { replace: replace, append: append };
}

function rememberWrittenTables_(store, plan) {
  if (!store.writtenSignatures) store.writtenSignatures = {};
  Object.keys(plan.replace).forEach(function(name) {
    store.writtenSignatures[name] = rowsSignature_(plan.replace[name]);
  });
}

function isEmptyPlan_(plan) {
  return Object.keys(plan.replace).length === 0 && Object.keys(plan.append).length === 0;
}

/**
 * storeToTables_() の結果を tables（getValues()の形）に反映した新しい tables を返す。
 * GASの gasWriteTables_() と同じ規則（replace は見出し以外を置換、append は末尾に追加）。
 * ローカルの統合テストとドライランで使う。
 */
function applyPlanToTables_(tables, plan) {
  const next = {};
  Object.keys(tables || {}).forEach(function(name) {
    next[name] = tables[name] ? tables[name].map(function(r) { return r.slice(); }) : tables[name];
  });
  Object.keys(plan.replace).forEach(function(name) {
    if (!next[name]) throw new Error('「' + name + '」シートがありません');
    next[name] = [next[name][0]].concat(plan.replace[name].map(function(r) { return r.slice(); }));
  });
  Object.keys(plan.append).forEach(function(name) {
    if (plan.append[name].length === 0) return;
    if (!next[name]) throw new Error('「' + name + '」シートがありません');
    next[name] = next[name].concat(plan.append[name].map(function(r) { return r.slice(); }));
  });
  return next;
}

/** 初期設定で作るシートと初期値（設定シートの既定値） */
function buildInitialSheetLayout_() {
  const layout = {};
  Object.keys(SHEET_SCHEMAS).forEach(function(name) {
    layout[name] = [sheetHeaders_(name)];
  });
  layout[SHEET_NAMES.SETTINGS] = layout[SHEET_NAMES.SETTINGS].concat(
    SETTING_ROWS.map(function(def) {
      let value = DEFAULT_REPLY_SETTINGS[def.key];
      if (value === false) value = '';
      if (value === true) value = 'する';
      return [def.label, valueToCell_(value, { key: def.key }), def.note];
    })
  );
  return layout;
}

// ---------------- ApplicantLabelPlanner.gs ----------------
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
  if (error && error.status !== INTAKE_ERROR_STATUS.RESOLVED) {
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

// ---------------- ApplicantStaffOperations.gs ----------------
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

// ---------------- GasAdapters.gs ----------------
/**
 * GAS接続部（Gmail・スプレッドシート）
 *
 * ここだけが SpreadsheetApp / GmailApp を直接呼ぶ。業務ロジックは他のファイルにあり、
 * ローカルでテストできる。
 *
 * 安全対策
 *   - 書き込み・下書き作成・送信を行う関数は、全て先頭で assertGASWriteEnabled_() を呼ぶ。
 *     現在の安全ロックは常に例外を出すため、これらは実行されない。
 *   - 読み取り関数（gasReadTables_ / gasFetchMails_）は書き込みをしない。
 *   - GASSafetyTests（静的検査）と GasAdapterSafetyTests（ダミー環境での実行検査）で確認している。
 *
 * 本ファイルはGoogle Apps Script上では未実行・未検証です。
 */

// ------------------------------------------------------------
// 読み取り（書き込みなし）
// ------------------------------------------------------------

/** 全シートの値を読み込む。存在しないシートは null */
function gasReadTables_(ss) {
  const tables = {};
  Object.keys(SHEET_SCHEMAS).forEach(function(name) {
    const sheet = ss.getSheetByName(name);
    tables[name] = sheet ? sheet.getDataRange().getValues() : null;
  });
  return tables;
}

function gasReadSheetValues_(ss, name) {
  const sheet = ss.getSheetByName(name);
  return sheet ? sheet.getDataRange().getValues() : null;
}

/** 操作列のあるシートの現在値（保存直前に読み直し、担当者の入力を引き継ぐ） */
function gasReadInputSheets_(ss) {
  const current = {};
  INPUT_SHEETS.forEach(function(def) {
    current[def.sheet] = gasReadSheetValues_(ss, def.sheet);
  });
  return current;
}

/** 操作した担当者（取得できない場合は「担当者」） */
function gasGetActor_() {
  try {
    const email = Session.getActiveUser().getEmail();
    return email || '担当者';
  } catch (e) {
    return '担当者';
  }
}

/** スプレッドシートから store・設定・案件マスターを読み込む */
function loadStoreFromSpreadsheet_(ss, options) {
  return tablesToStore_(gasReadTables_(ss), options);
}

/**
 * Gmailから応募メールを読み込み、MailDTOの配列にする（ラベル付け・既読化はしない）
 * 再処理の防止はメッセージIDで行うため、Gmail側の状態は変更しない。
 * @param {function(string): boolean} [isHandled] 取り込み済みのメッセージIDなら true。
 *   取り込み済みのメールは本文を読まない（本文の取得は時間がかかるため）。
 */
function gasFetchMails_(query, maxThreads, isHandled) {
  const threads = GmailApp.search(query, 0, maxThreads || 50);
  const mails = [];

  threads.forEach(function(thread) {
    // 表示用ラベルの差分計算にだけ使う（処理済みの判定には使わない）
    const labelNames = thread.getLabels().map(function(label) { return label.getName(); });
    thread.getMessages().forEach(function(message) {
      const id = message.getId();
      if (isHandled && isHandled(id)) {
        mails.push({ messageId: id, threadId: thread.getId(), handled: true, threadLabels: labelNames });
        return;
      }
      const date = message.getDate();
      mails.push({
        messageId: id,
        threadId: thread.getId(),
        subject: message.getSubject(),
        from: message.getFrom(),
        date: date && date.toISOString ? date.toISOString() : String(date || ''),
        plainBody: message.getPlainBody(),
        threadLabels: labelNames
      });
    });
  });

  return mails;
}

/**
 * 応募フォームの回答を読み込む（読み取りのみ）
 * @param {string} formId 設定「応募フォームID」
 * @param {function(string): boolean} [isHandled] 取り込み済みのメッセージID（form-<回答ID>）なら true
 * @returns {Array<{responseId, timestamp, answers}>}
 */
function gasFetchFormResponses_(formId, isHandled) {
  const form = FormApp.openById(formId);
  return form.getResponses()
    .filter(function(response) {
      return !(isHandled && isHandled(formMessageId_(response.getId())));
    })
    .map(function(response) {
      const answers = {};
      response.getItemResponses().forEach(function(itemResponse) {
        answers[itemResponse.getItem().getTitle()] = itemResponse.getResponse();
      });
      const time = response.getTimestamp();
      return {
        responseId: response.getId(),
        timestamp: time && time.toISOString ? time.toISOString() : String(time || ''),
        answers: answers
      };
    });
}

// ------------------------------------------------------------
// 書き込み（全て安全ロック付き）
// ------------------------------------------------------------

/** 設定シートの項目の値を書き込む（行がなければ末尾に追加） */
function gasWriteSettingValue_(ss, label, value) {
  assertGASWriteEnabled_('gasWriteSettingValue_');
  const sheet = ss.getSheetByName(SHEET_NAMES.SETTINGS);
  if (!sheet) throw new Error('「設定」シートがありません。初期設定を実行してください。');
  const values = sheet.getDataRange().getValues();
  for (let r = 1; r < values.length; r++) {
    if (String(values[r][0]).trim() === label) {
      sheet.getRange(r + 1, 2).setValue(value);
      return;
    }
  }
  const def = SETTING_ROWS.find(function(row) { return row.label === label; });
  sheet.appendRow([label, value, def ? def.note : '']);
}

/**
 * 応募用のGoogleフォームを作成し、設定「応募フォームID」に登録する
 * 質問：氏名（必須）／メールアドレス（必須・形式チェック）／応募職種（案件マスターの有効な案件から選択）
 */
function gasCreateApplicationForm() {
  assertGASWriteEnabled_('gasCreateApplicationForm');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const loaded = loadStoreFromSpreadsheet_(ss);
  if (loaded.settings.formId) {
    throw new Error('応募フォームは作成済みです（設定「応募フォームID」）。作り直す場合は値を消してから実行してください。');
  }
  const choices = buildFormJobChoices_(loaded.jobMaster);
  if (choices.length === 0) {
    throw new Error('案件マスターに有効な案件がありません。案件を登録してから実行してください。');
  }

  const form = FormApp.create(APPLICATION_FORM.TITLE + '（' + ss.getName() + '）');
  form.setDescription('ご応募の際は、以下の項目を入力してください。');
  form.setAllowResponseEdits(false);
  form.setConfirmationMessage('ご応募ありがとうございます。内容を確認のうえ、ご連絡いたします。');
  form.addTextItem().setTitle(APPLICATION_FORM.Q_NAME).setRequired(true);
  form.addTextItem()
    .setTitle(APPLICATION_FORM.Q_EMAIL)
    .setRequired(true)
    .setValidation(FormApp.createTextValidation()
      .setHelpText('メールアドレスの形式で入力してください')
      .requireTextIsEmail()
      .build());
  form.addListItem().setTitle(APPLICATION_FORM.Q_JOB).setChoiceValues(choices).setRequired(true);

  gasWriteSettingValue_(ss, '応募フォームID', form.getId());
  return {
    formId: form.getId(),
    publishedUrl: form.getPublishedUrl(),
    editUrl: form.getEditUrl(),
    choices: choices
  };
}

/** 案件マスターの変更を、応募フォームの職種の選択肢に反映する */
function gasSyncFormJobChoices() {
  assertGASWriteEnabled_('gasSyncFormJobChoices');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const loaded = loadStoreFromSpreadsheet_(ss);
  if (!loaded.settings.formId) throw new Error('応募フォームが未作成です。先に「Googleフォームを作成」を実行してください。');
  const choices = buildFormJobChoices_(loaded.jobMaster);
  if (choices.length === 0) throw new Error('案件マスターに有効な案件がありません。');

  const form = FormApp.openById(loaded.settings.formId);
  const item = form.getItems().find(function(i) { return i.getTitle() === APPLICATION_FORM.Q_JOB; });
  if (!item) throw new Error('フォームに「' + APPLICATION_FORM.Q_JOB + '」の質問がありません。');
  item.asListItem().setChoiceValues(choices);
  return { choices: choices };
}

/** 必要なシートを作成し、見出しと設定の既定値を入れる（既存シートは変更しない） */
function gasSetupApplicantSheets() {
  assertGASWriteEnabled_('gasSetupApplicantSheets');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const layout = buildInitialSheetLayout_();
  const created = [];

  Object.keys(layout).forEach(function(name) {
    if (ss.getSheetByName(name)) return;
    const sheet = ss.insertSheet(name);
    const rows = layout[name];
    sheet.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
    sheet.setFrozenRows(1);

    // 操作列をプルダウンにする
    const operations = STAFF_OPERATIONS_BY_SHEET[name];
    if (operations) {
      const column = sheetHeaders_(name).indexOf('操作') + 1;
      const rule = SpreadsheetApp.newDataValidation()
        .requireValueInList(operations, true)
        .setAllowInvalid(false)
        .build();
      sheet.getRange(2, column, sheet.getMaxRows() - 1, 1).setDataValidation(rule);
    }
    created.push(name);
  });

  console.log('作成したシート：' + (created.length ? created.join('、') : 'なし'));
  return created;
}

/**
 * storeToTables_() の結果をシートへ書き込む
 * replace：2行目以降を消してから書き込む／append：最終行の下に追記
 */
function gasWriteTables_(ss, plan) {
  assertGASWriteEnabled_('gasWriteTables_');

  Object.keys(plan.replace).forEach(function(name) {
    const sheet = ss.getSheetByName(name);
    if (!sheet) throw new Error('「' + name + '」シートがありません');

    const width = SHEET_SCHEMAS[name].length;
    const lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      sheet.getRange(2, 1, lastRow - 1, width).clearContent();
    }
    const rows = plan.replace[name];
    if (rows.length > 0) {
      sheet.getRange(2, 1, rows.length, width).setValues(rows);
    }
  });

  Object.keys(plan.append).forEach(function(name) {
    const rows = plan.append[name];
    if (rows.length === 0) return;
    const sheet = ss.getSheetByName(name);
    if (!sheet) throw new Error('「' + name + '」シートがありません');
    sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, SHEET_SCHEMAS[name].length).setValues(rows);
  });

  SpreadsheetApp.flush();
}

/**
 * store をシートへ保存する。担当者が入力中の値は保存直前に読み直して引き継ぐ。
 * @param {object[]} [results] 担当者操作の結果（成功した行の操作列を消し、結果を表示する）
 */
function saveStoreToSpreadsheet_(ss, store, results) {
  assertGASWriteEnabled_('saveStoreToSpreadsheet_');
  // 内容が変わったシートだけを書き込む（変更がなければ何も書かない）
  const plan = filterUnchangedTables_(storeToTables_(store, gasReadInputSheets_(ss), results), store);
  if (!isEmptyPlan_(plan)) gasWriteTables_(ss, plan);
  markStorePersisted_(store, plan);
}

/**
 * 表示用ラベルの付け外し（planThreadLabels_() の結果）
 * スレッドごとに独立して処理し、失敗しても他のスレッドの処理を続ける。
 * ラベルがなければ作成する。管理対象外のラベルには触れない。
 */
function gasApplyThreadLabels_(plan) {
  assertGASWriteEnabled_('gasApplyThreadLabels_');
  const cache = {};
  const result = { applied: 0, failed: [] };

  // 名前付きの内部関数にすると静的検査で本体の範囲を誤認するため、関数式にしている
  const getLabel = function(name) {
    if (!cache[name]) {
      cache[name] = GmailApp.getUserLabelByName(name) || GmailApp.createLabel(name);
    }
    return cache[name];
  };

  plan.forEach(function(item) {
    try {
      const thread = GmailApp.getThreadById(item.threadId);
      if (!thread) throw new Error('スレッドが見つかりません');
      item.add.forEach(function(name) { thread.addLabel(getLabel(name)); });
      item.remove.forEach(function(name) { thread.removeLabel(getLabel(name)); });
      result.applied++;
    } catch (e) {
      result.failed.push({ threadId: item.threadId, error: String(e && e.message || e) });
    }
  });
  return result;
}

function gasCreateDraft_(to, subject, body, options) {
  // 宛先を渡す（検証用ロックはテスト送信先以外を拒否する。本番のロックは常に停止）
  assertGASWriteEnabled_('gasCreateDraft_', { to: to });
  const draft = GmailApp.createDraft(to, subject, body, options || {});
  return { id: draft.getId() };
}

function gasSendEmail_(to, subject, body, options) {
  assertGASWriteEnabled_('gasSendEmail_', { to: to });
  GmailApp.sendEmail(to, subject, body, options || {});
  return { id: '' };
}

/**
 * dispatchReplies_() に渡す mailer を作る
 * 自動送信は、設定が「自動送信」かつ「自動送信の確認」が有効な場合のみ許可する。
 */
function createGasMailer_(settings) {
  assertGASWriteEnabled_('createGasMailer_');
  const allowSend = settings.replyMode === REPLY_MODE.SEND && settings.autoSendConfirmed === true;

  return {
    createDraft: function(to, subject, body, options) {
      return gasCreateDraft_(to, subject, body, options);
    },
    sendEmail: function(to, subject, body, options) {
      if (!allowSend) {
        throw new Error('自動送信は許可されていません（返信モード・自動送信の確認を確認してください）');
      }
      return gasSendEmail_(to, subject, body, options);
    }
  };
}

// ---------------- ApplicantMain.gs ----------------
/**
 * 実行エントリ（GASのメニュー・トリガーから呼ぶ関数）
 *
 *   読み取りのみ（シート変更・下書き作成・送信・ラベル付けをしない）
 *     runApplicantIntakeDryRun()   … 取り込みと返信の計画を表示
 *     runStaffOperationsDryRun()   … 担当者操作の結果を事前に表示
 *
 *   書き込みあり（安全ロックにより現在は実行不可）
 *     runApplicantIntake()         … 取り込み → 保存 → 返信 → 表示用ラベル
 *     runStaffOperations()         … 担当者操作 → 保存
 *
 * トリガーの作成関数は用意していない（本番トリガーは手動で設定する方針）。
 * 本ファイルはGoogle Apps Script上では未実行・未検証です。
 */

const INTAKE_MAX_THREADS = 50;
const INTAKE_LOCK_TIMEOUT_MS = 30000;

// ------------------------------------------------------------
// ドライラン（読み取りのみ）
// ------------------------------------------------------------

/**
 * 実際のシートとGmailを読み取り、処理した場合の結果を表示する。
 * シートが未作成でも動作する（空のデータとして扱う）。
 */
function runApplicantIntakeDryRun() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const loaded = loadStoreFromSpreadsheet_(ss, { allowMissing: true });
  const formItems = loaded.settings.formId
    ? formResponsesToIntakeItems_(gasFetchFormResponses_(loaded.settings.formId))
    : [];
  const report = simulateApplicantIntake_(
    loaded,
    gasFetchMails_(loaded.settings.gmailQuery, INTAKE_MAX_THREADS),
    formItems
  );
  report.lines = logIntakeReport_(report, true);
  return report;
}

/** 担当者操作を実行した場合の結果を表示する（シートは変更しない） */
function runStaffOperationsDryRun() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const loaded = loadStoreFromSpreadsheet_(ss);
  const results = applyStaffOperations_(loaded.store, loaded.staffInputs, { actor: gasGetActor_() });
  const lines = ['=== 担当者操作（ドライラン：変更なし） ==='].concat(summarizeStaffResults_(results));
  lines.forEach(function(line) { console.log(line); });
  return { results: results, lines: lines };
}

/**
 * メモリ上だけで取り込み・返信計画・ラベル計画を行う（ドライランとテストで共用）
 * @param {object} loaded tablesToStore_() の結果
 * @param {object[]} mails MailDTO
 */
function simulateApplicantIntake_(loaded, mails, formItems) {
  const store = loaded.store;
  const intake = processIncomingMails_(store, mails.concat(formItems || []), { jobMaster: loaded.jobMaster });
  const queued = enqueueReplies_(store, loaded.settings);
  return {
    settings: {
      replyMode: loaded.settings.replyMode,
      testRecipient: loaded.settings.testRecipient,
      maxPerRun: loaded.settings.maxPerRun,
      labelEnabled: loaded.settings.labelEnabled,
      warnings: loaded.settings.warnings
    },
    intake: intake,
    queued: queued,
    plannedReplies: planReplyDispatch_(store, loaded.settings),
    plannedLabels: planThreadLabels_(store, mails, loaded.settings),
    pendingReviews: getPendingReviews_(store).length,
    store: store
  };
}

function logIntakeReport_(report, isDryRun) {
  const lines = [];
  lines.push('=== 応募メール取り込み' + (isDryRun ? '（ドライラン：変更なし）' : '') + ' ===');
  lines.push('返信モード：' + report.settings.replyMode +
    (report.settings.testRecipient ? '（テスト送信先：' + report.settings.testRecipient + '）' : ''));
  report.settings.warnings.forEach(function(w) { lines.push('設定の注意：' + w); });
  lines.push('読み込んだメール：' + report.intake.fetched + '件（取り込み済みのため対象外：' + report.intake.skipped + '件）');
  lines.push('登録：' + report.intake.registered + '件（返信対象：' + report.intake.replyReady +
    '件／確認待ち：' + report.intake.review + '件）');
  lines.push('取り込みエラー：' + report.intake.errors + '件');
  lines.push('返信管理への登録：' + report.queued.queued + '件');
  report.queued.skipped.forEach(function(s) {
    lines.push('  返信登録を見送り：' + s.applicationId + '（' + s.reason + '）');
  });
  lines.push((isDryRun ? '実行した場合の' : '') + report.settings.replyMode + '：' + report.plannedReplies.length + '件');
  report.plannedReplies.forEach(function(p) {
    lines.push('  ' + p.outboxId + ' → ' + p.to + ' ／ ' + p.subject);
  });
  lines.push('表示用ラベルの変更：' + report.plannedLabels.length + 'スレッド' +
    (report.settings.labelEnabled ? '' : '（ラベル無効）'));
  report.plannedLabels.forEach(function(p) {
    lines.push('  ' + p.threadId +
      (p.add.length ? ' ＋' + p.add.join('、') : '') +
      (p.remove.length ? ' －' + p.remove.join('、') : ''));
  });
  lines.push('担当者の確認待ち：' + report.pendingReviews + '件');
  lines.forEach(function(line) { console.log(line); });
  return lines;
}

// ------------------------------------------------------------
// 処理の流れ（入出力を差し替え可能。GASでもローカルの統合テストでも同じコードを使う）
// ------------------------------------------------------------

/**
 * 取り込み → 保存 → 返信（下書き作成／自動送信）→ 表示用ラベル
 * ラベルは保存が成功した後に付ける。ラベル付けの失敗は記録だけ行い、取り込み結果には影響させない。
 *
 * @param {object} io
 *   load()                 → tablesToStore_() の結果
 *   save(store, results)   → 保存
 *   fetchMails(settings, store) → MailDTO[]（取り込み済みのメールは本文なし）
 *   fetchFormResponses(settings, store) → フォームの回答[]（省略可。設定「応募フォームID」が空なら呼ばない）
 *   createMailer(settings) → { createDraft, sendEmail }
 *   applyLabels(plan)      → { applied, failed }
 *   now()                  → 現在時刻（ミリ秒）。省略時は Date.now
 *
 * 実行時間の上限（設定「1回の実行時間の上限（秒）」）が近づいたら、取り込み・返信を途中で打ち切る。
 * 処理済みの判定はシートで行うため、残りは次回の実行でそのまま続きから処理される。
 */
function runIntakeWorkflow_(io) {
  const now = typeof io.now === 'function' ? io.now : function() { return Date.now(); };
  const startedAt = now();
  const loaded = io.load();
  const store = loaded.store;
  const budgetMs = loaded.settings.timeBudgetSec * 1000;
  // 打ち切りの判定：取り込みは上限の6割、返信は上限の9割まで（保存の時間を残す）
  const stopAt = function(ratio) {
    return function() { return now() - startedAt >= budgetMs * ratio; };
  };

  const mails = io.fetchMails(loaded.settings, store);
  const formItems = loaded.settings.formId && typeof io.fetchFormResponses === 'function'
    ? formResponsesToIntakeItems_(io.fetchFormResponses(loaded.settings, store))
    : [];

  // Gmailとフォームの応募をまとめて、受付日時の古い順に処理する
  const intake = processIncomingMails_(store, mails.concat(formItems), {
    jobMaster: loaded.jobMaster,
    shouldStop: stopAt(0.6)
  });
  const queued = enqueueReplies_(store, loaded.settings);
  io.save(store);

  const dispatch = dispatchReplies_(
    store,
    loaded.settings,
    io.createMailer(loaded.settings),
    function(current) { io.save(current); },
    { shouldStop: stopAt(0.9) }
  );

  // ラベルは目印のため、時間が足りなければ次回に回す（次回の実行で差分から付け直される）
  const labelPlan = stopAt(0.95)() ? [] : planThreadLabels_(store, mails, loaded.settings);
  let labels = { applied: 0, failed: [], skipped: labelPlan.length === 0 && stopAt(0.95)() };
  if (labelPlan.length > 0) {
    try {
      labels = io.applyLabels(labelPlan);
    } catch (e) {
      labels = { applied: 0, failed: [{ threadId: '全体', error: String(e && e.message || e) }] };
    }
    recordLabelResult_(store, labelPlan, labels);
    io.save(store);
  }

  return { intake: intake, queued: queued, dispatch: dispatch, labelPlan: labelPlan, labels: labels };
}

/** 担当者操作 → 保存 */
function runStaffWorkflow_(io, actor) {
  const loaded = io.load();
  const results = applyStaffOperations_(loaded.store, loaded.staffInputs, { actor: actor });
  io.save(loaded.store, results);
  return { results: results, lines: summarizeStaffResults_(results) };
}

/** runIntakeWorkflow_() の結果を、担当者が読める行にまとめる（ログ・メニューのダイアログ用） */
function formatIntakeRunLines_(result) {
  const intake = result.intake;
  const d = result.dispatch;
  const lines = [
    '取り込み：登録' + intake.registered + '件（うち確認待ち' + intake.review + '件）／取り込みエラー' +
      intake.errors + '件／取り込み済みのため対象外' + intake.skipped + '件',
    '返信管理への登録：' + result.queued.queued + '件',
    '返信（' + d.mode + '）：下書き' + d.drafted + '件／送信' + d.sent + '件／要確認' + d.unknown + '件'
  ];
  if (intake.deferred > 0) lines.push('実行時間の上限が近いため次回に回したメール：' + intake.deferred + '件');
  if (d.recovered > 0) lines.push('前回の処理が未完了のため要確認にした返信：' + d.recovered + '件');
  if (d.stoppedReason) lines.push('返信の中止理由：' + d.stoppedReason);
  lines.push('表示用ラベル：' + result.labels.applied + '件' +
    (result.labels.failed.length ? '（失敗' + result.labels.failed.length + '件）' : ''));
  return lines;
}

// ------------------------------------------------------------
// 本処理（GAS用。安全ロック付き）
// ------------------------------------------------------------

/** GAS用の入出力（シート・Gmail）。作成時点で安全ロックを確認する */
function createGasWorkflowIo_(ss) {
  assertGASWriteEnabled_('createGasWorkflowIo_');
  return {
    load: function() { return loadStoreFromSpreadsheet_(ss); },
    save: function(store, results) { saveStoreToSpreadsheet_(ss, store, results); },
    fetchMails: function(settings, store) {
      return gasFetchMails_(settings.gmailQuery, INTAKE_MAX_THREADS, function(id) {
        return isMessageAlreadyHandled_(store, normalizeIdentifier_(id));
      });
    },
    fetchFormResponses: function(settings, store) {
      return gasFetchFormResponses_(settings.formId, function(messageId) {
        return isMessageAlreadyHandled_(store, messageId);
      });
    },
    now: function() { return Date.now(); },
    createMailer: function(settings) { return createGasMailer_(settings); },
    applyLabels: function(plan) { return gasApplyThreadLabels_(plan); }
  };
}

function runApplicantIntake() {
  assertGASWriteEnabled_('runApplicantIntake');
  const lock = LockService.getScriptLock();

  if (!lock.tryLock(INTAKE_LOCK_TIMEOUT_MS)) {
    console.log('別の処理が実行中のため終了します');
    return null;
  }

  try {
    const result = runIntakeWorkflow_(createGasWorkflowIo_(SpreadsheetApp.getActiveSpreadsheet()));
    result.lines = formatIntakeRunLines_(result);
    result.lines.forEach(function(line) { console.log(line); });
    return result;
  } finally {
    lock.releaseLock();
  }
}

/**
 * 承認された応募は「送信待ち」になり、返信管理への登録と下書き作成は次回の runApplicantIntake() で行う。
 */
function runStaffOperations() {
  assertGASWriteEnabled_('runStaffOperations');
  const lock = LockService.getScriptLock();

  if (!lock.tryLock(INTAKE_LOCK_TIMEOUT_MS)) {
    console.log('別の処理が実行中のため終了します');
    return null;
  }

  try {
    const result = runStaffWorkflow_(
      createGasWorkflowIo_(SpreadsheetApp.getActiveSpreadsheet()),
      gasGetActor_()
    );
    result.lines.forEach(function(line) { console.log(line); });
    return result;
  } finally {
    lock.releaseLock();
  }
}

// ---------------- ApplicantMenu.gs ----------------
/**
 * スプレッドシートのカスタムメニュー
 *
 * onOpen はスプレッドシートを開いたときに自動で実行され、メニューを追加するだけ（データは変更しない）。
 * 書き込みを伴う項目は安全ロックにより現在は実行できず、ロックのメッセージが表示される。
 * 本ファイルはGoogle Apps Script上では未実行・未検証です。
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('応募者管理')
    .addItem('取り込みのドライラン（変更なし）', 'menuIntakeDryRun')
    .addItem('担当者操作のドライラン（変更なし）', 'menuStaffOperationsDryRun')
    .addSeparator()
    .addItem('担当者操作を実行', 'menuRunStaffOperations')
    .addItem('取り込み・返信を実行', 'menuRunIntake')
    .addSeparator()
    .addItem('初期設定（シート作成）', 'menuSetupSheets')
    .addItem('Googleフォームを作成', 'menuCreateApplicationForm')
    .addItem('応募フォームの職種を更新', 'menuSyncFormJobChoices')
    .addToUi();
}

/** メニューから呼んだ処理の結果・エラーをダイアログで表示する */
function runMenuAction_(title, fn) {
  const ui = SpreadsheetApp.getUi();
  try {
    const result = fn();
    const lines = result && result.lines ? result.lines : ['完了しました'];
    ui.alert(title, lines.slice(0, 30).join('\n'), ui.ButtonSet.OK);
    return result;
  } catch (e) {
    ui.alert(title, '実行できませんでした：\n' + (e && e.message ? e.message : e), ui.ButtonSet.OK);
    return null;
  }
}

function menuIntakeDryRun() {
  return runMenuAction_('取り込みのドライラン', runApplicantIntakeDryRun);
}

function menuStaffOperationsDryRun() {
  return runMenuAction_('担当者操作のドライラン', runStaffOperationsDryRun);
}

function menuRunStaffOperations() {
  return runMenuAction_('担当者操作', runStaffOperations);
}

function menuRunIntake() {
  return runMenuAction_('取り込み・返信', function() {
    const result = runApplicantIntake();
    return result ? result : { lines: ['別の処理が実行中のため終了しました。しばらくしてから実行してください。'] };
  });
}

function menuSetupSheets() {
  return runMenuAction_('初期設定', function() {
    const created = gasSetupApplicantSheets();
    return { lines: ['作成したシート：' + (created.length ? created.join('、') : 'なし')] };
  });
}

function menuCreateApplicationForm() {
  return runMenuAction_('Googleフォームを作成', function() {
    const result = gasCreateApplicationForm();
    return { lines: [
      '応募フォームを作成しました。',
      '回答用URL：' + result.publishedUrl,
      '編集用URL：' + result.editUrl,
      '職種の選択肢：' + result.choices.join('、')
    ] };
  });
}

function menuSyncFormJobChoices() {
  return runMenuAction_('応募フォームの職種を更新', function() {
    const result = gasSyncFormJobChoices();
    return { lines: ['職種の選択肢を更新しました：' + result.choices.join('、')] };
  });
}

// ---------------- verification/VerificationSafetyLock.js ----------------
/**
 * 【検証用プロジェクト専用】条件付き安全ロック
 *
 * 本番用プロジェクトには絶対に配置しないこと。本番の安全ロック（コード.gs の
 * assertGASWriteEnabled_：常に停止）はそのまま残す。誤って .gs として一括アップロード
 * されないよう、拡張子を .js にして verification/ に置いている。
 * 検証用バンドル（dist/）にのみ含める。
 *
 * 書き込みを許可する条件（全てを満たす場合のみ。1つでも欠ければ停止）
 *   1. 実行中のスプレッドシートが、スクリプトプロパティ VERIFY_SPREADSHEET_ID と一致する
 *   2. スクリプトプロパティ VERIFY_WRITE_UNTIL（ISO日時）が未来で、24時間以内である
 *   3. 下書き作成・送信は、宛先がスクリプトプロパティ VERIFY_TEST_RECIPIENT と一致する
 *
 * スクリプトプロパティは、担当者がGASエディタの「プロジェクトの設定」から手で設定する
 * （このコードからは書き込まない）。期限を過ぎると自動的に停止に戻る。
 */

const VERIFICATION_MAX_HOURS = 24;
const VERIFICATION_RECIPIENT_FUNCTIONS = Object.freeze(['gasCreateDraft_', 'gasSendEmail_']);

/**
 * 許可の判定（純粋関数）。許可なら空文字、停止なら理由を返す。
 * @param {object} input { registeredId, activeId, untilText, nowMs, testRecipient, functionName, to }
 */
function evaluateVerificationLock_(input) {
  const registeredId = String(input.registeredId || '').trim();
  const activeId = String(input.activeId || '').trim();

  if (!registeredId) return '検証用スプレッドシートIDが未設定';
  if (!activeId || activeId !== registeredId) return '検証用スプレッドシートではない';

  const until = Date.parse(String(input.untilText || '').trim());
  if (isNaN(until)) return '書き込み許可の期限が未設定または不正';
  if (input.nowMs >= until) return '書き込み許可の期限切れ';
  if (until - input.nowMs > VERIFICATION_MAX_HOURS * 3600 * 1000) {
    return '書き込み許可の期限が長すぎる（' + VERIFICATION_MAX_HOURS + '時間以内にすること）';
  }

  if (VERIFICATION_RECIPIENT_FUNCTIONS.indexOf(input.functionName) !== -1) {
    const recipient = String(input.testRecipient || '').trim().toLowerCase();
    const to = String(input.to || '').trim().toLowerCase();
    if (!recipient) return 'テスト送信先が未設定';
    if (to !== recipient) return 'テスト送信先以外への下書き・送信';
  }

  return '';
}

/**
 * 検証用プロジェクトの安全ロック（本番の assertGASWriteEnabled_ と同じ名前で置き換える）
 * @param {string} functionName 呼び出し元
 * @param {object} [context] { to } 下書き作成・送信の宛先
 */
function assertGASWriteEnabled_(functionName, context) {
  let reason = '';
  try {
    const props = PropertiesService.getScriptProperties();
    const active = SpreadsheetApp.getActiveSpreadsheet();
    reason = evaluateVerificationLock_({
      registeredId: props.getProperty('VERIFY_SPREADSHEET_ID'),
      activeId: active ? active.getId() : '',
      untilText: props.getProperty('VERIFY_WRITE_UNTIL'),
      nowMs: Date.now(),
      testRecipient: props.getProperty('VERIFY_TEST_RECIPIENT'),
      functionName: functionName,
      to: context && context.to
    });
  } catch (e) {
    reason = '判定できない（' + (e && e.message) + '）';
  }

  if (reason) {
    throw new Error(
      '安全ロック：' + functionName + ' は無効化されています（' + reason + '）。' +
      'シート変更・メール送信は行いません。'
    );
  }
}

/** 現在のロック状態を表示する（読み取りのみ） */
function showVerificationLockStatus() {
  const props = PropertiesService.getScriptProperties();
  const active = SpreadsheetApp.getActiveSpreadsheet();
  const reason = evaluateVerificationLock_({
    registeredId: props.getProperty('VERIFY_SPREADSHEET_ID'),
    activeId: active ? active.getId() : '',
    untilText: props.getProperty('VERIFY_WRITE_UNTIL'),
    nowMs: Date.now(),
    testRecipient: props.getProperty('VERIFY_TEST_RECIPIENT'),
    functionName: 'showVerificationLockStatus'
  });
  const lines = [
    '実行中のスプレッドシートID：' + (active ? active.getId() : '（なし）'),
    '登録済みの検証用ID：' + (props.getProperty('VERIFY_SPREADSHEET_ID') || '（未設定）'),
    '書き込み許可の期限：' + (props.getProperty('VERIFY_WRITE_UNTIL') || '（未設定）'),
    'テスト送信先：' + (props.getProperty('VERIFY_TEST_RECIPIENT') || '（未設定）'),
    '判定：' + (reason ? '停止中（' + reason + '）' : '書き込み許可中')
  ];
  lines.forEach(function(line) { console.log(line); });
  return { allowed: !reason, reason: reason, lines: lines };
}
