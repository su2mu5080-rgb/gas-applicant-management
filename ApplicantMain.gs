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
