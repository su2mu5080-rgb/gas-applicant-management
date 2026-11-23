/**
 * 担当者操作（一括実行）のテスト
 * ローカル検証専用・架空データのみ
 */
function runApplicantStaffOperationsTests() {
  const t = createTestSuite_('担当者操作（一括実行）テスト');
  const VIEW = SHEET_NAMES.REVIEW_VIEW;

  function fresh() {
    const s = createApplicantStore_();
    processIncomingMails_(s, getDemoMails_(), { jobMaster: getDemoJobMaster_() });
    return s;
  }
  function op(sheet, targetId, action, extra) {
    return Object.assign({ sheet: sheet, targetId: targetId, action: action, applicantId: '', jobId: '', reason: '' }, extra || {});
  }

  const s = fresh();
  // E004：同一案件への再応募（応募履歴側）／R001：氏名不一致／R002：案件IDなし
  const results = applyStaffOperations_(s, [
    op(VIEW, 'E004', '却下', { reason: '同一案件への重複応募' }),
    op(VIEW, 'R001', '承認：既存応募者に紐付け', { applicantId: 'A002', reason: '家族共用アドレスと確認' }),
    op(VIEW, 'R002', '案件ID設定', { jobId: 'JOB-101' })
  ], { actor: '担当者A' });

  t.check('一括：3件とも成功', results.every(function(r) { return r.success; }), true);
  t.check('却下：応募履歴側の確認待ちを操作できる', findReviewTarget_(s, 'E004').reviewStatus, '却下');
  t.check('紐付け承認：応募履歴に追加', s.applications.some(function(a) { return a.reviewId === 'R001'; }), true);
  t.check('案件ID設定：確認待ちのまま', findReviewTarget_(s, 'R002').reviewStatus, '確認待ち');
  t.check('担当者名を操作履歴に記録', s.auditLog[s.auditLog.length - 1].actor, '担当者A');

  const next = applyStaffOperations_(s, [
    op(VIEW, 'R002', '承認：新規応募者として登録', { reason: '新しい応募者' })
  ]);
  t.check('2回目：案件ID設定後に承認できる', next[0].success, true);

  // ---------------- 拒否されるべき操作 ----------------
  const d = fresh();
  const denied = applyStaffOperations_(d, [
    op(VIEW, 'R001', '承認：新規応募者として登録'),
    op(VIEW, 'R002', '承認：新規応募者として登録', { jobId: 'JOB-101', reason: '同時に設定' }),
    op(VIEW, 'E004', '取消', { reason: '誤選択' }),
    op(VIEW, 'E999', '保留', { reason: '存在しない' }),
    op(VIEW, '', '保留', { reason: 'IDなし' }),
    op(VIEW, 'R001', '承認：既存応募者に紐付け', { applicantId: 'A001', reason: '別人のIDを指定' }),
    op(SHEET_NAMES.OUTBOX, 'S999', '再処理許可', { reason: '存在しない' }),
    op(SHEET_NAMES.INTAKE_ERRORS, 'X001', '再取り込み許可')
  ]);
  t.check('拒否：承認の理由なし', denied[0].success, false);
  t.check('拒否：承認と案件ID設定の同時実行', denied[1].success, false);
  t.check('拒否：シートに合わない操作', denied[2].success, false);
  t.check('拒否：存在しない対象', denied[3].success, false);
  t.check('拒否：対象IDなし', denied[4].success, false);
  t.check('拒否：別のメールの応募者IDへの紐付け', denied[5].success, false);
  t.check('拒否：存在しない返信', denied[6].success, false);
  t.check('拒否：再取り込みの理由なし', denied[7].success, false);
  t.check('拒否：状態は一切変わらない（確認待ち3件）', getPendingReviews_(d).length, 3);
  t.check('拒否：応募者マスターは増えない', d.applicants.length, 3);
  t.check('拒否：全て操作履歴に記録',
    d.auditLog.filter(function(l) { return l.result === '拒否'; }).length, 8);

  // ---------------- 返信管理・取り込みエラーの操作 ----------------
  const r = fresh();
  enqueueReplies_(r, normalizeReplySettings_({}));
  const replyOps = applyStaffOperations_(r, [
    op(SHEET_NAMES.OUTBOX, 'S001', '取消', { reason: '応募辞退' }),
    op(SHEET_NAMES.INTAKE_ERRORS, 'X001', '再取り込み許可', { reason: '本文を確認' })
  ]);
  t.check('返信取消：成功', replyOps[0].success, true);
  t.check('返信取消：状態は取消', r.outbox[0].status, '取消');
  t.check('再取り込み許可：成功', replyOps[1].success, true);

  // ---------------- 例外が起きても他の行を処理 ----------------
  const ex = fresh();
  const original = ex.applications;
  let calls = 0;
  ex.applications = new Proxy(original, {
    get: function(target, prop) {
      if (prop === 'find' && calls++ === 0) throw new Error('ダミーの例外');
      const value = target[prop];
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
  const exResults = applyStaffOperations_(ex, [
    op(VIEW, 'E004', '保留', { reason: '1件目' }),
    op(VIEW, 'R001', '保留', { reason: '2件目' })
  ]);
  t.check('例外：1件目は失敗として記録', exResults[0].success, false);
  t.check('例外：メッセージ', exResults[0].message.indexOf('想定外のエラー') === 0, true);
  t.check('例外：2件目は処理を続ける', exResults[1].success, true);

  // ---------------- 表示用の集計 ----------------
  const lines = summarizeStaffResults_(results);
  t.check('集計：見出し行', lines[0], '担当者操作：3件（成功3件／エラー0件）');

  return t.done();
}
