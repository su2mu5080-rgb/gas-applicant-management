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
