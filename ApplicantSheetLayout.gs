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
