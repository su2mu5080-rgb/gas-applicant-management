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
/** プログラムの版（GASに貼り付けた版が最新か確認するため、メニューの実行結果に表示する） */
const APP_VERSION = '2026-11-26.7（メニューの使い方）';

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
  RESOLVED: '解決済み',
  DISMISSED: '対象外' // 応募ではないメール（営業メールなど）。再取り込みしない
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
  INTAKE_DISMISS: '対象外にする',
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
  INTAKE_RETRY: '再取り込み許可',
  INTAKE_DISMISS: '対象外にする'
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
      return { jobId: bodyJobId, source: '本文（募集案件が未登録）', warning: '' };
    }
    const found = master.find(function(row) {
      return normalizeIdentifier_(row.jobId) === bodyJobId;
    });
    if (found) return { jobId: bodyJobId, source: '本文', warning: '' };
    return {
      jobId: '',
      source: '',
      warning: '本文の案件ID「' + bodyJobId + '」は「募集案件」シートにないか無効です'
    };
  }

  if (master.length === 0) {
    return { jobId: '', source: '', warning: '案件IDを特定できません（募集案件が未登録）' };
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
  noticeRecipient: '',
  noticeHour: 9,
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

  const notice = normalizeEmail_(input.noticeRecipient);
  if (notice) {
    if (isValidEmail_(notice)) settings.noticeRecipient = notice;
    else warnings.push('要対応の通知先の形式が不正なため通知しません');
  }
  if (input.noticeHour !== undefined && String(input.noticeHour).trim() !== '') {
    const hour = parseInt(nfkc_(input.noticeHour), 10);
    if (isNaN(hour) || hour < 0 || hour > 23) warnings.push('通知の時刻は0〜23で入力してください（既定の9時を使います）');
    else settings.noticeHour = hour;
  }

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
 * シートの種類（左からこの順に並べる）
 *   顧客が見る（毎回作り直す）：はじめに／要対応／応募者一覧／困ったとき
 *   顧客が編集する　　　　　　：募集案件／設定（システムは書き込まない）
 *   記録（追記のみ）　　　　　：操作履歴
 *   システム用（非表示）　　　：システム_応募者／システム_応募履歴／システム_保留中の応募／
 *                              システム_返信／システム_取り込みエラー（全件書き換え）
 *
 * 担当者の操作列（input: true）は「要対応」シートの右端にだけある。
 * 書き換え時は対象IDごとに引き継ぎ、操作が成功した行だけ入力を消して処理結果を表示する。
 */

const SHEET_NAMES = Object.freeze({
  HOME: 'はじめに',
  TROUBLESHOOTING: '困ったとき',
  REVIEW_VIEW: '要対応',
  APPLICANT_LIST: '応募者一覧',
  JOBS: '募集案件',
  SETTINGS: '設定',
  AUDIT: '操作履歴',
  APPLICANTS: 'システム_応募者',
  APPLICATIONS: 'システム_応募履歴',
  REVIEW: 'システム_保留中の応募',
  OUTBOX: 'システム_返信',
  INTAKE_ERRORS: 'システム_取り込みエラー'
});

/** 旧シート名 → 新シート名（既存のスプレッドシートの移行用） */
const LEGACY_SHEET_NAMES = Object.freeze({
  '応募者マスター': 'システム_応募者',
  '応募履歴': 'システム_応募履歴',
  '確認待ちキュー': 'システム_保留中の応募',
  '返信管理': 'システム_返信',
  '取り込みエラー': 'システム_取り込みエラー',
  '案件マスター': '募集案件'
});

const INPUT_COLUMNS_REVIEW = [
  { header: '操作', key: 'inputAction', input: true },
  { header: '紐付け先応募者ID', key: 'inputApplicantId', input: true },
  { header: '入力案件ID', key: 'inputJobId', input: true },
  { header: '操作理由', key: 'inputReason', input: true },
  { header: '処理結果', key: 'inputResult', input: true, result: true }
];

/**
 * 列定義
 *   type: string（既定）| number | bool | json
 *   input: true … 担当者の操作列（store には保存しない）
 */
const SHEET_SCHEMAS = Object.freeze({
  'はじめに': [
    { header: '項目', key: 'label' },
    { header: '内容', key: 'value' }
  ],
  '困ったとき': [
    { header: '分類', key: 'category' },
    { header: '困っていること（表示されるメッセージ）', key: 'symptom' },
    { header: '考えられる原因', key: 'cause' },
    { header: '対処方法', key: 'action' }
  ],
  '要対応': [
    { header: '対象ID', key: 'targetId' },
    { header: '種類', key: 'kind' },
    { header: '受付日時', key: 'receivedAt' },
    { header: '氏名', key: 'name' },
    { header: 'メールアドレス', key: 'email' },
    { header: '応募職種', key: 'job' },
    { header: '募集案件ID', key: 'jobId' },
    { header: '内容', key: 'detail' },
    { header: '同じメールの応募者ID', key: 'candidateIds' },
    { header: '確認待ちの重複（承認前に片方を却下）', key: 'duplicateIds', formerHeaders: ['重複の疑い'] },
    { header: '選べる操作', key: 'allowedActions' }
  ].concat(INPUT_COLUMNS_REVIEW),
  '応募者一覧': [
    { header: '受付日時', key: 'receivedAt' },
    { header: '氏名', key: 'name' },
    { header: 'メールアドレス', key: 'email' },
    { header: '応募職種', key: 'job' },
    { header: '募集案件ID', key: 'jobId' },
    { header: '受付窓口', key: 'channel' },
    { header: '状況', key: 'status' },
    { header: '返信', key: 'reply' },
    { header: '応募者ID', key: 'applicantId' },
    { header: '管理番号', key: 'recordId' },
    { header: '元のメール', key: 'mailLink', type: 'gmailLink' }
  ],
  'システム_応募者': [
    { header: '応募者ID', key: 'applicantId' },
    { header: '氏名', key: 'name' },
    { header: 'メールアドレス', key: 'email' }
  ],
  'システム_応募履歴': [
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
  'システム_保留中の応募': [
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
  'システム_返信': [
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
  ],
  'システム_取り込みエラー': [
    { header: 'エラーID', key: 'errorId' },
    { header: 'メッセージID', key: 'messageId' },
    { header: '件名', key: 'subject' },
    { header: '受信日時', key: 'receivedAt' },
    { header: '記録日時', key: 'recordedAt' },
    { header: '理由', key: 'reason' },
    { header: '状態', key: 'status' }
  ],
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
  '募集案件': [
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
  { sheet: 'システム_応募者', field: 'applicants' },
  { sheet: 'システム_応募履歴', field: 'applications' },
  { sheet: 'システム_保留中の応募', field: 'reviewQueue' },
  { sheet: 'システム_返信', field: 'outbox' },
  { sheet: 'システム_取り込みエラー', field: 'intakeErrors' }
]);

/** 顧客向けの表示用シート（毎回作り直す）。build は ApplicantViews.gs */
const VIEW_TABLES = Object.freeze([
  { sheet: 'はじめに', build: 'buildHomeItems_' },
  { sheet: '要対応', build: 'buildTodoItems_', idKey: 'targetId', inputs: true },
  { sheet: '応募者一覧', build: 'buildApplicantListItems_' },
  { sheet: '困ったとき', build: 'buildTroubleshootingItems_' }
]);

/** 操作列があるシートと、行を特定する列 */
const INPUT_SHEETS = Object.freeze([
  { sheet: '要対応', idKey: 'targetId' }
]);

/** 「要対応」の種類ごとに選べる操作 */
const STAFF_OPERATIONS_BY_KIND = Object.freeze({
  '応募の確認': [
    STAFF_OPERATION.ASSIGN_JOB_ID,
    STAFF_OPERATION.HOLD,
    STAFF_OPERATION.REJECT,
    STAFF_OPERATION.APPROVE_LINK,
    STAFF_OPERATION.APPROVE_NEW,
    STAFF_OPERATION.APPROVE_NORMAL
  ],
  '返信の確認': [STAFF_OPERATION.REPLY_RETRY, STAFF_OPERATION.REPLY_CANCEL],
  '取り込みエラー': [STAFF_OPERATION.INTAKE_RETRY, STAFF_OPERATION.INTAKE_DISMISS]
});

/** 「要対応」の操作列のプルダウン（全ての種類の操作） */
const STAFF_OPERATION_CHOICES = Object.freeze(
  STAFF_OPERATIONS_BY_KIND['応募の確認']
    .concat(STAFF_OPERATIONS_BY_KIND['返信の確認'])
    .concat(STAFF_OPERATIONS_BY_KIND['取り込みエラー'])
);

/** シートの並び順（左から）と、非表示にするシート */
const SHEET_ORDER = Object.freeze([
  'はじめに', '要対応', '応募者一覧', '募集案件', '設定', '操作履歴', '困ったとき',
  'システム_応募者', 'システム_応募履歴', 'システム_保留中の応募', 'システム_返信', 'システム_取り込みエラー'
]);

function isSystemSheet_(name) {
  return String(name).indexOf('システム_') === 0;
}

/** 設定シートの項目 → 設定キー */
const SETTING_ROWS = Object.freeze([
  { label: '返信モード', key: 'replyMode', choices: ['下書き', '自動送信', '停止'], note: '下書き／自動送信／停止 のどれかを入力（既定：下書き）。例：下書き → Gmailの下書きに返信を作るだけで、送信は担当者が行う' },
  { label: '自動送信の確認', key: 'autoSendConfirmed', choices: ['確認済み'], note: '返信モードを「自動送信」にするときだけ「確認済み」と入力。空欄のままだと下書きになる（誤送信の防止）' },
  { label: '1回の最大処理件数', key: 'maxPerRun', note: '1回の実行で下書き・送信する上限（1〜100）。例：20' },
  { label: 'テスト送信先', key: 'testRecipient', note: '入力すると全ての返信がこのアドレス宛になる（応募者には届かない）。例：tantou@example.com。本番では空欄にする' },
  { label: '会社名', key: 'companyName', note: 'テンプレートの{{会社名}}に入る。例：株式会社サンプル' },
  { label: '署名', key: 'senderName', note: 'テンプレートの{{署名}}と差出人名に入る。例：採用担当 山田' },
  { label: 'Gmail検索条件', key: 'gmailQuery', note: '取り込むメールの検索条件（Gmailの検索欄と同じ書き方）。例：subject:"応募通知" newer_than:7d' },
  { label: '応募フォームID', key: 'formId', note: 'メニュー「Googleフォームを作成」で自動入力される。手入力は不要。空欄ならフォームは取り込まない' },
  { label: '表示用ラベル', key: 'labelEnabled', choices: ['する', 'しない'], note: 'する／しない（既定：する）。「する」にすると取り込んだメールにGmailのラベルが付く' },
  { label: 'ラベル名の接頭辞', key: 'labelPrefix', note: 'ラベル名の先頭。例：応募管理 → 「応募管理/取り込み済み」「応募管理/要対応」' },
  { label: '要対応の通知先', key: 'noticeRecipient', note: '入力すると「要対応」があるとき1日1回お知らせメールを送る。空欄なら通知しない。例：tantou@example.com' },
  { label: '通知の時刻（時）', key: 'noticeHour', choices: ['7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18'], note: 'この時刻以降の最初の定期実行で通知する（0〜23、既定：9）。例：9 → 9時台に通知' },
  { label: '1回の実行時間の上限（秒）', key: 'timeBudgetSec', note: '超えそうなら途中で止め、残りは次回に回す（60〜330、既定270）。通常は変更不要' },
  { label: '件名テンプレート', key: 'subjectTemplate', note: '返信メールの件名。使える項目：{{氏名}}{{応募職種}}{{会社名}}{{署名}}{{応募ID}}。例：【{{会社名}}】ご応募ありがとうございます（{{応募職種}}）' },
  { label: '本文テンプレート', key: 'bodyTemplate', note: '返信メールの本文。件名と同じ項目が使える。例：{{氏名}} 様（改行）この度は「{{応募職種}}」にご応募いただき…' }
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

/**
 * Gmailのメッセージを開くリンク（=HYPERLINK 式）。
 * 式に入れるのは英数字だけのメッセージIDに限る（メール由来の文字列で式を作らない＝数式インジェクション対策）。
 * フォームの回答などメッセージIDがないものは空欄。
 */
function gmailLinkFormula_(messageId) {
  const id = String(messageId || '');
  if (!/^[0-9a-f]{8,32}$/i.test(id)) return '';
  return '=HYPERLINK("https://mail.google.com/mail/#all/' + id + '","メールを開く")';
}

function valueToCell_(value, col) {
  const type = col.type || 'string';
  if (value === undefined || value === null) {
    return type === 'number' ? 0 : '';
  }
  if (type === 'json') return JSON.stringify(value);
  if (type === 'number') return Number(value) || 0;
  if (type === 'bool') return value === true;
  if (type === 'gmailLink') return gmailLinkFormula_(value);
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
  const schema = SHEET_SCHEMAS[sheetName];
  const same = expected.length === actual.length && expected.every(function(h, i) {
    const text = String(actual[i]).trim();
    // 表示用シートは、見出しの名前を変えた後も初期設定を実行するまでは以前の名前を受け付ける（列の位置は同じ）
    return h === text || (schema[i].formerHeaders || []).indexOf(text) !== -1;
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
  const settings = normalizeReplySettings_(rawSettings);
  store.displaySettings = { replyMode: settings.replyMode };

  // 読み込んだ時点のシートの内容を覚える（操作列は保存直前に読み直すため、ここでは読み込み時の値）
  const currentInputs = {};
  INPUT_SHEETS.forEach(function(def) { currentInputs[def.sheet] = tables ? tables[def.sheet] : null; });
  seedWrittenSnapshot_(store, currentInputs);

  return {
    store: store,
    settings: settings,
    jobMaster: jobMaster,
    staffInputs: staffInputs
  };
}

// ------------------------------------------------------------
// 保存：store → シート
// ------------------------------------------------------------

function formatOperationResult_(result, at) {
  return (result.success ? '完了：' : 'エラー：') + result.message + (at ? '（' + formatJst_(at) + '）' : '');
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
 * @param {object} [options] { views: false … 表示用シートを作らない（返信の途中の保存で使い、書き込みを減らす） }
 * @returns {{replace: object, append: object}}
 *   replace: { シート名: データ行（見出しを除く）}  … 全件書き換え
 *   append:  { シート名: データ行 }                 … 追記
 */
function storeToTables_(store, currentTables, results, options) {
  const current = currentTables || {};
  const withViews = !(options && options.views === false);
  const at = storeNow_(store);
  const replace = {};

  function plainRows(sheetName, items) {
    const schema = SHEET_SCHEMAS[sheetName];
    return items.map(function(item) {
      return schema.map(function(col) { return valueToCell_(item[col.key], col); });
    });
  }

  STORE_TABLES.forEach(function(def) {
    replace[def.sheet] = plainRows(def.sheet, store[def.field] || []);
  });

  // 顧客向けの表示用シート（要対応は操作列を引き継ぐ）
  const builders = {
    buildHomeItems_: buildHomeItems_,
    buildTodoItems_: buildTodoItems_,
    buildApplicantListItems_: buildApplicantListItems_,
    buildTroubleshootingItems_: buildTroubleshootingItems_
  };
  VIEW_TABLES.forEach(function(def) {
    if (!withViews) return;
    const items = builders[def.build](store);
    replace[def.sheet] = def.inputs
      ? buildRowsWithInputs_(def.sheet, def.idKey, items, current[def.sheet], results, at)
      : plainRows(def.sheet, items);
  });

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

// ---------------- ApplicantViews.gs ----------------
/**
 * 顧客向けの表示用シート（はじめに／要対応／応募者一覧）の内容を作る
 * ローカル検証専用・スプレッドシートへのアクセスなし（純粋関数のみ）
 *
 * 内部の状態値（「担当者確認待ち：氏名不一致」など）は変えずに、表示のときだけ平易な言葉に置き換える。
 * 表示用シートは毎回作り直す。内容が変わらなければ書き込まない（ApplicantSheetSchema.gs の差分保存）。
 */

/** 判定の理由を平易な言葉に */
const DISPLAY_REASON = Object.freeze({
  '担当者確認待ち：氏名不一致': '同じメールアドレスで氏名が違います',
  '担当者確認待ち：応募者ID競合': '同じメールアドレスの応募者が複数います',
  '担当者確認待ち：募集案件IDなし': '応募先の募集案件を特定できません',
  '担当者確認待ち：同一案件への再応募': '同じ案件への2回目以降の応募です'
});

/** 返信の状態を平易な言葉に */
const DISPLAY_REPLY = Object.freeze({
  '送信待ち': '返信待ち',
  '返信処理待ち': '返信待ち',
  '送信保留': '保留中（確認後に返信）',
  '送信対象外': '返信しない',
  '下書き作成済み': '下書き作成済み',
  '送信済み': '送信済み',
  '要確認': '要確認（結果不明）'
});

/** 「要対応」の種類 */
const TODO_KIND = Object.freeze({
  REVIEW: '応募の確認',
  REPLY: '返信の確認',
  INTAKE: '取り込みエラー'
});

/** ISO日時を日本時間の「2026/11/23 10:05」に（日本は夏時間がないため +9時間で固定） */
function formatJst_(value) {
  const time = Date.parse(String(value || ''));
  if (isNaN(time)) return '';
  const d = new Date(time + 9 * 3600 * 1000);
  const pad = function(n) { return String(n).padStart(2, '0'); };
  return d.getUTCFullYear() + '/' + pad(d.getUTCMonth() + 1) + '/' + pad(d.getUTCDate()) +
    ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
}

function displayChannel_(messageId) {
  return String(messageId || '').indexOf(APPLICATION_FORM.ID_PREFIX) === 0 ? '応募フォーム' : 'メール';
}

/** 応募の状況を平易な言葉に */
function displayApplicationStatus_(item) {
  if (item.reviewStatus === REVIEW_STATUS.PENDING) {
    return '要対応：' + (DISPLAY_REASON[item.decision] || '担当者の確認が必要です');
  }
  if (item.reviewStatus === REVIEW_STATUS.REJECTED) return '対象外（却下）';
  if (item.reviewStatus === REVIEW_STATUS.APPROVED) return '受付済み（担当者が承認）';
  return '受付済み';
}

function displayReplyStatus_(status) {
  return DISPLAY_REPLY[status] || String(status || '');
}

/**
 * 取り込み時の補足のうち、担当者の判断に役立つものだけを表示する
 * （「案件ID：本文」などの引き当て方法は内部向けのため出さない。理由と同じ内容の警告も重ねて出さない）
 */
function displayIntakeNote_(item) {
  return String(item.intakeNote || '').split('／')
    .map(function(part) { return part.trim(); })
    .filter(function(part) {
      if (!part || /^案件ID：/.test(part)) return false;
      if (item.decision === '担当者確認待ち：募集案件IDなし' && /^案件IDを特定できません/.test(part)) return false;
      return true;
    })
    .join('／');
}

/**
 * 同じメールアドレス・同じ募集案件IDの、これまでの応募（確認待ちを除く）
 * 「同じ案件への2回目以降の応募です」のとき、どの応募の再応募かを示す（例：前回の応募：E008（2026/11/22 17:52・受付済み））
 */
function describePreviousApplications_(store, item) {
  const email = normalizeEmail_(item.email);
  const jobId = normalizeIdentifier_(item.jobId);
  if (!email || !jobId) return '';
  const previous = store.applications.filter(function(a) {
    return a !== item &&
      a.reviewStatus !== REVIEW_STATUS.PENDING &&
      normalizeEmail_(a.email) === email &&
      normalizeIdentifier_(a.jobId) === jobId &&
      timeOf_(a.receivedAt) <= timeOf_(item.receivedAt);
  }).sort(function(a, b) { return timeOf_(b.receivedAt) - timeOf_(a.receivedAt); });
  if (previous.length === 0) return '';
  const shown = previous.slice(0, 3).map(function(a) {
    const status = displayApplicationStatus_(a).replace('（担当者が承認）', '');
    return a.applicationId + '（' + formatJst_(a.receivedAt) + '・' + status + '）';
  });
  // 再応募のときは「前回の応募」。氏名不一致などでは別人の可能性があるため、事実だけを示す
  const label = item.decision === '担当者確認待ち：同一案件への再応募' ? '前回の応募：' : '同じメール・同じ案件の応募：';
  return label + shown.join('、') + (previous.length > 3 ? ' ほか' + (previous.length - 3) + '件' : '');
}

/** 並べ替え用の時刻（読めない日時は先頭扱いの0）。ISO文字列のタイムゾーン表記の違いに左右されない */
function timeOf_(value) {
  const time = Date.parse(String(value || ''));
  return isNaN(time) ? 0 : time;
}

/** 対象IDから「要対応」の種類を判別する（S…＝返信、X…＝取り込みエラー、それ以外＝応募） */
function todoKindOfTarget_(targetId) {
  const id = String(targetId || '');
  if (/^S\d+$/.test(id)) return TODO_KIND.REPLY;
  if (/^X\d+$/.test(id)) return TODO_KIND.INTAKE;
  return TODO_KIND.REVIEW;
}

/** 「要対応」シートの行：応募の確認・返信の確認・取り込みエラーを1か所にまとめる（受付の古い順） */
function buildTodoItems_(store) {
  const items = [];
  const reviewOps = STAFF_OPERATIONS_BY_KIND[TODO_KIND.REVIEW].join('／');

  getPendingReviews_(store).forEach(function(item) {
    const isQueue = store.reviewQueue.indexOf(item) !== -1;
    const duplicates = findPendingDuplicateLocal_(store, item).matches.map(function(m) {
      return m.applicationId || m.reviewId;
    });
    const notes = [DISPLAY_REASON[item.decision] || '担当者の確認が必要です'];
    const previous = describePreviousApplications_(store, item);
    if (previous) notes.push(previous);
    const note = displayIntakeNote_(item);
    if (note) notes.push(note);
    if (item.reviewReason) notes.push('前回の理由：' + item.reviewReason);
    items.push({
      targetId: isQueue ? item.reviewId : item.applicationId,
      kind: TODO_KIND.REVIEW,
      receivedAt: formatJst_(item.receivedAt),
      sortKey: timeOf_(item.receivedAt),
      name: item.name,
      email: item.email,
      job: item.job,
      jobId: item.jobId,
      detail: notes.join('／'),
      candidateIds: findApplicantsByEmail_(store, item.email).map(function(p) { return p.applicantId; }).join('、'),
      duplicateIds: duplicates.join('、'),
      allowedActions: reviewOps
    });
  });

  (store.outbox || []).forEach(function(o) {
    if (o.status !== OUTBOX_STATUS.UNKNOWN) return;
    const application = findApplicationById_(store, o.applicationId) || {};
    items.push({
      targetId: o.outboxId,
      kind: TODO_KIND.REPLY,
      receivedAt: formatJst_(application.receivedAt),
      sortKey: timeOf_(application.receivedAt),
      name: application.name,
      email: o.to,
      job: application.job,
      jobId: application.jobId,
      detail: '返信が届いたか確認できません' + (o.error ? '：' + o.error : '') +
        '。Gmailの送信済み・下書きを確認してください',
      candidateIds: '',
      duplicateIds: '',
      allowedActions: STAFF_OPERATIONS_BY_KIND[TODO_KIND.REPLY].join('／')
    });
  });

  (store.intakeErrors || []).forEach(function(e) {
    if (e.status !== INTAKE_ERROR_STATUS.OPEN) return;
    items.push({
      targetId: e.errorId,
      kind: TODO_KIND.INTAKE,
      receivedAt: formatJst_(e.receivedAt),
      sortKey: timeOf_(e.receivedAt),
      name: '',
      email: '',
      job: '',
      jobId: '',
      detail: '応募を読み取れませんでした：' + e.reason + (e.subject ? '（件名：' + e.subject + '）' : ''),
      candidateIds: '',
      duplicateIds: '',
      allowedActions: STAFF_OPERATIONS_BY_KIND[TODO_KIND.INTAKE].join('／')
    });
  });

  return items
    .map(function(item, index) { return { item: item, index: index }; })
    .sort(function(a, b) {
      if (a.item.sortKey !== b.item.sortKey) return a.item.sortKey < b.item.sortKey ? -1 : 1;
      return a.index - b.index;
    })
    .map(function(entry) { return entry.item; });
}

/** 「応募者一覧」シートの行：全ての応募（確認待ちキューの応募を含む）を新しい順に */
function buildApplicantListItems_(store) {
  const rows = store.applications.map(function(a) {
    return {
      receivedAt: formatJst_(a.receivedAt),
      sortKey: timeOf_(a.receivedAt),
      name: a.name,
      email: a.email,
      job: a.job,
      jobId: a.jobId,
      channel: displayChannel_(a.messageId),
      status: displayApplicationStatus_(a),
      reply: displayReplyStatus_(a.replyStatus),
      applicantId: a.applicantId,
      recordId: a.applicationId,
      mailLink: displayChannel_(a.messageId) === 'メール' ? a.messageId : ''
    };
  }).concat(store.reviewQueue.map(function(r) {
    return {
      receivedAt: formatJst_(r.receivedAt),
      sortKey: timeOf_(r.receivedAt),
      name: r.name,
      email: r.email,
      job: r.job,
      jobId: r.jobId,
      channel: displayChannel_(r.messageId),
      status: displayApplicationStatus_(r),
      reply: displayReplyStatus_(r.replyStatus),
      applicantId: '（確認後に決定）',
      recordId: r.reviewId,
      mailLink: displayChannel_(r.messageId) === 'メール' ? r.messageId : ''
    };
  }));

  return rows
    .map(function(row, index) { return { row: row, index: index }; })
    .sort(function(a, b) {
      if (a.row.sortKey !== b.row.sortKey) return a.row.sortKey > b.row.sortKey ? -1 : 1;
      return a.index - b.index;
    })
    .map(function(entry) { return entry.row; });
}

/** 「はじめに」シートの行（件数の要約と使い方）。実行日時など毎回変わる値は入れない（変化がなければ書き込まないため） */
function buildHomeItems_(store) {
  const todo = buildTodoItems_(store);
  const count = function(kind) {
    return todo.filter(function(t) { return t.kind === kind; }).length;
  };
  const latest = store.applications.concat(store.reviewQueue).reduce(function(max, a) {
    return timeOf_(a.receivedAt) > timeOf_(max) ? a.receivedAt : max;
  }, '');
  const mode = store.displaySettings && store.displaySettings.replyMode;
  const total = store.applications.length + store.reviewQueue.length;

  return [
    { label: '要対応（合計）', value: todo.length + '件' + (todo.length ? '　→「要対応」シートを確認してください' : '　対応が必要なものはありません') },
    { label: '　応募の確認', value: count(TODO_KIND.REVIEW) + '件' },
    { label: '　返信の確認', value: count(TODO_KIND.REPLY) + '件' },
    { label: '　取り込みエラー', value: count(TODO_KIND.INTAKE) + '件' },
    { label: '応募の総数', value: total + '件　→「応募者一覧」シートで確認できます' },
    { label: '返信の方法', value: mode ? mode + '（「設定」シートで変更）' : '（「設定」シートで確認）' },
    { label: '最新の応募の受付日時', value: latest ? formatJst_(latest) : 'まだありません' },
    { label: '', value: '' },
    { label: '使い方', value: '右側の「操作の流れ」と「状況ごとの判断」の表を見て操作してください' },
    { label: '', value: '1. 「要対応」シートで、各行の「操作」を選び、「操作理由」を入力します' },
    { label: '', value: '2. メニュー「応募者管理」→「担当者操作を実行」を押すと反映され、処理結果が表示されます' },
    { label: '', value: '3. 応募の取り込みと返信は定期実行で行われます（メニュー「定期実行を開始（1時間ごと）」で開始。「取り込み・返信を実行」で今すぐ実行もできます）' },
    { label: '', value: '4. 募集する案件は「募集案件」、返信の文面などは「設定」シートで変更します' },
    { label: '', value: '5. 「システム_」で始まる非表示のシートは、システムが使います。編集しないでください' },
    { label: '困ったとき', value: 'エラーが出た・思ったとおりに動かないときは「困ったとき」シートを確認してください' }
  ];
}

/**
 * 「困ったとき」シートの行（症状 → 原因 → 対処）
 * 表示されるメッセージは実際のメッセージの言葉で書く（ApplicantViewsTests.gs で一致を確認）。
 * 安全ロックの解除方法は書かない（担当者ではなく導入担当者が判断する）。
 */
const TROUBLESHOOTING_ROWS = Object.freeze([
  ['担当者操作', '処理結果に「エラー：承認の理由を入力してください」と出る',
    '「操作理由」が空欄のまま実行した', '「操作理由」を入力して、もう一度「担当者操作を実行」を押す'],
  ['担当者操作', '処理結果に「エラー：…では使えない操作です」と出る',
    'その行の種類では選べない操作を選んだ（例：返信の確認の行で「却下」）', '「選べる操作」列にある操作を選び直す'],
  ['担当者操作', '処理結果に「エラー：同一応募者・同一案件の重複疑いがあるため承認できません」と出る',
    '同じメール・同じ案件の確認待ちが他にもある（「確認待ちの重複」列に対象ID）', '残さない方を「却下」してから、もう一方を承認する'],
  ['担当者操作', '処理結果に「エラー：募集案件IDが未設定のため承認できません」と出る',
    '応募先の募集案件が決まっていない', '先に「案件ID設定」（入力案件IDに JOB-101 など）を実行し、その後で承認する'],
  ['担当者操作', '処理結果に「エラー：同じメールアドレスの応募者が登録済みです。既存応募者として紐付けてください」と出る',
    '同じメールアドレスの応募者がすでにいるのに「新規応募者として登録」を選んだ', '「承認：既存応募者に紐付け」を選び、「紐付け先応募者ID」に「同じメールの応募者ID」を入力する'],
  ['担当者操作', '処理結果に「エラー：指定した応募者IDが存在しません」と出る',
    '「紐付け先応募者ID」の入力ミス', '「同じメールの応募者ID」列のID（例：A002）をそのまま入力する'],
  ['担当者操作', '「担当者操作を実行」を押すと確認画面が出る',
    '実行前に、操作の件数とエラーになりそうな行を確認するため', '内容を確かめて「はい」を押す。入力を直すときは「いいえ」（何も変更されない）'],
  ['担当者操作', '「担当者操作を実行」を押しても何も変わらない',
    '「操作」が空欄の行は処理しない／入力したセルが確定していない', '「操作」をプルダウンから選び、Enterキーで入力を確定してから実行する'],
  ['取り込み', '応募メールが届いたのに「応募者一覧」に出てこない',
    '定期実行の前／「設定」の「Gmail検索条件」に合わないメール', 'メニュー「取り込み・返信を実行」を押す。出ない場合は「取り込みのドライラン（変更なし）」で対象になるか確認し、Gmail検索条件を見直す'],
  ['取り込み', '新しい応募が自動で取り込まれない',
    '定期実行が止まっている', 'メニュー「定期実行の状態を確認」で確かめ、停止中なら「定期実行を開始（1時間ごと）」を押す'],
  ['取り込み', '応募フォームに回答したのに出てこない',
    'フォームの回答は取り込みの実行時に読み込む（回答した瞬間には反映されない）', 'メニュー「取り込み・返信を実行」を押す'],
  ['取り込み', '「要対応」に「取り込みエラー：応募を読み取れませんでした」が出る',
    '本文の書式が想定と違う、または募集案件が未登録／応募ではないメール（営業メールなど）が取り込みの条件に合った',
    '応募なら「募集案件」シートを確認し、原因を直してから「再取り込み許可」。応募でなければ「対象外にする」（今後は取り込まない）'],
  ['取り込み', '同じ応募が2回取り込まれないか心配',
    '取り込み済みのメール・回答は記録しているため、何度実行しても重複しない', '対応は不要。同じ人の別の応募は「同じ案件への2回目以降の応募です」として「要対応」に出る'],
  ['返信', '返信メールが送られない',
    '「設定」の返信モードが「下書き」または「停止」／自動送信の確認が空欄', '下書きの場合はGmailの「下書き」から送信する。自動送信にするには返信モード「自動送信」と自動送信の確認「確認済み」の両方を入力する'],
  ['返信', '全ての返信が自分（担当者）宛てに届く',
    '「設定」の「テスト送信先」にアドレスが入っている', '本番運用では「テスト送信先」を空欄にする（導入担当者に確認）'],
  ['返信', '「要対応」に「返信が届いたか確認できません」が出る',
    '送信の途中で処理が止まり、送れたかどうか分からない', 'Gmailの「送信済み」「下書き」を確認し、あれば「取消」、なければ「再処理許可」を選ぶ（二重送信を防ぐため自動では送り直さない）'],
  ['お知らせ', '要対応のお知らせメールが届かない',
    '「要対応の通知先」が空欄／通知の時刻より前／今日すでに送った／要対応が0件', '「設定」の「要対応の通知先」と「通知の時刻（時）」を確認する（お知らせは1日1回まで。定期実行が動いている必要がある）'],
  ['募集案件', '応募フォームの職種の選択肢が古い',
    '「募集案件」シートを変えただけではフォームは変わらない', 'メニュー「応募フォームの職種を更新」を押す'],
  ['募集案件', '「「募集案件」シートに有効な案件がありません」と出る',
    '案件が1件も登録されていない、または全て「有効」が FALSE', '「募集案件」シートに案件を登録する（募集中の案件は「有効」を空欄か TRUE にする）'],
  ['エラー表示', '「安全ロック：… は無効化されています」と出る',
    'シートの変更・メール送信が許可されていない状態（誤操作を防ぐ仕組み）', 'シートやメールは何も変更されていない。導入担当者に連絡する'],
  ['エラー表示', '「旧レイアウトのシート（確認待ち一覧・応募者マスターなど）があります」と出る',
    '古い構成のスプレッドシート', 'メニュー「シート構成を新しくする（移行）」を実行する。データはそのまま引き継がれる'],
  ['エラー表示', '「「○○」シートの見出しが想定と異なります」と出る',
    'システム用シートの列を追加・削除・並び替えした', '変更を元に戻す（「変更履歴」から復元できる）。分からない場合は導入担当者に連絡する'],
  ['エラー表示', '「「○○」シートがありません」と出る',
    'シートを削除した、または名前を変えた', 'シート名を元に戻すか、メニュー「初期設定（シート作成・見た目を整える）」を実行する'],
  ['表示', 'メニュー「応募者管理」が表示されない',
    'スプレッドシートを開いた直後は表示まで数秒かかる', 'しばらく待つか、ページを再読み込みする'],
  ['表示', 'シートを編集しようとすると警告が出る',
    'システムが自動で更新するシート（直接編集しても次回の実行で上書きされる）', '編集せずに「キャンセル」を押す。入力は「要対応」の操作列・「募集案件」・「設定」の値の列で行う'],
  ['表示', '「応募者一覧」の「メールを開く」で別のアカウントのGmailが開く',
    'ブラウザで複数のGoogleアカウントにログインしている', '応募メールを受け取るアカウントに切り替えてから開く'],
  ['表示', '「応募者一覧」の見出しの▼ボタンは何か',
    '絞り込みボタン（職種・状況・受付日時などで絞り込める）', '▼を押して表示したい値だけにチェックを付ける。元に戻すときは「すべて選択」'],
  ['表示', '「システム_」で始まるシートが見当たらない',
    'システム用のシートは非表示にしている', '通常は見る必要なし。確認する場合はメニュー「表示」→「非表示のシート」から表示できる（編集はしない）']
]);

function buildTroubleshootingItems_() {
  return TROUBLESHOOTING_ROWS.map(function(r) {
    return { category: r[0], symptom: r[1], cause: r[2], action: r[3] };
  });
}


// ------------------------------------------------------------
// 要対応のお知らせメール（1日1回）
// ------------------------------------------------------------

const TODO_NOTICE_MAX_ITEMS = 20;

/** 日本時間の日付（YYYY-MM-DD）と時（0〜23） */
function jstDateHour_(nowMs) {
  const d = new Date(nowMs + 9 * 3600 * 1000);
  const pad = function(n) { return String(n).padStart(2, '0'); };
  return { date: d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()), hour: d.getUTCHours() };
}

/**
 * お知らせメールを送るかどうかと内容を決める（純粋関数）
 * 送るのは：通知先が設定されている・「要対応」がある・通知の時刻を過ぎた・今日まだ送っていない、のすべてを満たすとき
 * @param {object} store
 * @param {object} settings normalizeReplySettings_() の結果
 * @param {number} nowMs
 * @param {string} lastDate 前回送った日（日本時間 YYYY-MM-DD）
 * @param {string} [sheetUrl] スプレッドシートのURL（本文に載せる）
 * @returns {{send: boolean, reason: string, date: string, to?: string, subject?: string, body?: string}}
 */
function planTodoNotice_(store, settings, nowMs, lastDate, sheetUrl) {
  const jst = jstDateHour_(nowMs);
  const skip = function(reason) { return { send: false, reason: reason, date: jst.date }; };
  if (!settings.noticeRecipient) return skip('通知先が未設定');
  if (jst.hour < settings.noticeHour) return skip('通知の時刻前');
  if (lastDate === jst.date) return skip('今日は送信済み');
  const todo = buildTodoItems_(store);
  if (todo.length === 0) return skip('要対応なし');

  const count = function(kind) { return todo.filter(function(t) { return t.kind === kind; }).length; };
  const lines = [
    '「要対応」に ' + todo.length + '件 あります。スプレッドシートの「要対応」シートで対応してください。',
    '',
    '・応募の確認：' + count(TODO_KIND.REVIEW) + '件',
    '・返信の確認：' + count(TODO_KIND.REPLY) + '件',
    '・取り込みエラー：' + count(TODO_KIND.INTAKE) + '件',
    ''
  ];
  todo.slice(0, TODO_NOTICE_MAX_ITEMS).forEach(function(t) {
    lines.push(t.targetId + '　' + t.kind + '　' + (t.name || '') + '：' + String(t.detail).split('／')[0]);
  });
  if (todo.length > TODO_NOTICE_MAX_ITEMS) lines.push('ほか ' + (todo.length - TODO_NOTICE_MAX_ITEMS) + '件');
  if (sheetUrl) lines.push('', 'スプレッドシート：' + sheetUrl);
  lines.push('', '※ このメールは応募者管理システムが1日1回自動で送っています。止めるときは「設定」シートの「要対応の通知先」を空欄にしてください。');

  return {
    send: true,
    reason: '',
    date: jst.date,
    to: settings.noticeRecipient,
    subject: '【応募者管理】要対応が' + todo.length + '件あります',
    body: lines.join('\n')
  };
}

// ---------------- ApplicantSheetLayout.gs ----------------
/**
 * シートの見た目（並び順・色・列幅・保護）と、旧レイアウトからの移行計画
 * ローカル検証専用・スプレッドシートへのアクセスなし（純粋関数のみ）
 *
 * ここでは「何をするか」の計画だけを作り、実際の変更は GasAdapters.gs が安全ロックの下で行う。
 */

/** シートの役割ごとの見た目 */
const SHEET_ROLE_STYLE = Object.freeze({
  guide:  { tabColor: '#1a73e8', headerColor: '#1a73e8' }, // はじめに
  todo:   { tabColor: '#d93025', headerColor: '#d93025' }, // 要対応
  list:   { tabColor: '#188038', headerColor: '#188038' }, // 応募者一覧
  edit:   { tabColor: '#f9ab00', headerColor: '#b06000' }, // 募集案件／設定
  log:    { tabColor: '#5f6368', headerColor: '#5f6368' }, // 操作履歴
  help:   { tabColor: '#9334e6', headerColor: '#9334e6' }, // 困ったとき
  system: { tabColor: '#9aa0a6', headerColor: '#80868b' }  // システム_*
});

const SHEET_ROLES = Object.freeze({
  'はじめに': 'guide',
  '要対応': 'todo',
  '応募者一覧': 'list',
  '募集案件': 'edit',
  '設定': 'edit',
  '操作履歴': 'log',
  '困ったとき': 'help'
});

/** 列幅（ピクセル）。ここにない列は既定の幅 */
const COLUMN_WIDTHS = Object.freeze({
  label: 200, value: 520,
  targetId: 80, kind: 110, receivedAt: 130, name: 120, email: 220, job: 140, jobId: 100,
  detail: 300, candidateIds: 140, duplicateIds: 160, allowedActions: 260,
  inputAction: 200, inputApplicantId: 130, inputJobId: 100, inputReason: 220, inputResult: 320,
  channel: 100, status: 260, reply: 150, applicantId: 110, recordId: 90, mailLink: 110,
  note: 360, message: 300, reason: 200,
  logId: 80, at: 180, actor: 200, action: 200, result: 80,
  jobName: 160, subjectKeyword: 160, active: 70,
  category: 100, symptom: 380, cause: 340, action: 420
});
const DEFAULT_COLUMN_WIDTH = 120;

/** 入力してよい列の背景色（要対応の操作列） */
const INPUT_COLUMN_COLOR = '#fef7e0';

/** 要対応の種類ごとの行の色 */
const TODO_KIND_COLORS = Object.freeze({
  '応募の確認': '#fce8e6',
  '返信の確認': '#e8f0fe',
  '取り込みエラー': '#f3e8fd'
});

/**
 * 見出しのメモ（見出しにカーソルを合わせると表示される入力例）
 * 顧客が入力・編集する列に付ける
 */
const HEADER_NOTES = Object.freeze({
  '要対応': {
    '操作': 'プルダウンから選びます。\n選べる操作は「選べる操作」列と、「はじめに」シートの表を参照してください。\n例：承認：既存応募者に紐付け',
    '紐付け先応募者ID': '「承認：既存応募者に紐付け」のときだけ入力します。\n「同じメールの応募者ID」列のIDを入力してください。\n例：A002',
    '入力案件ID': '「案件ID設定」のときだけ入力します。\n「募集案件」シートの案件IDを入力してください（全角でも可）。\n例：JOB-101',
    '操作理由': '「案件ID設定」以外は必須です。操作履歴に残ります。\n例：電話で本人確認済み（旧姓のため氏名が違う）\n例：前回の応募と同じ内容のため却下',
    '処理結果': '「担当者操作を実行」の後に自動で表示されます（入力不要）。\n例：完了：応募を承認しました\n例：エラー：承認の理由を入力してください → 入力を直して再実行'
  },
  '募集案件': {
    '案件ID': '案件ごとの番号。半角英数字とハイフンで入力します。\n例：JOB-101',
    '職種名': '応募フォームの選択肢と、返信メールの{{応募職種}}に使われます。\n例：事務スタッフ',
    '件名キーワード': '応募メールの件名にこの言葉が含まれていたら、この案件への応募と判断します。\n他の案件と重ならない言葉にしてください。\n例：事務',
    '有効': '募集中なら空欄または TRUE。\n募集を終了したら FALSE と入力します（取り込み・フォームの選択肢の対象外になる）。'
  },
  '設定': {
    '値': 'ここだけを編集します。入力例は「説明」列を参照してください。'
  },
  '応募者一覧': {
    '状況': '行の色の意味：\n薄い赤＝「要対応」（担当者の確認待ち）\n灰色＝「対象外（却下）」（返信しない）\n色なし＝受付済み',
    '返信': '返信メールの状態です。\n例：下書き作成済み（Gmailの下書きから送信する）／送信済み／返信しない',
    '元のメール': 'メールで届いた応募は「メールを開く」で元のメールをGmailで開けます。\nフォームからの応募は空欄です。'
  }
});

/** 「要対応」の操作列のプルダウンを選んだときに表示する説明 */
const OPERATION_HELP_TEXT = '「選べる操作」列にある操作から選び、「操作理由」を入力してから、メニュー「担当者操作を実行」を押してください。';

/** 「応募者一覧」の状況による行の色 */
const LIST_STATUS_COLORS = Object.freeze({
  '要対応': '#fce8e6', // 担当者の確認待ち
  '対象外': '#f1f3f4'  // 却下した応募（返信しない）
});

/** 保護（警告のみ）の説明。システムの書き込みは止めない */
const PROTECT_DESCRIPTION = 'システムが自動で更新するシートです。直接編集しないでください（編集内容は次回の実行で上書きされます）。';

function sheetRole_(name) {
  return isSystemSheet_(name) ? 'system' : (SHEET_ROLES[name] || 'system');
}

/** 列番号（1始まり）を見出しから求める */
function columnOf_(sheetName, key) {
  return SHEET_SCHEMAS[sheetName].findIndex(function(col) { return col.key === key; }) + 1;
}

/**
 * 全シートの書式の計画
 * @returns {Array<{name, position, tabColor, headerColor, hidden, protect, widths, hideColumns,
 *   inputColumns, choiceColumn, choices, dateColumns, rowColorRules}>}
 */
function buildSheetFormatPlan_() {
  return SHEET_ORDER.map(function(name, index) {
    const schema = SHEET_SCHEMAS[name];
    const role = sheetRole_(name);
    const style = SHEET_ROLE_STYLE[role];
    const plan = {
      name: name,
      position: index + 1,
      tabColor: style.tabColor,
      headerColor: style.headerColor,
      hidden: role === 'system',
      // 顧客が編集しないシートは「警告のみ」の保護（うっかり編集の防止）
      protect: role === 'system' || role === 'log' || role === 'help' || name === 'はじめに' || name === '応募者一覧',
      widths: name === 'はじめに' ? HOME_SUMMARY_WIDTHS.slice()
        : schema.map(function(col) { return COLUMN_WIDTHS[col.key] || DEFAULT_COLUMN_WIDTH; }),
      hideColumns: [],
      inputColumns: null,
      choiceColumn: 0,
      choices: [],
      choiceHelp: '',
      settingChoices: [],
      filter: name === '応募者一覧', // 見出しに絞り込みボタン（職種・状況・期間などで絞り込める）
      notes: Object.keys(HEADER_NOTES[name] || {}).map(function(header) {
        return { column: sheetHeaders_(name).indexOf(header) + 1, text: HEADER_NOTES[name][header] };
      }),
      dateColumns: [],
      // 顧客が見るシートは折り返して全文を表示する（隣の列に値があると文字が途切れるため）
      wrap: role !== 'system',
      leftAlign: role === 'guide',
      rewriteHeader: VIEW_TABLES.some(function(def) { return def.sheet === name; }), // はじめに：日時も文字と同じく左寄せ（右端に寄って見落とさないように）
      rowColorRules: []
    };

    const received = columnOf_(name, 'receivedAt');
    if (received > 0 && role !== 'system') plan.dateColumns.push(received);

    if (name === SHEET_NAMES.SETTINGS) {
      // 決まった値しか入らない項目はプルダウンにする（入力ミスの防止）
      plan.settingChoices = SETTING_ROWS.filter(function(r) { return r.choices; }).map(function(r) {
        return { label: r.label, choices: r.choices.slice() };
      });
    }

    if (name === SHEET_NAMES.AUDIT) {
      // 変更前／変更後（JSON）は調査用。普段は隠す
      plan.hideColumns = [columnOf_(name, 'before'), columnOf_(name, 'after')];
    }

    if (name === SHEET_NAMES.REVIEW_VIEW) {
      const first = schema.findIndex(function(col) { return col.input; }) + 1;
      plan.inputColumns = { start: first, count: schema.length - first + 1 };
      plan.choiceColumn = columnOf_(name, 'inputAction');
      plan.choices = STAFF_OPERATION_CHOICES.slice();
      plan.choiceHelp = OPERATION_HELP_TEXT;
      const kindLetter = columnLetter_(columnOf_(name, 'kind'));
      plan.rowColorRules = Object.keys(TODO_KIND_COLORS).map(function(kind) {
        return { formula: '=$' + kindLetter + '2="' + kind + '"', color: TODO_KIND_COLORS[kind], toColumn: first - 1 };
      });
    }

    if (name === SHEET_NAMES.APPLICANT_LIST) {
      const statusLetter = columnLetter_(columnOf_(name, 'status'));
      plan.rowColorRules = [
        { formula: '=LEFT($' + statusLetter + '2,3)="要対応"', color: LIST_STATUS_COLORS['要対応'], toColumn: schema.length },
        { formula: '=LEFT($' + statusLetter + '2,3)="対象外"', color: LIST_STATUS_COLORS['対象外'], toColumn: schema.length }
      ];
    }
    return plan;
  });
}

function columnLetter_(n) {
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

// ------------------------------------------------------------
// 旧レイアウト（確認待ち一覧・応募者マスターなど）からの移行
// ------------------------------------------------------------

const LEGACY_REVIEW_VIEW = '確認待ち一覧';
const LEGACY_SIMPLE_INPUTS = ['操作', '操作理由', '処理結果'];
const LEGACY_REVIEW_INPUTS = ['操作', '紐付け先応募者ID', '入力案件ID', '操作理由', '処理結果'];

function isBlankCell_(v) {
  return v === '' || v === null || v === undefined;
}

/** 入力列（処理結果を除く）に値が残っている行番号（2始まり） */
function findPendingInputRows_(values, inputHeaders) {
  if (!values || values.length < 2) return [];
  const header = values[0].map(function(h) { return String(h).trim(); });
  const cols = inputHeaders
    .filter(function(h) { return h !== '処理結果'; })
    .map(function(h) { return header.indexOf(h); })
    .filter(function(i) { return i >= 0; });
  const rows = [];
  for (let r = 1; r < values.length; r++) {
    if (cols.some(function(c) { return !isBlankCell_(values[r][c]); })) rows.push(r + 1);
  }
  return rows;
}

/**
 * 移行の計画
 * @param {object} sheets { シート名: getValues()の2次元配列 }（今あるシートすべて）
 * @returns {{ok, reason, renames, deleteColumns, deleteSheets, needed}}
 *   needed：false なら移行済み（何もしない）
 */
function buildLayoutMigrationPlan_(sheets) {
  const has = function(name) { return Object.prototype.hasOwnProperty.call(sheets, name); };
  const plan = { ok: true, reason: '', renames: [], deleteColumns: [], deleteSheets: [], needed: false };
  const fail = function(reason) { plan.ok = false; plan.reason = reason; return plan; };

  const legacy = Object.keys(LEGACY_SHEET_NAMES).filter(has);
  if (legacy.length === 0 && !has(LEGACY_REVIEW_VIEW)) return plan;
  plan.needed = true;

  // 新旧の名前が両方ある場合は、どちらが正しいか判断できないため止める
  const conflicts = legacy.filter(function(from) { return has(LEGACY_SHEET_NAMES[from]); });
  if (conflicts.length > 0) {
    return fail('旧シートと新シートが両方あります：' + conflicts.map(function(from) {
      return from + ' と ' + LEGACY_SHEET_NAMES[from];
    }).join('、') + '。どちらかを手動で整理してから実行してください。');
  }

  // 担当者が入力したまま実行していない操作があれば止める（移行で消えてしまうため）
  const pending = [];
  if (has(LEGACY_REVIEW_VIEW)) {
    findPendingInputRows_(sheets[LEGACY_REVIEW_VIEW], LEGACY_REVIEW_INPUTS).forEach(function(r) {
      pending.push(LEGACY_REVIEW_VIEW + ' ' + r + '行目');
    });
  }
  ['返信管理', '取り込みエラー'].filter(has).forEach(function(name) {
    findPendingInputRows_(sheets[name], LEGACY_SIMPLE_INPUTS).forEach(function(r) {
      pending.push(name + ' ' + r + '行目');
    });
  });
  if (pending.length > 0) {
    return fail('実行していない操作の入力があります：' + pending.slice(0, 10).join('、') +
      (pending.length > 10 ? ' ほか' : '') + '。先に「担当者操作を実行」するか、入力を消してから移行してください。');
  }

  legacy.forEach(function(from) {
    plan.renames.push({ from: from, to: LEGACY_SHEET_NAMES[from] });
  });

  // 返信・取り込みエラーの右端の操作列を削除する（操作は「要対応」シートに集約）
  ['返信管理', '取り込みエラー'].filter(has).forEach(function(from) {
    const to = LEGACY_SHEET_NAMES[from];
    const header = (sheets[from][0] || []).map(function(h) { return String(h).trim(); });
    const expected = sheetHeaders_(to);
    const tail = header.slice(expected.length);
    const sameHead = expected.every(function(h, i) { return header[i] === h; });
    if (!sameHead) return fail('「' + from + '」の見出しが想定と違います。手動で確認してください。');
    if (tail.length === 0) return;
    const isInputs = tail.length === LEGACY_SIMPLE_INPUTS.length &&
      tail.every(function(h, i) { return h === LEGACY_SIMPLE_INPUTS[i]; });
    if (!isInputs) return fail('「' + from + '」の右端に想定外の列があります：' + tail.join('、'));
    plan.deleteColumns.push({ sheet: to, start: expected.length + 1, count: tail.length });
  });
  if (!plan.ok) return plan;

  if (has(LEGACY_REVIEW_VIEW)) plan.deleteSheets.push(LEGACY_REVIEW_VIEW);
  return plan;
}

/** 旧レイアウトのシートが残っているか（初期設定・読み込みの前に確認する） */
function hasLegacySheets_(names) {
  return names.some(function(n) {
    return n === LEGACY_REVIEW_VIEW || Object.prototype.hasOwnProperty.call(LEGACY_SHEET_NAMES, n);
  });
}

const LEGACY_LAYOUT_MESSAGE = '旧レイアウトのシート（確認待ち一覧・応募者マスターなど）があります。' +
  'メニュー「応募者管理 → シート構成を新しくする（移行）」を実行してください。';

/** 表示用シートの「前回書き込んだ内容」を忘れ、次の保存で必ず書き込ませる */
function forgetViewSnapshots_(store) {
  if (!store.writtenSignatures) return;
  VIEW_TABLES.forEach(function(def) { delete store.writtenSignatures[def.sheet]; });
}

// ------------------------------------------------------------
// 「はじめに」シートの操作フロー図（右側 D列〜L列）
// 表示用の A〜B列とは別の場所に置き、保存のたびの書き換えでは消えない。初期設定のときに描き直す。
// ------------------------------------------------------------

/** 「はじめに」の左側（要約）の列幅。右側に図を置くため設定シートより狭くする */
const HOME_SUMMARY_WIDTHS = [170, 340];

const FLOW_GUIDE = Object.freeze({
  startRow: 1,
  startColumn: 4, // D列（C列は余白）
  spacerWidth: 24,
  // 箱（D,F,H,J,L）と矢印（E,G,I,K）の列幅
  widths: [130, 26, 210, 26, 230, 26, 290, 26, 240],
  colors: {
    title: '#1a73e8',
    step: '#e8f0fe',
    header: '#5f6368',
    operation: '#fef7e0',
    arrow: '#80868b'
  }
});

/** 状況ごとの判断表（種類・「内容」の表示・確認すること・選ぶ操作・その後） */
const FLOW_GUIDE_CASES = Object.freeze([
  ['応募の確認', '応募先の募集案件を特定できません',
    '応募職種・件名から、どの募集案件への応募か',
    '「案件ID設定」\n（「入力案件ID」に JOB-101 などを入力。理由は不要）',
    '判定がやり直され「内容」が更新される。続けてこの表で承認を判断'],
  ['応募の確認', '同じメールアドレスで氏名が違います',
    '同じ人か（入力ミス・旧姓など）、別の人か（家族で共用など）',
    '同じ人：「承認：既存応募者に紐付け」\n（「紐付け先応募者ID」に「同じメールの応募者ID」を入力）\n別の人：「承認：新規応募者として登録」',
    '受付済みになり、返信の対象になる'],
  ['応募の確認', '同じメールアドレスの応募者が複数います',
    '「同じメールの応募者ID」のうち、どの人の応募か',
    '「承認：既存応募者に紐付け」\n（「紐付け先応募者ID」にその人のIDを入力）',
    '受付済みになり、返信の対象になる'],
  ['応募の確認', '同じ案件への2回目以降の応募です',
    '「前回の応募」と比べて、受け付ける応募か',
    '受け付ける：「承認：通常」\n不要な重複：「却下」',
    '承認：返信の対象になる\n却下：対象外になり、返信しない'],
  ['応募の確認', '「確認待ちの重複」列に対象IDがある',
    'どちらの応募を残すか',
    '残さない方を「却下」',
    '重複がなくなり、残った方をこの表どおりに承認できる'],
  ['応募の確認', '（どの状況でも）今は判断できない',
    '何を確認中か',
    '「保留」\n（「操作理由」に確認中の内容を入力）',
    '「要対応」に残る。判断できたら改めて操作する'],
  ['返信の確認', '返信が届いたか確認できません',
    'Gmailの「送信済み」「下書き」に、その返信があるか',
    'ある：「取消」（二重送信を防ぐ）\nない：「再処理許可」',
    '取消：送り直さない\n再処理許可：次回の実行で送り直す'],
  ['取り込みエラー', '応募を読み取れませんでした',
    '応募のメールか。応募なら、件名と理由から原因（募集案件の未登録、本文の書式など）',
    '応募：原因を直してから「再取り込み許可」\n応募ではない（営業メールなど）：「対象外にする」',
    '再取り込み許可：次回の取り込みで、もう一度読み取る\n対象外にする：「要対応」から消え、今後は取り込まない']
]);

/** 入力例（対象ID・種類／内容／操作／入力するもの／処理結果）。処理結果は実際のメッセージと同じ */
const FLOW_GUIDE_EXAMPLES = Object.freeze([
  ['R001\n応募の確認', '同じメールアドレスで氏名が違います', '承認：既存応募者に紐付け',
    '紐付け先応募者ID：A002\n操作理由：電話で本人確認済み（旧姓のため）', '完了：応募を承認しました'],
  ['R002\n応募の確認', '応募先の募集案件を特定できません', '案件ID設定',
    '入力案件ID：JOB-101\n操作理由：（不要）', '完了：募集案件IDを設定しました'],
  ['E004\n応募の確認', '同じ案件への2回目以降の応募です', '却下',
    '操作理由：前回の応募と同じ内容のため', '完了：応募情報を却下しました'],
  ['S003\n返信の確認', '返信が届いたか確認できません', '取消',
    '操作理由：Gmailの送信済みに返信があったため', '完了：返信を取り消しました'],
  ['E005\n応募の確認', '同じ案件への2回目以降の応募です', '承認：通常',
    '操作理由：（入力し忘れ）', 'エラー：承認の理由を入力してください\n→ 操作理由を入力して、もう一度実行する']
]);

/**
 * メニュー「応募者管理」の項目（メニューと「はじめに」の説明の両方をここから作る＝説明が実際のメニューとずれない）
 * group：毎日使う／必要なとき／導入・管理 ・ sep：この項目の前に区切り線
 */
const MENU_ITEMS = Object.freeze([
  { label: '取り込みのドライラン（変更なし）', fn: 'menuIntakeDryRun', group: '必要なとき',
    text: '取り込んだら何件がどうなるかを表示するだけ。シートもメールも変えない', when: '応募が取り込まれないときの確認' },
  { label: '担当者操作のドライラン（変更なし）', fn: 'menuStaffOperationsDryRun', group: '必要なとき',
    text: '入力した操作の結果を、実行せずに表示する', when: '実行する前に試したいとき' },
  { label: '担当者操作を実行', fn: 'menuRunStaffOperations', group: '毎日使う', sep: true,
    text: '「要対応」に入力した操作を、確認画面の後に実行する', when: '「要対応」に操作を入力したとき' },
  { label: '取り込み・返信を実行', fn: 'menuRunIntake', group: '毎日使う',
    text: '定期実行を待たずに、今すぐ取り込みと返信を行う', when: '急ぐとき、フォームの回答をすぐ反映したいとき' },
  { label: '定期実行を開始（1時間ごと）', fn: 'menuStartSchedule', group: '導入・管理', sep: true,
    text: '1時間ごとの自動の取り込み・返信を始める', when: '導入時に1回' },
  { label: '定期実行を停止', fn: 'menuStopSchedule', group: '導入・管理',
    text: '自動の取り込み・返信を止める', when: '一時的に止めるとき、運用を終えるとき' },
  { label: '定期実行の状態を確認', fn: 'menuScheduleStatus', group: '必要なとき',
    text: '動作中か停止中かを表示する（何も変えない）', when: '自動で動いているか確かめたいとき' },
  { label: '初期設定（シート作成・見た目を整える）', fn: 'menuSetupSheets', group: '導入・管理', sep: true,
    text: '足りないシートや設定項目を作り、見た目と説明を整え直す。入力済みのデータは変えない', when: '導入時、プログラムを更新したとき' },
  { label: 'シート構成を新しくする（移行）', fn: 'menuMigrateSheetLayout', group: '導入・管理',
    text: '古い構成のスプレッドシートを、データはそのままで今の構成に移す', when: '古い版から更新したときだけ' },
  { label: 'Googleフォームを作成', fn: 'menuCreateApplicationForm', group: '導入・管理',
    text: '応募フォームを作り、フォームIDを「設定」に入れる', when: '導入時に1回（フォームを使う場合）' },
  { label: '応募フォームの職種を更新', fn: 'menuSyncFormJobChoices', group: '導入・管理',
    text: 'フォームの職種の選択肢を「募集案件」に合わせる', when: '募集案件を追加・終了したとき' }
]);

/** メニューの説明の並び順と、種類の見本の色 */
const MENU_GROUPS = Object.freeze([
  { name: '毎日使う', color: '#e6f4ea' },
  { name: '必要なとき', color: '#e8f0fe' },
  { name: '導入・管理', color: '#f1f3f4' }
]);

/**
 * 色と記号の意味（凡例）。色は実際のシートの書式と同じ定数を使う（ApplicantViewsTests.gs で一致を確認）
 * label：左の見本（色付きのセル）／text：説明／dark：濃い色の見本（白い文字にする）
 */
const FLOW_GUIDE_LEGEND = Object.freeze([
  { label: '応募の確認', color: TODO_KIND_COLORS['応募の確認'], text: '「要対応」シート：応募の承認・却下などを判断する行' },
  { label: '返信の確認', color: TODO_KIND_COLORS['返信の確認'], text: '「要対応」シート：返信が届いたか確認できない行（Gmailを確認して操作する）' },
  { label: '取り込みエラー', color: TODO_KIND_COLORS['取り込みエラー'], text: '「要対応」シート：応募を読み取れなかったメールの行' },
  { label: '黄色の列', color: INPUT_COLUMN_COLOR, text: '「要対応」シートの右端の入力する列（見出しはオレンジ）。担当者が入力するのはこの列だけ' },
  { label: '要対応：…', color: LIST_STATUS_COLORS['要対応'], text: '「応募者一覧」：担当者の確認待ちの応募（「要対応」シートで操作する）' },
  { label: '対象外（却下）', color: LIST_STATUS_COLORS['対象外'], text: '「応募者一覧」：却下した応募。返信はしない' },
  { label: '青のタブ', color: SHEET_ROLE_STYLE.guide.tabColor, dark: true, text: '「はじめに」：件数・使い方・この説明' },
  { label: '赤のタブ', color: SHEET_ROLE_STYLE.todo.tabColor, dark: true, text: '「要対応」：毎日確認するシート' },
  { label: '緑のタブ', color: SHEET_ROLE_STYLE.list.tabColor, dark: true, text: '「応募者一覧」：全ての応募の一覧' },
  { label: '黄のタブ', color: SHEET_ROLE_STYLE.edit.tabColor, dark: true, text: '「募集案件」「設定」：担当者が編集するシート' },
  { label: '灰のタブ', color: SHEET_ROLE_STYLE.log.tabColor, dark: true, text: '「操作履歴」：全ての操作の記録（自動で追記される）' },
  { label: '紫のタブ', color: SHEET_ROLE_STYLE.help.tabColor, dark: true, text: '「困ったとき」：表示されるメッセージと対処方法' },
  { label: 'タブの鍵マーク', color: null, text: '自動で更新するシート。編集しようとすると警告が出る（「キャンセル」を押し、編集しない）' },
  { label: 'セル右上の三角', color: null, text: '見出しのメモ。カーソルを合わせると入力例や色の意味が出る' },
  { label: 'セルの▼', color: null, text: '「要対応」の操作・「設定」の値：一覧から選ぶ（プルダウン）。「応募者一覧」の見出し：絞り込みボタン' },
  { label: '見えないシート', color: null, text: '「システム_」で始まる5枚は非表示（内部の記録）。メニュー「表示」→「非表示のシート」で見られるが、編集しない' },
  { label: '見えない列', color: null, text: '「操作履歴」の変更前・変更後（調査用の記録）は隠している。列の境目の矢印を押すと表示できる' }
]);

/**
 * 操作フロー図の内容と書式
 * @returns {{startRow, startColumn, widths, rows: string[][], styles: string[], merges: number[]}}
 *   styles：行ごとの種類（title／step／blank／header／case／example／menu／legend／note）
 *   merges：D〜L列を結合する行（startRow からの相対行番号、0始まり）
 */
function buildHomeFlowGuide_() {
  const rows = [];
  const styles = [];
  const merges = [];
  const partialMerges = [];
  const legend = [];
  const menuRows = [];
  const width = FLOW_GUIDE.widths.length;
  const line = function(cells, style, merge) {
    const row = cells.slice();
    while (row.length < width) row.push('');
    if (merge) merges.push(rows.length);
    rows.push(row);
    styles.push(style);
  };
  const withArrows = function(boxes) {
    const out = [];
    boxes.forEach(function(box, i) {
      if (i > 0) out.push('→');
      out.push(box);
    });
    return out;
  };

  line(['操作の流れ（担当者がすること）'], 'title', true);
  line(withArrows([
    '①「要対応」シートを開く',
    '②「内容」を読み、下の表で操作を決める',
    '③ 行の右端の「操作」を選び、「操作理由」などを入力',
    '④ メニュー「応募者管理」→「担当者操作を実行」',
    '⑤「処理結果」を確認する（エラーなら直して④をやり直す）'
  ]), 'step');
  line([], 'blank');
  line(['状況ごとの判断（②で使う表）'], 'title', true);
  line(['種類', '', '「内容」の表示', '', '確認すること', '', '選ぶ操作（入力するもの）', '', 'その後どうなるか'], 'header');
  FLOW_GUIDE_CASES.forEach(function(c) {
    line(withArrows(c), 'case');
  });
  line([], 'blank');
  line(['入力例（「要対応」シートの右端の列に入力する）'], 'title', true);
  line(['対象ID・種類', '', '「内容」の表示（一部）', '', '「操作」（プルダウン）', '', '入力するもの', '', '「処理結果」（実行後に表示）'], 'header');
  FLOW_GUIDE_EXAMPLES.forEach(function(ex) {
    line([ex[0], '', ex[1], '', ex[2], '', ex[3], '', ex[4]], 'example');
  });
  line([], 'blank');
  line(['メニュー「応募者管理」の使い方'], 'title', true);
  partialMerges.push({ row: rows.length, offset: 4, count: 3 });
  line(['種類', '', 'メニュー', '', '何をするか', '', '', '', '使うとき'], 'header');
  MENU_GROUPS.forEach(function(group) {
    MENU_ITEMS.filter(function(m) { return m.group === group.name; }).forEach(function(m) {
      menuRows.push({ row: rows.length, color: group.color });
      partialMerges.push({ row: rows.length, offset: 4, count: 3 });
      line([group.name, '', m.label, '', m.text, '', '', '', m.when], 'menu');
    });
  });
  line([], 'blank');
  line(['色と記号の意味'], 'title', true);
  FLOW_GUIDE_LEGEND.forEach(function(item) {
    legend.push({ row: rows.length, color: item.color, dark: !!item.dark });
    partialMerges.push({ row: rows.length, offset: 2, count: width - 2 });
    line([item.label, '', item.text], 'legend');
  });
  line([], 'blank');
  line(['※「案件ID設定」以外の操作は「操作理由」の入力が必要です。理由は操作履歴に残ります。'], 'note', true);
  line(['※ 新しい応募の取り込みと返信は定期実行で行われます。「要対応」シートに何も表示されていなければ、担当者の作業はありません。'], 'note', true);

  return {
    startRow: FLOW_GUIDE.startRow,
    startColumn: FLOW_GUIDE.startColumn,
    widths: FLOW_GUIDE.widths.slice(),
    rows: rows,
    styles: styles,
    merges: merges,
    partialMerges: partialMerges,
    legend: legend,
    menuRows: menuRows
  };
}

/** 行の種類 → 各セルの背景色 */
function flowGuideBackgrounds_(guide) {
  return guide.rows.map(function(row, r) {
    const style = guide.styles[r];
    return row.map(function(cell, c) {
      const isArrow = c % 2 === 1;
      if (style === 'title') return FLOW_GUIDE.colors.title;
      if (style === 'header') return FLOW_GUIDE.colors.header;
      if (style === 'step') return isArrow ? null : FLOW_GUIDE.colors.step;
      if (style === 'menu') {
        if (c === 0) {
          const item = guide.menuRows.find(function(m) { return m.row === r; });
          return item ? item.color : null;
        }
        if (c === 2) return FLOW_GUIDE.colors.operation;
        return c % 2 === 0 ? '#ffffff' : null;
      }
      if (style === 'legend') {
        if (c === 0) {
          const item = guide.legend.find(function(l) { return l.row === r; });
          return item && item.color ? item.color : '#ffffff';
        }
        return c === 2 ? '#ffffff' : null;
      }
      if (style === 'example') {
        if (isArrow) return null;
        if (c === 0) return TODO_KIND_COLORS[String(row[0]).split('\n')[1]] || null;
        if (c === 4 || c === 6) return FLOW_GUIDE.colors.operation;
        if (c === 8) return String(row[8]).indexOf('エラー') === 0 ? '#fce8e6' : '#e6f4ea';
        return '#ffffff';
      }
      if (style === 'case') {
        if (isArrow) return null;
        if (c === 0) return TODO_KIND_COLORS[row[0]] || null;
        if (c === 6) return FLOW_GUIDE.colors.operation;
        return '#ffffff';
      }
      return null;
    });
  });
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

// ---------------- ApplicantStaffOperations.gs ----------------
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

function gasSheetNames_(ss) {
  return ss.getSheets().map(function(sheet) { return sheet.getName(); });
}

/** スプレッドシートから store・設定・案件マスターを読み込む */
function loadStoreFromSpreadsheet_(ss, options) {
  if (hasLegacySheets_(gasSheetNames_(ss))) throw new Error(LEGACY_LAYOUT_MESSAGE);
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
    throw new Error('「募集案件」シートに有効な案件がありません。案件を登録してから実行してください。');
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
  if (choices.length === 0) throw new Error('「募集案件」シートに有効な案件がありません。');

  const form = FormApp.openById(loaded.settings.formId);
  const item = form.getItems().find(function(i) { return i.getTitle() === APPLICATION_FORM.Q_JOB; });
  if (!item) throw new Error('フォームに「' + APPLICATION_FORM.Q_JOB + '」の質問がありません。');
  item.asListItem().setChoiceValues(choices);
  return { choices: choices };
}

/**
 * 初期設定：足りないシートを作成し（既存シートの内容は変更しない）、
 * 並び順・色・列幅・プルダウン・保護を整え、表示用シートを最新にする。
 * 何度実行しても同じ結果になる。
 */
function gasSetupApplicantSheets() {
  assertGASWriteEnabled_('gasSetupApplicantSheets');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (hasLegacySheets_(gasSheetNames_(ss))) throw new Error(LEGACY_LAYOUT_MESSAGE);

  const layout = buildInitialSheetLayout_();
  const created = [];
  SHEET_ORDER.forEach(function(name) {
    if (ss.getSheetByName(name)) return;
    const sheet = ss.insertSheet(name);
    const rows = layout[name];
    sheet.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
    created.push(name);
  });

  gasApplySheetFormats_(ss);
  gasRefreshViews_(ss);
  console.log('作成したシート：' + (created.length ? created.join('、') : 'なし'));
  return created;
}

/** buildSheetFormatPlan_() のとおりに見た目を整える（値は変更しない） */
function gasApplySheetFormats_(ss) {
  assertGASWriteEnabled_('gasApplySheetFormats_');
  const plans = buildSheetFormatPlan_();

  plans.forEach(function(plan) {
    const sheet = ss.getSheetByName(plan.name);
    if (!sheet) return;
    const width = plan.widths.length;
    const bodyRows = sheet.getMaxRows() - 1;

    // 表示用シートは見出しも作り直す（見出しの名前を変えたときに反映するため。データ用シートの見出しは変更しない）
    if (plan.rewriteHeader) sheet.getRange(1, 1, 1, width).setValues([sheetHeaders_(plan.name)]);
    sheet.setTabColor(plan.tabColor);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, width)
      .setBackground(plan.headerColor)
      .setFontColor('#ffffff')
      .setFontWeight('bold');
    plan.widths.forEach(function(w, i) { sheet.setColumnWidth(i + 1, w); });
    sheet.getRange(2, 1, bodyRows, width).setVerticalAlignment('top');
    if (plan.leftAlign) sheet.getRange(2, 1, bodyRows, width).setHorizontalAlignment('left');
    sheet.getRange(1, 1, bodyRows + 1, width).setWrap(plan.wrap);
    plan.hideColumns.forEach(function(col) { sheet.hideColumns(col); });
    plan.notes.forEach(function(n) { sheet.getRange(1, n.column).setNote(n.text); });
    if (plan.filter) {
      // 列の数が変わっていたら作り直す（絞り込みの条件はリセットされる）
      const existing = sheet.getFilter();
      if (existing && existing.getRange().getNumColumns() !== width) existing.remove();
      if (!sheet.getFilter()) sheet.getRange(1, 1, sheet.getMaxRows(), width).createFilter();
    }
    plan.dateColumns.forEach(function(col) {
      sheet.getRange(2, col, bodyRows, 1).setNumberFormat('yyyy/mm/dd hh:mm');
    });

    if (plan.inputColumns) {
      sheet.getRange(2, plan.inputColumns.start, bodyRows, plan.inputColumns.count).setBackground(INPUT_COLUMN_COLOR);
      sheet.getRange(1, plan.inputColumns.start, 1, plan.inputColumns.count).setBackground('#e37400');
    }
    if (plan.choiceColumn) {
      const rule = SpreadsheetApp.newDataValidation()
        .requireValueInList(plan.choices, true)
        .setAllowInvalid(false)
        .setHelpText(plan.choiceHelp)
        .build();
      sheet.getRange(2, plan.choiceColumn, bodyRows, 1).setDataValidation(rule);
    }
    // 行の色分け（条件付き書式）。既存のルールは置き換える
    const rules = plan.rowColorRules.map(function(r) {
      return SpreadsheetApp.newConditionalFormatRule()
        .whenFormulaSatisfied(r.formula)
        .setBackground(r.color)
        .setRanges([sheet.getRange(2, 1, bodyRows, r.toColumn)])
        .build();
    });
    sheet.setConditionalFormatRules(rules);

    if (plan.protect && sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).length === 0) {
      sheet.protect().setWarningOnly(true).setDescription(PROTECT_DESCRIPTION);
    }
  });

  gasWriteHomeFlowGuide_(ss);
  gasSyncSettingRows_(ss);

  // 並び順。非表示にする前に並べ替える（表示中のシートを1つ以上残すため、最後に はじめに を開く）
  plans.forEach(function(plan) {
    const sheet = ss.getSheetByName(plan.name);
    if (!sheet) return;
    ss.setActiveSheet(sheet);
    ss.moveActiveSheet(plan.position);
  });
  const home = ss.getSheetByName(SHEET_NAMES.HOME);
  if (home) ss.setActiveSheet(home);
  plans.forEach(function(plan) {
    const sheet = ss.getSheetByName(plan.name);
    if (sheet && plan.hidden && !sheet.isSheetHidden()) sheet.hideSheet();
  });
  SpreadsheetApp.flush();
}

/**
 * 「はじめに」の右側（D列〜）に操作フロー図を描く。前回の図は消してから描き直す（何度実行しても同じ結果）。
 * 左側の要約（A〜B列）には触れない。
 */
function gasWriteHomeFlowGuide_(ss) {
  assertGASWriteEnabled_('gasWriteHomeFlowGuide_');
  const sheet = ss.getSheetByName(SHEET_NAMES.HOME);
  if (!sheet) return;
  const guide = buildHomeFlowGuide_();
  const width = guide.widths.length;
  const height = guide.rows.length;
  const clearRows = Math.max(height + 10, 40);

  // 前回の図を消す（結合の解除・値・書式）
  const old = sheet.getRange(guide.startRow, guide.startColumn, clearRows, width);
  old.breakApart();
  old.clear();

  sheet.setColumnWidth(guide.startColumn - 1, FLOW_GUIDE.spacerWidth);
  guide.widths.forEach(function(w, i) { sheet.setColumnWidth(guide.startColumn + i, w); });

  const area = sheet.getRange(guide.startRow, guide.startColumn, height, width);
  area.setValues(guide.rows);
  area.setBackgrounds(flowGuideBackgrounds_(guide));
  area.setWrap(true).setVerticalAlignment('middle').setFontSize(10);

  guide.styles.forEach(function(style, r) {
    const row = sheet.getRange(guide.startRow + r, guide.startColumn, 1, width);
    if (style === 'title' || style === 'header') {
      row.setFontColor('#ffffff').setFontWeight('bold');
    }
    if (style === 'title') row.setFontSize(12);
    if (style === 'note') row.setFontColor('#5f6368');
    if (style === 'step' || style === 'case' || style === 'example' || style === 'menu' || style === 'header') {
      // 矢印の列は中央寄せ、箱の列は枠で囲む
      for (let c = 0; c < width; c++) {
        const cell = sheet.getRange(guide.startRow + r, guide.startColumn + c);
        if (c % 2 === 1) {
          cell.setHorizontalAlignment('center').setFontColor(style === 'header' ? '#ffffff' : FLOW_GUIDE.colors.arrow).setFontWeight('bold');
        } else if (style !== 'header') {
          cell.setBorder(true, true, true, true, false, false, '#9aa0a6', SpreadsheetApp.BorderStyle.SOLID);
        }
      }
    }
    if (style === 'step') row.setFontWeight('bold');
    if (style === 'menu') {
      sheet.getRange(guide.startRow + r, guide.startColumn).setFontWeight('bold').setHorizontalAlignment('center');
      sheet.getRange(guide.startRow + r, guide.startColumn + 2).setFontWeight('bold');
    }
    if (style === 'legend') {
      const swatch = sheet.getRange(guide.startRow + r, guide.startColumn);
      swatch.setFontWeight('bold').setHorizontalAlignment('center')
        .setBorder(true, true, true, true, false, false, '#9aa0a6', SpreadsheetApp.BorderStyle.SOLID);
      const item = guide.legend.find(function(l) { return l.row === r; });
      if (item && item.dark) swatch.setFontColor('#ffffff');
    }
  });
  guide.partialMerges.forEach(function(m) {
    sheet.getRange(guide.startRow + m.row, guide.startColumn + m.offset, 1, m.count).merge();
  });
  guide.merges.forEach(function(r) {
    sheet.getRange(guide.startRow + r, guide.startColumn, 1, width).merge();
  });
}

/**
 * 「設定」シートを最新の項目に合わせる（何度実行しても同じ結果）
 *   - 「説明」列（C列）を最新の説明・入力例に更新する（同じなら書き込まない）
 *   - 新しく増えた項目の行を末尾に追加する（値は既定値）
 *   - 決まった値しか入らない項目の「値」セルにプルダウンを付ける
 * 顧客が入力した「値」は変更しない。
 * @returns {{notes: number, added: string[]}}
 */
function gasSyncSettingRows_(ss) {
  assertGASWriteEnabled_('gasSyncSettingRows_');
  const sheet = ss.getSheetByName(SHEET_NAMES.SETTINGS);
  if (!sheet) return { notes: 0, added: [] };
  const lastRow = sheet.getLastRow();
  const values = lastRow >= 2 ? sheet.getRange(2, 1, lastRow - 1, 3).getValues() : [];
  const rowOf = {};
  let notes = 0;
  values.forEach(function(row, i) {
    const label = String(row[0]).trim();
    rowOf[label] = i + 2;
    const def = SETTING_ROWS.find(function(s) { return s.label === label; });
    if (!def || String(row[2]) === def.note) return;
    sheet.getRange(i + 2, 3).setValues([[def.note]]);
    notes++;
  });

  const initial = buildInitialSheetLayout_()[SHEET_NAMES.SETTINGS].slice(1);
  const missing = initial.filter(function(row) { return !rowOf[row[0]]; });
  if (missing.length) {
    const start = Math.max(lastRow, 1) + 1;
    sheet.getRange(start, 1, missing.length, 3).setValues(missing);
    missing.forEach(function(row, i) { rowOf[row[0]] = start + i; });
  }

  buildSheetFormatPlan_().find(function(p) { return p.name === SHEET_NAMES.SETTINGS; }).settingChoices
    .forEach(function(c) {
      if (!rowOf[c.label]) return;
      const rule = SpreadsheetApp.newDataValidation()
        .requireValueInList(c.choices, true)
        .setAllowInvalid(false)
        .setHelpText('一覧から選んでください（「説明」列を参照）')
        .build();
      sheet.getRange(rowOf[c.label], 2).setDataValidation(rule);
    });
  return { notes: notes, added: missing.map(function(row) { return row[0]; }) };
}

// ------------------------------------------------------------
// 定期実行（時間主導型トリガー）の開始・停止・状態
// ------------------------------------------------------------

/** 要対応のお知らせを最後に送った日（日本時間 YYYY-MM-DD）を記録するスクリプトプロパティ */
const TODO_NOTICE_PROPERTY = 'TODO_NOTICE_LAST_DATE';

function gasSetNoticeDate_(date) {
  assertGASWriteEnabled_('gasSetNoticeDate_');
  PropertiesService.getScriptProperties().setProperty(TODO_NOTICE_PROPERTY, date);
}

/** 定期実行で呼ぶ関数（メニュー用の menuRunIntake はダイアログを出すため定期実行では使えない） */
const SCHEDULE_HANDLER = 'runApplicantIntake';
const SCHEDULE_EVERY_HOURS = 1;

function gasFindScheduleTriggers_() {
  return ScriptApp.getProjectTriggers().filter(function(t) {
    return t.getHandlerFunction() === SCHEDULE_HANDLER;
  });
}

/** 定期実行の状態（読み取りのみ。安全ロックの対象外） */
function gasScheduleStatus() {
  const count = gasFindScheduleTriggers_().length;
  return { running: count > 0, lines: [
    count > 0 ? '定期実行：動作中（' + SCHEDULE_EVERY_HOURS + '時間ごと）' : '定期実行：停止中',
    count > 1 ? '⚠ 定期実行が' + count + '個登録されています。「定期実行を開始」を押すと1つに整理します。' : '',
    '版：' + APP_VERSION
  ].filter(function(line) { return line; }) };
}

/** 定期実行を開始する。登録済みのものは消してから1つだけ作る（二重に動かない） */
function gasStartScheduledIntake() {
  assertGASWriteEnabled_('gasStartScheduledIntake');
  gasFindScheduleTriggers_().forEach(function(t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger(SCHEDULE_HANDLER).timeBased().everyHours(SCHEDULE_EVERY_HOURS).create();
  const loaded = loadStoreFromSpreadsheet_(SpreadsheetApp.getActiveSpreadsheet());
  return { lines: [
    '定期実行を開始しました（' + SCHEDULE_EVERY_HOURS + '時間ごとに取り込み・返信を行います）。',
    '返信の方法：' + loaded.settings.replyMode + (loaded.settings.testRecipient ? '（テスト送信先：' + loaded.settings.testRecipient + '）' : ''),
    '止めるときはメニュー「定期実行を停止」を押してください。'
  ] };
}

/** 定期実行を停止する */
function gasStopScheduledIntake() {
  assertGASWriteEnabled_('gasStopScheduledIntake');
  const triggers = gasFindScheduleTriggers_();
  triggers.forEach(function(t) { ScriptApp.deleteTrigger(t); });
  return { lines: [triggers.length ? '定期実行を停止しました（' + triggers.length + '件）。' : '定期実行は登録されていません。'] };
}

/** 表示用シート（はじめに／要対応／応募者一覧）を今のデータで作り直す */
function gasRefreshViews_(ss) {
  assertGASWriteEnabled_('gasRefreshViews_');
  const loaded = loadStoreFromSpreadsheet_(ss);
  forgetViewSnapshots_(loaded.store);
  saveStoreToSpreadsheet_(ss, loaded.store);
}

/**
 * 旧レイアウト（確認待ち一覧・応募者マスターなど）から新しい構成へ移す
 * データ（応募者・応募履歴・返信・操作履歴など）はそのまま引き継ぐ。
 * 未実行の操作入力が残っている、新旧のシートが両方ある、見出しが想定と違う場合は何も変更せずに止める。
 */
function gasMigrateSheetLayout() {
  assertGASWriteEnabled_('gasMigrateSheetLayout');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheets = {};
  ss.getSheets().forEach(function(sheet) {
    sheets[sheet.getName()] = sheet.getDataRange().getValues();
  });
  const plan = buildLayoutMigrationPlan_(sheets);
  if (!plan.ok) throw new Error('移行を中止しました（何も変更していません）：' + plan.reason);
  if (!plan.needed) return { migrated: false, lines: ['すでに新しい構成です。'] };

  plan.deleteColumns.forEach(function(d) {
    // 改名前の名前で削除する（改名は後でまとめて行う）
    const from = Object.keys(LEGACY_SHEET_NAMES).find(function(k) { return LEGACY_SHEET_NAMES[k] === d.sheet; });
    ss.getSheetByName(from).deleteColumns(d.start, d.count);
  });
  plan.renames.forEach(function(r) {
    ss.getSheetByName(r.from).setName(r.to);
  });
  plan.deleteSheets.forEach(function(name) {
    ss.deleteSheet(ss.getSheetByName(name));
  });
  const created = gasSetupApplicantSheets();

  return { migrated: true, lines: [
    '新しい構成に移行しました。',
    '名前を変えたシート：' + (plan.renames.map(function(r) { return r.from + ' → ' + r.to; }).join('、') || 'なし'),
    '削除したシート：' + (plan.deleteSheets.join('、') || 'なし') + '（内容は「要対応」に作り直しました）',
    '作成したシート：' + (created.join('、') || 'なし'),
    '版：' + APP_VERSION
  ] };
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
 * @param {object} [options] storeToTables_() の options（{ views: false } など）
 */
function saveStoreToSpreadsheet_(ss, store, results, options) {
  assertGASWriteEnabled_('saveStoreToSpreadsheet_');
  // 内容が変わったシートだけを書き込む（変更がなければ何も書かない）
  const plan = filterUnchangedTables_(storeToTables_(store, gasReadInputSheets_(ss), results, options), store);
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
/** 確認画面用：入力された操作をメモリ上で試す（シートは変更しない） */
function previewStaffOperations_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const loaded = loadStoreFromSpreadsheet_(ss);
  const results = applyStaffOperations_(loaded.store, loaded.staffInputs, { actor: gasGetActor_() });
  return buildStaffConfirmMessage_(results);
}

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
  lines.push('返信の登録：' + report.queued.queued + '件');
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
 *   save(store, results, options) → 保存（options.views === false なら表示用シートを作らない）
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
    // 1件ごとの保存では表示用シートを作り直さない（最後にまとめて更新する）
    function(current) { io.save(current, undefined, { views: false }); },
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
  }
  // 最後に保存して表示用シートを最新にする（変化がなければ何も書き込まない）
  io.save(store);

  // 要対応のお知らせ（1日1回）。送る前に「送った日」を記録する（失敗しても同じ日に何度も送らない）
  let notice = { send: false, reason: '未対応の環境' };
  if (typeof io.sendNotice === 'function') {
    notice = planTodoNotice_(store, loaded.settings, now(), io.getLastNoticeDate(), io.sheetUrl ? io.sheetUrl() : '');
    if (notice.send) {
      io.setLastNoticeDate(notice.date);
      try {
        io.sendNotice(notice.to, notice.subject, notice.body);
        notice.sent = true;
      } catch (e) {
        notice.error = String(e && e.message || e);
      }
    }
  }

  return { intake: intake, queued: queued, dispatch: dispatch, labelPlan: labelPlan, labels: labels, notice: notice };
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
    '返信の登録：' + result.queued.queued + '件',
    '返信（' + d.mode + '）：下書き' + d.drafted + '件／送信' + d.sent + '件／要確認' + d.unknown + '件'
  ];
  if (intake.deferred > 0) lines.push('実行時間の上限が近いため次回に回したメール：' + intake.deferred + '件');
  if (d.recovered > 0) lines.push('前回の処理が未完了のため要確認にした返信：' + d.recovered + '件');
  if (d.stoppedReason) lines.push('返信の中止理由：' + d.stoppedReason);
  lines.push('表示用ラベル：' + result.labels.applied + '件' +
    (result.labels.failed.length ? '（失敗' + result.labels.failed.length + '件）' : ''));
  const n = result.notice || {};
  lines.push('要対応のお知らせ：' + (n.sent ? n.to + ' に送信しました' : n.error ? '送信できませんでした（' + n.error + '）' : '送信なし（' + (n.reason || '') + '）'));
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
    save: function(store, results, options) { saveStoreToSpreadsheet_(ss, store, results, options); },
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
    sheetUrl: function() { return ss.getUrl(); },
    getLastNoticeDate: function() { return PropertiesService.getScriptProperties().getProperty(TODO_NOTICE_PROPERTY) || ''; },
    setLastNoticeDate: function(date) { gasSetNoticeDate_(date); },
    sendNotice: function(to, subject, body) { gasSendEmail_(to, subject, body); },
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
  // 項目は MENU_ITEMS（ApplicantSheetLayout.gs）から作る。「はじめに」のメニューの説明も同じ一覧から作る
  const menu = SpreadsheetApp.getUi().createMenu('応募者管理');
  MENU_ITEMS.forEach(function(item) {
    if (item.sep) menu.addSeparator();
    menu.addItem(item.label, item.fn);
  });
  menu.addToUi();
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

/** 担当者操作：実行前に件数と内容を確認してから実行する */
function menuRunStaffOperations() {
  const ui = SpreadsheetApp.getUi();
  let preview;
  try {
    // 書き込みが許可されていなければ、確認画面を出す前に知らせる
    assertGASWriteEnabled_('runStaffOperations');
    preview = previewStaffOperations_();
  } catch (e) {
    ui.alert('担当者操作', '実行できませんでした：\n' + (e && e.message ? e.message : e), ui.ButtonSet.OK);
    return null;
  }
  if (preview.count === 0) {
    ui.alert('担当者操作', '実行する操作がありません。\n「要対応」シートの「操作」列で操作を選んでから実行してください。', ui.ButtonSet.OK);
    return null;
  }
  const answer = ui.alert('担当者操作の確認', preview.lines.join('\n'), ui.ButtonSet.YES_NO);
  if (answer !== ui.Button.YES) {
    ui.alert('担当者操作', '実行を取りやめました（何も変更していません）。', ui.ButtonSet.OK);
    return null;
  }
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
    return { lines: [
      '作成したシート：' + (created.length ? created.join('、') : 'なし'),
      'シートの見た目（並び順・色・列幅・折り返し）を整えました。',
      '版：' + APP_VERSION
    ] };
  });
}

function menuStartSchedule() {
  return runMenuAction_('定期実行の開始', gasStartScheduledIntake);
}

function menuStopSchedule() {
  return runMenuAction_('定期実行の停止', gasStopScheduledIntake);
}

function menuScheduleStatus() {
  return runMenuAction_('定期実行の状態', gasScheduleStatus);
}

function menuMigrateSheetLayout() {
  return runMenuAction_('シート構成の移行', gasMigrateSheetLayout);
}

function menuCreateApplicationForm() {
  return runMenuAction_('Googleフォームを作成', function() {
    const result = gasCreateApplicationForm();
    return { lines: [
      '応募フォームを作成しました。',
      '回答用URL：' + result.publishedUrl,
      '編集用URL：' + result.editUrl,
      '職種の選択肢：' + result.choices.join('、'),
      '',
      '※ 回答はすぐにはシートに反映されません。「取り込み・返信を実行」（本番では定期実行）のときに取り込まれます。'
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
