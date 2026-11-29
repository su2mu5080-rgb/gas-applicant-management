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
