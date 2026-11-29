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
