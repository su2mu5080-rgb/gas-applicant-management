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
