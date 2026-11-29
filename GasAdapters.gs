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
