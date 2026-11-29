/**
 * シート構成・相互変換のテスト
 * ローカル検証専用（2次元配列のみを扱い、スプレッドシートにはアクセスしない）
 */
function runApplicantSheetSchemaTests() {
  const t = createTestSuite_('シート変換テスト');

  /** storeToTables_() の結果を、見出し付きの tables（getValues()の形）に組み立てる */
  function toTables(plan, previousTables) {
    const tables = {};
    Object.keys(SHEET_SCHEMAS).forEach(function(name) {
      const header = [sheetHeaders_(name)];
      if (plan.replace[name]) {
        tables[name] = header.concat(plan.replace[name]);
      } else if (plan.append[name]) {
        const prev = previousTables && previousTables[name] ? previousTables[name] : header;
        tables[name] = prev.concat(plan.append[name]);
      } else {
        tables[name] = previousTables && previousTables[name] ? previousTables[name] : header;
      }
    });
    return tables;
  }

  // 架空データで store を作る
  const s = createApplicantStore_({ clock: function() { return '2026-11-21T12:00:00+09:00'; } });
  processIncomingMails_(s, getDemoMails_(), { jobMaster: getDemoJobMaster_() });
  processApplicantReviewLocal_(s, 'R001', '保留', '=HYPERLINK("http://example.com")', { actor: '担当者A' });
  const settings = normalizeReplySettings_({});
  enqueueReplies_(s, settings);

  // ---------------- 往復変換 ----------------
  const plan = storeToTables_(s);
  const tables = toTables(plan);
  tables[SHEET_NAMES.SETTINGS] = buildInitialSheetLayout_()[SHEET_NAMES.SETTINGS];
  tables[SHEET_NAMES.JOBS] = [sheetHeaders_(SHEET_NAMES.JOBS)].concat(
    getDemoJobMaster_().map(function(j) { return [j.jobId, j.jobName, j.subjectKeyword, j.active]; })
  );

  const loaded = tablesToStore_(tables);
  const ls = loaded.store;

  function pick(items, keys) {
    return JSON.stringify(items.map(function(item) {
      const o = {};
      // シートは undefined を保存できないため、未設定は空文字として比較する
      keys.forEach(function(k) { o[k] = item[k] === undefined || item[k] === null ? '' : item[k]; });
      return o;
    }));
  }

  t.check('往復：応募者マスター', pick(ls.applicants, ['applicantId', 'name', 'email']),
    pick(s.applicants, ['applicantId', 'name', 'email']));
  const appKeys = ['applicationId', 'applicantId', 'name', 'email', 'job', 'jobId', 'messageId',
    'decision', 'reviewStatus', 'replyStatus', 'receivedAt', 'intakeNote', 'reviewHistory'];
  t.check('往復：応募履歴', pick(ls.applications, appKeys), pick(s.applications, appKeys));
  const reviewKeys = ['reviewId', 'name', 'email', 'jobId', 'decision', 'reviewStatus', 'reviewReason', 'reviewHistory'];
  t.check('往復：確認待ち', pick(ls.reviewQueue, reviewKeys), pick(s.reviewQueue, reviewKeys));
  const outKeys = ['outboxId', 'applicationId', 'to', 'subject', 'body', 'status', 'attempts'];
  t.check('往復：返信管理', pick(ls.outbox, outKeys), pick(s.outbox, outKeys));
  t.check('往復：取り込みエラー', pick(ls.intakeErrors, ['errorId', 'messageId', 'reason', 'status']),
    pick(s.intakeErrors, ['errorId', 'messageId', 'reason', 'status']));
  t.check('往復：操作履歴', ls.auditLog.length, s.auditLog.length);
  t.check('往復：操作履歴の変更前（JSON）',
    JSON.stringify(ls.auditLog[ls.auditLog.length - 1].after),
    JSON.stringify(s.auditLog[s.auditLog.length - 1].after));
  t.check('往復：試行回数は数値', typeof ls.outbox[0].attempts, 'number');
  t.check('往復：採番を復元（次の応募者ID）', ls.nextApplicantNumber, s.nextApplicantNumber);
  t.check('往復：採番を復元（次の送信ID）', ls.nextOutboxNumber, s.nextOutboxNumber);
  t.check('往復：案件マスター', loaded.jobMaster.length, 4);
  t.check('往復：案件マスターの有効フラグ', loaded.jobMaster[3].active, false);
  t.check('往復：設定の既定値（下書き）', loaded.settings.replyMode, '下書き');

  // ---------------- 数式インジェクション対策 ----------------
  const reviewRows = plan.replace[SHEET_NAMES.REVIEW];
  const reasonCol = sheetHeaders_(SHEET_NAMES.REVIEW).indexOf('最新の理由');
  t.check('数式対策：=で始まる値は文字列として書き込む', reviewRows[0][reasonCol].indexOf("'=") === 0, true);
  t.check('数式対策：読み込み時に元の値へ戻す', ls.reviewQueue[0].reviewReason, '=HYPERLINK("http://example.com")');

  // ---------------- 操作履歴は追記のみ ----------------
  const afterLoad = storeToTables_(ls);
  t.check('追記：読み込み直後は追記なし', afterLoad.append[SHEET_NAMES.AUDIT].length, 0);
  processApplicantReviewLocal_(ls, 'R001', '保留', '再確認', { actor: '担当者B' });
  const afterOp = storeToTables_(ls);
  t.check('追記：新しい操作の1件のみ追記', afterOp.append[SHEET_NAMES.AUDIT].length, 1);
  t.check('追記：操作履歴は全件書き換えの対象外', afterOp.replace[SHEET_NAMES.AUDIT], undefined);
  markStorePersisted_(ls);
  t.check('追記：保存後は追記位置が進む', storeToTables_(ls).append[SHEET_NAMES.AUDIT].length, 0);

  // ---------------- 要対応シートと操作列 ----------------
  const viewName = SHEET_NAMES.REVIEW_VIEW;
  const viewHeaders = sheetHeaders_(viewName);
  const col = function(h) { return viewHeaders.indexOf(h); };
  const view = tables[viewName];
  const openErrors = ls.intakeErrors.filter(function(e) { return e.status === INTAKE_ERROR_STATUS.OPEN; }).length;
  t.check('要対応：確認待ちと取り込みエラーを全て表示', view.length - 1, getPendingReviews_(ls).length + openErrors);
  t.check('要対応：応募履歴側の確認待ちも含む',
    view.some(function(r) { return /^E\d+$/.test(r[col('対象ID')]) && r[col('種類')] === '応募の確認'; }), true);
  t.check('要対応：受付日時は日本時間の表示',
    /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/.test(view[1][col('受付日時')]), true);
  const mismatchRow = view.find(function(r) { return r[col('対象ID')] === 'R001'; });
  t.check('要対応：同じメールの応募者IDを表示（紐付け先の候補）', mismatchRow[col('同じメールの応募者ID')], 'A002');
  t.check('要対応：内容は平易な言葉', mismatchRow[col('内容')].indexOf('担当者確認待ち') === -1, true);

  const editedView = view.map(function(r) { return r.slice(); });
  const rowE4 = editedView.findIndex(function(r) { return r[col('対象ID')] === 'E004'; });
  const rowR1 = editedView.findIndex(function(r) { return r[col('対象ID')] === 'R001'; });
  const rowR2 = editedView.findIndex(function(r) { return r[col('対象ID')] === 'R002'; });
  editedView[rowE4][col('操作')] = '却下';
  editedView[rowE4][col('操作理由')] = '入力中の理由';
  editedView[rowR1][col('操作')] = '承認：既存応募者に紐付け';
  editedView[rowR1][col('紐付け先応募者ID')] = 'A002';
  editedView[rowR1][col('操作理由')] = '本人確認済み';
  editedView[rowR2][col('操作')] = '案件ID設定';
  editedView[rowR2][col('入力案件ID')] = 'ＪＯＢ－１０１';

  const carried = storeToTables_(ls, { '要対応': editedView }).replace[viewName];
  const carriedE4 = carried.find(function(r) { return r[0] === 'E004'; });
  t.check('入力引き継ぎ：保存しても担当者の入力を消さない', carriedE4[col('操作')], '却下');
  t.check('入力引き継ぎ：理由も保持', carriedE4[col('操作理由')], '入力中の理由');

  const withInputs = tablesToStore_(Object.assign({}, tables, { '要対応': editedView }));
  t.check('入力読み込み：操作のある3行を取り出す', withInputs.staffInputs.length, 3);
  const r2Input = withInputs.staffInputs.find(function(i) { return i.targetId === 'R002'; });
  t.check('入力読み込み：シート名', r2Input.sheet, '要対応');
  t.check('入力読み込み：案件IDは半角に正規化', r2Input.jobId, 'JOB-101');

  const fakeResults = [
    { sheet: viewName, targetId: 'E004', action: '却下', success: true, message: '応募情報を却下しました' },
    { sheet: viewName, targetId: 'R001', action: '承認：既存応募者に紐付け', success: false, message: '理由が不足' }
  ];
  const afterOps = storeToTables_(ls, { '要対応': editedView }, fakeResults).replace[viewName];
  const opE4 = afterOps.find(function(r) { return r[0] === 'E004'; });
  const opR1 = afterOps.find(function(r) { return r[0] === 'R001'; });
  t.check('処理結果：成功した行は操作列を消す', opE4[col('操作')], '');
  t.check('処理結果：成功した行に結果を表示', opE4[col('処理結果')].indexOf('完了：応募情報を却下しました') === 0, true);
  t.check('処理結果：失敗した行は操作列を残す', opR1[col('操作')], '承認：既存応募者に紐付け');
  t.check('処理結果：失敗した行にエラーを表示', opR1[col('処理結果')].indexOf('エラー：理由が不足') === 0, true);

  // 返信の結果が不明（要確認）になったものも「要対応」に出し、そこで操作する
  ls.outbox[0].status = OUTBOX_STATUS.UNKNOWN;
  const replyView = [viewHeaders].concat(storeToTables_(ls).replace[viewName]);
  const replyRow = replyView.findIndex(function(r) { return r[0] === ls.outbox[0].outboxId; });
  t.check('要対応：返信の要確認を表示', replyRow > 0 && replyView[replyRow][col('種類')], '返信の確認');
  replyView[replyRow][col('操作')] = '取消';
  const replyInputs = tablesToStore_(Object.assign({}, tables, { '要対応': replyView })).staffInputs;
  t.check('要対応：返信の操作を読み込む', replyInputs.length === 1 && replyInputs[0].targetId, ls.outbox[0].outboxId);
  t.check('システム_返信：操作列はない', sheetHeaders_(SHEET_NAMES.OUTBOX).indexOf('操作'), -1);
  t.check('store には操作列を含めない',
    Object.prototype.hasOwnProperty.call(withInputs.store.outbox[0], 'inputAction'), false);

  // ---------------- 異常系 ----------------
  const broken = Object.assign({}, tables);
  broken[SHEET_NAMES.APPLICATIONS] = [['応募ID', '氏名']].concat([]);
  let headerError = '';
  try { tablesToStore_(broken); } catch (e) { headerError = e.message; }
  t.check('見出し不一致：読み込みを中止', headerError.indexOf('見出しが想定と異なります') !== -1, true);

  const missing = Object.assign({}, tables);
  delete missing[SHEET_NAMES.OUTBOX];
  let missingError = '';
  try { tablesToStore_(missing); } catch (e) { missingError = e.message; }
  t.check('シートなし：読み込みを中止', missingError.indexOf('初期設定を実行してください') !== -1, true);

  const dry = tablesToStore_({}, { allowMissing: true });
  t.check('シートなし（ドライラン）：空として読み込む', dry.store.applications.length, 0);
  t.check('シートなし（ドライラン）：設定は既定値', dry.settings.replyMode, '下書き');

  const badJson = Object.assign({}, tables);
  badJson[SHEET_NAMES.APPLICATIONS] = tables[SHEET_NAMES.APPLICATIONS].map(function(r) { return r.slice(); });
  badJson[SHEET_NAMES.APPLICATIONS][1][sheetHeaders_(SHEET_NAMES.APPLICATIONS).indexOf('理由履歴')] = '{壊れた';
  let jsonError = '';
  try { tablesToStore_(badJson); } catch (e) { jsonError = e.message; }
  t.check('壊れたJSON：読み込みを中止', jsonError.indexOf('JSONを読み取れません') !== -1, true);

  const withDate = Object.assign({}, tables);
  withDate[SHEET_NAMES.APPLICATIONS] = tables[SHEET_NAMES.APPLICATIONS].map(function(r) { return r.slice(); });
  withDate[SHEET_NAMES.APPLICATIONS][1][sheetHeaders_(SHEET_NAMES.APPLICATIONS).indexOf('受付日時')] =
    new Date('2026-11-21T03:00:00.000Z');
  t.check('日付セル：ISO文字列に変換',
    tablesToStore_(withDate).store.applications[0].receivedAt, '2026-11-21T03:00:00.000Z');

  const blankRow = Object.assign({}, tables);
  blankRow[SHEET_NAMES.APPLICANTS] = tables[SHEET_NAMES.APPLICANTS].concat([['', '', '']]);
  t.check('空行：読み飛ばす', tablesToStore_(blankRow).store.applicants.length, s.applicants.length);

  // ---------------- 初期構成 ----------------
  const layout = buildInitialSheetLayout_();
  t.check('初期構成：12シート', Object.keys(layout).length, 12);
  t.check('初期構成：並び順と同じシート', Object.keys(layout).slice().sort().join(), SHEET_ORDER.slice().sort().join());
  t.check('初期構成：設定シートに既定値', layout[SHEET_NAMES.SETTINGS].length, SETTING_ROWS.length + 1);
  const modeRow = layout[SHEET_NAMES.SETTINGS].find(function(r) { return r[0] === '返信モード'; });
  t.check('初期構成：返信モードの既定は下書き', modeRow[1], '下書き');
  const confirmRow = layout[SHEET_NAMES.SETTINGS].find(function(r) { return r[0] === '自動送信の確認'; });
  t.check('初期構成：自動送信の確認は空欄', confirmRow[1], '');

  return t.done();
}
