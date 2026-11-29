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
