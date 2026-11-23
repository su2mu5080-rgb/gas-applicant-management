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
