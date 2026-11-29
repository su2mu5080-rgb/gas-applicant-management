/**
 * 顧客向けの表示用シート・書式・旧レイアウト移行のテスト
 * ローカル検証専用（純粋関数のみ。スプレッドシートにはアクセスしない）
 */
function runApplicantViewsTests() {
  const t = createTestSuite_('顧客向けシートテスト');

  const s = createApplicantStore_({ clock: function() { return '2026-11-21T12:00:00+09:00'; } });
  processIncomingMails_(s, getDemoMails_(), { jobMaster: getDemoJobMaster_() });
  enqueueReplies_(s, normalizeReplySettings_({}));
  s.displaySettings = { replyMode: '下書き' };

  // ---------------- 表示の言葉 ----------------
  t.check('日時：日本時間で表示', formatJst_('2026-11-21T03:05:00.000Z'), '2026/11/21 12:05');
  t.check('日時：+09:00 表記も同じ表示', formatJst_('2026-11-21T12:05:00+09:00'), '2026/11/21 12:05');
  t.check('日時：読めない値は空欄', formatJst_('不明'), '');
  t.check('受付窓口：フォーム', displayChannel_('form-abc'), '応募フォーム');
  t.check('受付窓口：メール', displayChannel_('demo-msg-001'), 'メール');
  t.check('状況：確認待ちは要対応と理由',
    displayApplicationStatus_({ reviewStatus: REVIEW_STATUS.PENDING, decision: '担当者確認待ち：氏名不一致' }),
    '要対応：同じメールアドレスで氏名が違います');
  t.check('状況：却下', displayApplicationStatus_({ reviewStatus: REVIEW_STATUS.REJECTED }), '対象外（却下）');
  t.check('種類：送信IDは返信の確認', todoKindOfTarget_('S012'), '返信の確認');
  t.check('種類：エラーIDは取り込みエラー', todoKindOfTarget_('X001'), '取り込みエラー');
  t.check('種類：応募ID・確認IDは応募の確認', todoKindOfTarget_('E004') + todoKindOfTarget_('R001'), '応募の確認応募の確認');

  // ---------------- 要対応 ----------------
  const todo = buildTodoItems_(s);
  t.check('要対応：確認待ち＋取り込みエラー', todo.length,
    getPendingReviews_(s).length + s.intakeErrors.filter(function(e) { return e.status === '未対応'; }).length);
  t.check('要対応：受付の古い順', todo.every(function(item, i) {
    return i === 0 || todo[i - 1].sortKey <= item.sortKey;
  }), true);
  t.check('要対応：内部の状態名を出さない', todo.every(function(item) {
    return String(item.detail).indexOf('担当者確認待ち：') === -1;
  }), true);
  const e004 = todo.find(function(item) { return item.targetId === 'E004'; });
  t.check('要対応：再応募は前回の応募を表示', e004.detail.indexOf('前回の応募：E001（') !== -1, true);
  t.check('要対応：前回の応募の受付日時と状況', /E001（\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}・受付済み）/.test(e004.detail), true);
  const r001 = todo.find(function(item) { return item.targetId === 'R001'; });
  t.check('要対応：氏名不一致では「前回の応募」と断定しない', r001.detail.indexOf('同じメール・同じ案件の応募：E002') !== -1, true);
  t.check('要対応：重複の列名は役割が分かる名前', sheetHeaders_('要対応').indexOf('確認待ちの重複（承認前に片方を却下）') !== -1, true);
  const oldHeader = [sheetHeaders_('要対応').map(function(h) { return h === '確認待ちの重複（承認前に片方を却下）' ? '重複の疑い' : h; })];
  let headerError = '';
  try { assertHeaders_('要対応', oldHeader); } catch (e) { headerError = e.message; }
  t.check('要対応：以前の列名でも読み込める（初期設定で書き換えるまで）', headerError, '');
  t.check('書式：表示用シートだけ見出しを書き直す',
    buildSheetFormatPlan_().filter(function(f) { return f.rewriteHeader; }).map(function(f) { return f.name; }).join(),
    'はじめに,要対応,応募者一覧,困ったとき');
  t.check('要対応：選べる操作を表示', todo[0].allowedActions.length > 0, true);
  s.outbox[0].status = OUTBOX_STATUS.UNKNOWN;
  const withReply = buildTodoItems_(s);
  const replyItem = withReply.find(function(item) { return item.kind === '返信の確認'; });
  t.check('要対応：返信の要確認を追加', withReply.length, todo.length + 1);
  t.check('要対応：返信は応募者名と宛先を表示', !!replyItem.name && replyItem.email === s.outbox[0].to, true);
  s.outbox[0].status = OUTBOX_STATUS.DRAFTED;

  // ---------------- 応募者一覧 ----------------
  const list = buildApplicantListItems_(s);
  t.check('応募者一覧：全ての応募（確認待ちキューを含む）', list.length, s.applications.length + s.reviewQueue.length);
  t.check('応募者一覧：新しい順', list.every(function(row, i) {
    return i === 0 || list[i - 1].sortKey >= row.sortKey;
  }), true);
  t.check('応募者一覧：キューの応募は応募者IDが未確定',
    list.filter(function(r) { return r.applicantId === '（確認後に決定）'; }).length, s.reviewQueue.length);

  // ---------------- はじめに ----------------
  const home = buildHomeItems_(s);
  t.check('はじめに：要対応の件数', home[0].value.indexOf(todo.length + '件') === 0, true);
  t.check('はじめに：返信の方法', home.find(function(r) { return r.label === '返信の方法'; }).value.indexOf('下書き') === 0, true);
  t.check('はじめに：同じデータなら同じ内容（毎回書き込まない）',
    JSON.stringify(buildHomeItems_(s)), JSON.stringify(home));

  // ---------------- 書式の計画 ----------------
  const formats = buildSheetFormatPlan_();
  const byName = {};
  formats.forEach(function(f) { byName[f.name] = f; });
  t.check('書式：全12シート', formats.length, 12);
  t.check('書式：はじめにが先頭', formats[0].name, 'はじめに');
  t.check('書式：システム用だけ非表示', formats.filter(function(f) { return f.hidden; }).every(function(f) {
    return isSystemSheet_(f.name);
  }) && formats.filter(function(f) { return f.hidden; }).length, 5);
  t.check('書式：顧客が入力するシートは保護しない',
    [byName['要対応'].protect, byName['募集案件'].protect, byName['設定'].protect].join(), 'false,false,false');
  t.check('書式：要対応の入力列は右端の5列', byName['要対応'].inputColumns.count, 5);
  t.check('書式：プルダウンは操作列', byName['要対応'].choiceColumn, sheetHeaders_('要対応').indexOf('操作') + 1);
  t.check('書式：色分けの式は種類の列を参照', byName['要対応'].rowColorRules[0].formula, '=$B2="応募の確認"');
  t.check('書式：列幅は列の数だけ', byName['応募者一覧'].widths.length, sheetHeaders_('応募者一覧').length);
  t.check('書式：はじめには左寄せ（日時が右端に隠れない）', byName['はじめに'].leftAlign && !byName['応募者一覧'].leftAlign, true);
  t.check('書式：顧客が見るシートは折り返して全文を表示',
    formats.filter(function(f) { return f.wrap; }).map(function(f) { return f.name; }).join(),
    'はじめに,要対応,応募者一覧,募集案件,設定,操作履歴,困ったとき');
  // ---------------- はじめに：操作フロー図 ----------------
  const guide = buildHomeFlowGuide_();
  t.check('フロー図：D列から描く（A〜B列の要約と重ならない）', guide.startColumn > HOME_SUMMARY_WIDTHS.length + 1, true);
  t.check('フロー図：全ての行が同じ列数', guide.rows.every(function(r) { return r.length === guide.widths.length; }), true);
  t.check('フロー図：手順は①〜⑤', guide.rows[1].filter(function(c, i) { return i % 2 === 0; })
    .map(function(c) { return c.charAt(0); }).join(''), '①②③④⑤');
  t.check('フロー図：箱の間に矢印', guide.rows[1][1], '→');
  const caseRows = guide.rows.filter(function(r, i) { return guide.styles[i] === 'case'; });
  t.check('フロー図：要対応の3種類すべてを説明',
    Object.keys(TODO_KIND_COLORS).every(function(kind) { return caseRows.some(function(r) { return r[0] === kind; }); }), true);
  t.check('フロー図：「内容」の表示は実際の表示と同じ言葉',
    Object.keys(DISPLAY_REASON).every(function(k) {
      return caseRows.some(function(r) { return r[2] === DISPLAY_REASON[k]; });
    }), true);
  const allOps = caseRows.map(function(r) { return r[6]; }).join('\n');
  t.check('フロー図：プルダウンの全ての操作を説明',
    STAFF_OPERATION_CHOICES.every(function(op) { return allOps.indexOf('「' + op + '」') !== -1; }), true);
  t.check('フロー図：見出しの列名は実際の列名', ['同じメールの応募者ID', '紐付け先応募者ID', '入力案件ID', '操作理由']
    .every(function(h) { return sheetHeaders_('要対応').indexOf(h) !== -1 && JSON.stringify(guide.rows).indexOf(h) !== -1; }), true);
  t.check('フロー図：種類の色は要対応シートと同じ',
    flowGuideBackgrounds_(guide)[guide.styles.indexOf('case')][0], TODO_KIND_COLORS['応募の確認']);
  t.check('フロー図：矢印の列は背景なし', flowGuideBackgrounds_(guide)[1][1], null);
  // ---------------- 入力例 ----------------
  const exampleRows = guide.rows.filter(function(r, i) { return guide.styles[i] === 'example'; });
  t.check('入力例：成功とエラーの両方を示す', exampleRows.some(function(r) { return r[8].indexOf('完了：') === 0; }) &&
    exampleRows.some(function(r) { return r[8].indexOf('エラー：') === 0; }), true);
  t.check('入力例：操作はプルダウンにある操作', exampleRows.every(function(r) {
    return STAFF_OPERATION_CHOICES.indexOf(r[4]) !== -1;
  }), true);
  t.check('入力例：「内容」は実際の表示と同じ言葉', exampleRows.every(function(r) {
    return Object.keys(DISPLAY_REASON).some(function(k) { return DISPLAY_REASON[k] === r[2]; }) ||
      r[2] === '返信が届いたか確認できません';
  }), true);
  // 処理結果の例は実際のメッセージと同じ（操作を実際に実行して確かめる）
  const ex = createApplicantStore_({ clock: function() { return '2026-11-21T12:00:00+09:00'; } });
  processIncomingMails_(ex, getDemoMails_(), { jobMaster: getDemoJobMaster_() });
  const exResults = applyStaffOperations_(ex, [
    { sheet: '要対応', targetId: 'R001', action: '承認：既存応募者に紐付け', applicantId: 'A002', reason: '本人確認済み' },
    { sheet: '要対応', targetId: 'R002', action: '案件ID設定', jobId: 'JOB-101' },
    { sheet: '要対応', targetId: 'E004', action: '却下', reason: '重複' }
  ], { actor: 'test' });
  t.check('入力例：処理結果の文言は実際の結果と同じ', exResults.map(function(r) { return formatOperationResult_(r); }).join('|'),
    exampleRows.slice(0, 3).map(function(r) { return r[8]; }).join('|'));
  t.check('入力例：エラーの文言も実際と同じ', exampleRows[4][8].indexOf(formatOperationResult_(
    applyStaffOperations_(ex, [{ sheet: '要対応', targetId: 'E004', action: '承認：通常', reason: '' }], { actor: 't' })[0]
  ).replace(/：.*$/, '')) === 0, true);

  // ---------------- 見出しのメモ・プルダウンの説明 ----------------
  t.check('メモ：要対応の入力列すべてに入力例', byName['要対応'].notes.length, 5);
  t.check('メモ：列番号は実際の見出しの位置', byName['要対応'].notes.every(function(n) { return n.column > 0; }) &&
    byName['募集案件'].notes.every(function(n) { return n.column > 0; }), true);
  t.check('メモ：例を含む', byName['要対応'].notes.every(function(n) { return n.text.indexOf('例：') !== -1 || n.text.indexOf('入力不要') !== -1; }), true);
  t.check('メモ：募集案件の4列すべて', byName['募集案件'].notes.length, 4);
  t.check('プルダウン：選んだときの説明', byName['要対応'].choiceHelp.indexOf('担当者操作を実行') !== -1, true);
  t.check('設定：説明に入力例', SETTING_ROWS.filter(function(r) { return r.note.indexOf('例：') !== -1; }).length >= 9, true);

  // ---------------- 困ったとき ----------------
  const trouble = buildTroubleshootingItems_();
  t.check('困ったとき：20件以上の症状', trouble.length >= 20, true);
  t.check('困ったとき：全て原因と対処がある', trouble.every(function(r) { return r.symptom && r.cause && r.action; }), true);
  t.check('困ったとき：安全ロックの解除方法は書かない（導入担当者に連絡）',
    trouble.filter(function(r) { return r.symptom.indexOf('安全ロック') !== -1; }).every(function(r) {
      return r.action.indexOf('導入担当者') !== -1 && r.action.indexOf('VERIFY_') === -1;
    }), true);
  t.check('困ったとき：メニュー名は実際のメニューと同じ',
    ['取り込み・返信を実行', '担当者操作を実行', '取り込みのドライラン（変更なし）', '初期設定（シート作成・見た目を整える）',
      'シート構成を新しくする（移行）', '応募フォームの職種を更新'].every(function(m) {
      return JSON.stringify(TROUBLESHOOTING_ROWS).indexOf('「' + m + '」') !== -1 || JSON.stringify(TROUBLESHOOTING_ROWS).indexOf(m) !== -1;
    }), true);
  // 実際に操作して、表示されるエラーが「困ったとき」の表示と同じか確かめる
  const tr = createApplicantStore_({ clock: function() { return '2026-11-21T12:00:00+09:00'; } });
  processIncomingMails_(tr, getDemoMails_(), { jobMaster: getDemoJobMaster_() });
  const trResults = applyStaffOperations_(tr, [
    { sheet: '要対応', targetId: 'E004', action: '承認：通常', reason: '' },
    { sheet: '要対応', targetId: 'E004', action: '取消', reason: 'x' },
    { sheet: '要対応', targetId: 'R001', action: '承認：既存応募者に紐付け', applicantId: 'A999', reason: 'x' }
  ], { actor: 't' }).map(function(r) { return formatOperationResult_(r); });
  const troubleText = JSON.stringify(TROUBLESHOOTING_ROWS);
  t.check('困ったとき：理由なしのエラー表示が一致', troubleText.indexOf(trResults[0]) !== -1, true);
  t.check('困ったとき：使えない操作のエラー表示が一致', trResults[1].indexOf('では使えない操作です') !== -1, true);
  t.check('困ったとき：存在しない応募者IDのエラー表示が一致', troubleText.indexOf(trResults[2]) !== -1, true);
  // ---------------- 取り込みエラーを対象外にする ----------------
  const dm = createApplicantStore_({ clock: function() { return '2026-11-21T12:00:00+09:00'; } });
  processIncomingMails_(dm, getDemoMails_(), { jobMaster: getDemoJobMaster_() });
  const errorId = dm.intakeErrors[0].errorId;
  const noReason = applyStaffOperations_(dm, [{ sheet: '要対応', targetId: errorId, action: '対象外にする', reason: '' }], { actor: 't' })[0];
  t.check('対象外：理由がなければ拒否', noReason.success, false);
  const dismissed = applyStaffOperations_(dm, [{ sheet: '要対応', targetId: errorId, action: '対象外にする', reason: '営業メール' }], { actor: 't' })[0];
  t.check('対象外：成功', dismissed.success, true);
  t.check('対象外：状態は「対象外」', dm.intakeErrors[0].status, INTAKE_ERROR_STATUS.DISMISSED);
  t.check('対象外：要対応に出ない', buildTodoItems_(dm).some(function(i) { return i.targetId === errorId; }), false);
  t.check('対象外：操作履歴に記録', dm.auditLog[dm.auditLog.length - 1].action, '対象外にする');
  const before = dm.applications.length + dm.reviewQueue.length + dm.intakeErrors.length;
  processIncomingMails_(dm, getDemoMails_(), { jobMaster: getDemoJobMaster_() });
  t.check('対象外：再実行しても取り込まない', dm.applications.length + dm.reviewQueue.length + dm.intakeErrors.length, before);
  t.check('対象外：状態は変わらない', dm.intakeErrors[0].status, INTAKE_ERROR_STATUS.DISMISSED);
  const errMail = getDemoMails_().find(function(m) { return normalizeIdentifier_(m.messageId) === dm.intakeErrors[0].messageId; });
  t.check('対象外：Gmailの「取り込みエラー」ラベルを外す', planThreadLabels_(dm,
    [Object.assign({}, errMail, { threadLabels: ['応募管理/取り込みエラー'] })], normalizeReplySettings_({}))
    .some(function(p) { return p.remove.indexOf('応募管理/取り込みエラー') !== -1; }), true);
  const again = applyStaffOperations_(dm, [{ sheet: '要対応', targetId: errorId, action: '再取り込み許可', reason: 'x' }], { actor: 't' })[0];
  t.check('対象外：対象外にした後は再取り込み許可できない', again.success, false);

  // ---------------- 応募者一覧：元のメールへのリンク ----------------
  t.check('リンク：GmailのメッセージIDならリンクの式', gmailLinkFormula_('1a1fdf12284c8a43'),
    '=HYPERLINK("https://mail.google.com/mail/#all/1a1fdf12284c8a43","メールを開く")');
  t.check('リンク：英数字以外を含むIDでは式を作らない（数式インジェクション対策）',
    gmailLinkFormula_('1a1f"),IMPORTXML("http://x') + gmailLinkFormula_('=1+1') + gmailLinkFormula_(''), '');
  const linkList = buildApplicantListItems_(s);
  t.check('リンク：フォームの応募は空欄', linkList.filter(function(r) { return r.channel === '応募フォーム'; })
    .every(function(r) { return r.mailLink === ''; }), true);
  t.check('リンク：列の値は式（valueToCell_）', valueToCell_('1a1fdf12284c8a43', { key: 'mailLink', type: 'gmailLink' }).indexOf('=HYPERLINK(') === 0, true);
  t.check('書式：応募者一覧に絞り込みボタン', byName['応募者一覧'].filter && !byName['要対応'].filter, true);

  // ---------------- 要対応のお知らせ（1日1回） ----------------
  const noticeSettings = normalizeReplySettings_({ noticeRecipient: 'tantou@example.com', noticeHour: '9' });
  const at = function(iso) { return Date.parse(iso); };
  t.check('お知らせ：通知先が空なら送らない', planTodoNotice_(s, normalizeReplySettings_({}), at('2026-11-26T10:00:00+09:00'), '').send, false);
  t.check('お知らせ：通知の時刻前は送らない', planTodoNotice_(s, noticeSettings, at('2026-11-26T08:59:00+09:00'), '').reason, '通知の時刻前');
  const notice = planTodoNotice_(s, noticeSettings, at('2026-11-26T09:05:00+09:00'), '2026-11-25', 'https://example.com/sheet');
  t.check('お知らせ：時刻を過ぎて今日まだなら送る', notice.send, true);
  t.check('お知らせ：日付は日本時間', notice.date, '2026-11-26');
  t.check('お知らせ：件名に件数', notice.subject, '【応募者管理】要対応が' + buildTodoItems_(s).length + '件あります');
  t.check('お知らせ：本文に一覧とURL', notice.body.indexOf('R001') !== -1 && notice.body.indexOf('https://example.com/sheet') !== -1, true);
  t.check('お知らせ：本文にメールアドレスを載せない', notice.body.indexOf('@example.com') === -1 || notice.body.indexOf(s.reviewQueue[0].email) === -1, true);
  t.check('お知らせ：同じ日は2回送らない', planTodoNotice_(s, noticeSettings, at('2026-11-26T15:00:00+09:00'), '2026-11-26').reason, '今日は送信済み');
  t.check('お知らせ：日本時間の日付の境目（UTCでは前日）', planTodoNotice_(s, noticeSettings, at('2026-11-26T23:30:00+09:00'), '2026-11-25').date, '2026-11-26');
  const emptyStore = createApplicantStore_({ clock: function() { return '2026-11-21T12:00:00+09:00'; } });
  t.check('お知らせ：要対応がなければ送らない', planTodoNotice_(emptyStore, noticeSettings, at('2026-11-26T10:00:00+09:00'), '').reason, '要対応なし');
  t.check('お知らせ：通知先の形式が不正なら送らない', normalizeReplySettings_({ noticeRecipient: 'abc' }).noticeRecipient, '');
  t.check('お知らせ：通知の時刻が範囲外なら既定の9時', normalizeReplySettings_({ noticeHour: '25' }).noticeHour, 9);

  t.check('はじめに：困ったときシートへの案内', buildHomeItems_(s).some(function(r) { return r.label === '困ったとき'; }), true);

  // ---------------- 色と記号の意味（凡例） ----------------
  const legendGuide = buildHomeFlowGuide_();
  const legendRows = legendGuide.rows.filter(function(r, i) { return legendGuide.styles[i] === 'legend'; });
  t.check('凡例：はじめにに載せる', legendRows.length, FLOW_GUIDE_LEGEND.length);
  const listRules = byName['応募者一覧'].rowColorRules.map(function(r) { return r.color; });
  const todoRules = byName['要対応'].rowColorRules.map(function(r) { return r.color; });
  const legendColors = FLOW_GUIDE_LEGEND.map(function(l) { return l.color; });
  t.check('凡例：応募者一覧の行の色を全て説明', listRules.every(function(c) { return legendColors.indexOf(c) !== -1; }), true);
  t.check('凡例：要対応の行の色を全て説明', todoRules.every(function(c) { return legendColors.indexOf(c) !== -1; }), true);
  t.check('凡例：入力列の色を説明', legendColors.indexOf(INPUT_COLUMN_COLOR) !== -1, true);
  t.check('凡例：顧客が見るシートのタブの色を全て説明', formats.filter(function(f) { return !f.hidden; }).every(function(f) {
    return legendColors.indexOf(f.tabColor) !== -1;
  }), true);
  t.check('凡例：見本の色は背景に反映', flowGuideBackgrounds_(legendGuide)[legendGuide.legend[0].row][0], FLOW_GUIDE_LEGEND[0].color);
  t.check('凡例：説明は右の列を結合して表示', legendGuide.partialMerges.filter(function(m) { return m.offset === 2; }).length, FLOW_GUIDE_LEGEND.length);
  const menuGuideRows = legendGuide.rows.filter(function(r, i) { return legendGuide.styles[i] === 'menu'; });
  t.check('メニューの説明：全ての項目を説明', menuGuideRows.map(function(r) { return r[2]; }).sort().join(), MENU_ITEMS.map(function(m) { return m.label; }).sort().join());
  t.check('メニューの説明：毎日使うものが先頭', menuGuideRows[0][0], '毎日使う');
  t.check('メニューの説明：全ての項目に説明と使うとき', MENU_ITEMS.every(function(m) { return m.text && m.when && MENU_GROUPS.some(function(g) { return g.name === m.group; }); }), true);
  t.check('凡例：非表示のシート・隠した列・保護も説明', ['見えないシート', '見えない列', 'タブの鍵マーク'].every(function(l) {
    return FLOW_GUIDE_LEGEND.some(function(x) { return x.label === l; });
  }), true);
  t.check('メモ：応募者一覧の「状況」に色の意味', byName['応募者一覧'].notes.some(function(n) {
    return n.column === sheetHeaders_('応募者一覧').indexOf('状況') + 1 && n.text.indexOf('灰色') !== -1;
  }), true);

  t.check('書式：はじめにの左側は図のため狭くする', byName['はじめに'].widths.join(), HOME_SUMMARY_WIDTHS.join());
  t.check('書式：列番号の英字（27列目はAA）', columnLetter_(27), 'AA');

  // ---------------- 旧レイアウトからの移行計画 ----------------
  function legacySheets() {
    const out = {};
    out['応募者マスター'] = [sheetHeaders_(SHEET_NAMES.APPLICANTS)];
    out['応募履歴'] = [sheetHeaders_(SHEET_NAMES.APPLICATIONS)];
    out['確認待ちキュー'] = [sheetHeaders_(SHEET_NAMES.REVIEW)];
    out['返信管理'] = [sheetHeaders_(SHEET_NAMES.OUTBOX).concat(['操作', '操作理由', '処理結果']),
      sheetHeaders_(SHEET_NAMES.OUTBOX).map(function() { return 'x'; }).concat(['', '', '完了：前回'])];
    out['取り込みエラー'] = [sheetHeaders_(SHEET_NAMES.INTAKE_ERRORS).concat(['操作', '操作理由', '処理結果'])];
    out['案件マスター'] = [sheetHeaders_(SHEET_NAMES.JOBS)];
    out['操作履歴'] = [sheetHeaders_(SHEET_NAMES.AUDIT)];
    out['設定'] = [sheetHeaders_(SHEET_NAMES.SETTINGS)];
    out['確認待ち一覧'] = [['種別', '対象ID', '操作', '紐付け先応募者ID', '入力案件ID', '操作理由', '処理結果']];
    return out;
  }
  const plan = buildLayoutMigrationPlan_(legacySheets());
  t.check('移行計画：実行できる', plan.ok, true);
  t.check('移行計画：6シートの名前を変える', plan.renames.length, 6);
  t.check('移行計画：返信と取り込みエラーの操作列を削除', plan.deleteColumns.map(function(d) {
    return d.sheet + ':' + d.start + '+' + d.count;
  }).join(','), 'システム_返信:' + (sheetHeaders_(SHEET_NAMES.OUTBOX).length + 1) + '+3,システム_取り込みエラー:' +
    (sheetHeaders_(SHEET_NAMES.INTAKE_ERRORS).length + 1) + '+3');
  t.check('移行計画：確認待ち一覧を削除', plan.deleteSheets.join(), '確認待ち一覧');

  const done = {};
  SHEET_ORDER.forEach(function(n) { done[n] = [sheetHeaders_(n)]; });
  t.check('移行計画：新しい構成なら何もしない', buildLayoutMigrationPlan_(done).needed, false);

  const pending = legacySheets();
  pending['確認待ち一覧'].push(['応募履歴', 'E004', '却下', '', '', '', '']);
  const pendingPlan = buildLayoutMigrationPlan_(pending);
  t.check('移行計画：未実行の操作入力があれば中止', pendingPlan.ok, false);
  t.check('移行計画：中止の理由に行番号', pendingPlan.reason.indexOf('確認待ち一覧 2行目') !== -1, true);

  const resultOnly = legacySheets();
  resultOnly['確認待ち一覧'].push(['応募履歴', 'E004', '', '', '', '', '完了：却下しました']);
  t.check('移行計画：処理結果だけなら続行', buildLayoutMigrationPlan_(resultOnly).ok, true);

  const conflict = legacySheets();
  conflict['システム_応募履歴'] = [sheetHeaders_(SHEET_NAMES.APPLICATIONS)];
  const conflictPlan = buildLayoutMigrationPlan_(conflict);
  t.check('移行計画：新旧のシートが両方あれば中止', conflictPlan.ok, false);
  t.check('移行計画：衝突したシート名を表示', conflictPlan.reason.indexOf('応募履歴 と システム_応募履歴') !== -1, true);

  const extra = legacySheets();
  extra['返信管理'][0] = extra['返信管理'][0].concat(['メモ']);
  t.check('移行計画：想定外の列があれば中止', buildLayoutMigrationPlan_(extra).ok, false);

  t.check('旧レイアウトの判定', hasLegacySheets_(['はじめに', '確認待ち一覧']), true);
  t.check('新レイアウトは対象外', hasLegacySheets_(SHEET_ORDER), false);

  // ---------------- 表示用シートの再作成 ----------------
  const loadedLike = { writtenSignatures: { 'はじめに': 'a', '要対応': 'b', '応募者一覧': 'c', 'システム_返信': 'd' } };
  forgetViewSnapshots_(loadedLike);
  t.check('表示用シートだけ次回必ず書き込む', Object.keys(loadedLike.writtenSignatures).join(), 'システム_返信');

  return t.done();
}
