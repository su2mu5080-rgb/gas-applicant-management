/**
 * 返信管理（下書き／自動送信の切り替え）のテスト
 * ローカル検証専用・ダミーの mailer を使用（実際の下書き作成・送信なし）
 */
function runApplicantReplyManagerTests() {
  const t = createTestSuite_('返信管理テスト');

  function createFakeMailer(options) {
    const calls = [];
    const opts = options || {};
    return {
      calls: calls,
      createDraft: function(to, subject, body) {
        calls.push({ type: 'draft', to: to, subject: subject, body: body });
        if (opts.failOn && opts.failOn(calls.length)) throw new Error('ダミーの障害');
        return { id: 'draft-' + calls.length };
      },
      sendEmail: function(to, subject, body) {
        calls.push({ type: 'send', to: to, subject: subject, body: body });
        if (opts.failOn && opts.failOn(calls.length)) throw new Error('ダミーの障害');
      }
    };
  }

  function createPersist(options) {
    const opts = options || {};
    const snapshots = [];
    const fn = function(store) {
      if (opts.failOn && opts.failOn(snapshots.length + 1)) throw new Error('保存失敗');
      snapshots.push(JSON.parse(JSON.stringify(store.outbox)));
    };
    fn.snapshots = snapshots;
    return fn;
  }

  function seedStore(count) {
    const s = createApplicantStore_({ clock: function() { return '2026-11-21T12:00:00+09:00'; } });
    for (let i = 1; i <= count; i++) {
      registerApplicationLocal_(s, {
        name: '応募者' + i, email: 'user' + i + '@example.com', job: '事務スタッフ',
        jobId: 'JOB-101', messageId: 'reply-' + i
      });
    }
    return s;
  }

  // ---------------- 設定の検証 ----------------
  t.check('設定：既定は下書き', normalizeReplySettings_({}).replyMode, '下書き');
  t.check('設定：自動送信は確認がなければ下書き',
    normalizeReplySettings_({ replyMode: '自動送信' }).replyMode, '下書き');
  t.check('設定：自動送信＋確認済みで自動送信',
    normalizeReplySettings_({ replyMode: '自動送信', autoSendConfirmed: '確認済み' }).replyMode, '自動送信');
  t.check('設定：不明なモードは停止', normalizeReplySettings_({ replyMode: 'じどう' }).replyMode, '停止');
  t.check('設定：不正なテスト送信先なら停止',
    normalizeReplySettings_({ replyMode: '下書き', testRecipient: 'abc' }).replyMode, '停止');
  t.check('設定：最大件数の上限は100', normalizeReplySettings_({ maxPerRun: '500' }).maxPerRun, 100);
  t.check('設定：全角数字の最大件数', normalizeReplySettings_({ maxPerRun: '５' }).maxPerRun, 5);

  // ---------------- テンプレート ----------------
  const rendered = renderReplyTemplate_('{{氏名}}様 {{不明}}', { '氏名': '青木' });
  t.check('テンプレート：置換', rendered.text, '青木様 {{不明}}');
  t.check('テンプレート：未定義項目を検出', rendered.missing.join(','), '不明');

  const badTemplate = seedStore(1);
  const badResult = enqueueReplies_(badTemplate, normalizeReplySettings_({ bodyTemplate: '{{氏名}}様 {{面接日}}' }));
  t.check('テンプレート：未定義項目があれば登録しない', badResult.queued, 0);
  t.check('テンプレート：応募は送信待ちのまま', badTemplate.applications[0].replyStatus, '送信待ち');

  // ---------------- 返信管理への登録 ----------------
  const s = seedStore(3);
  registerApplicationLocal_(s, {
    name: '応募者1', email: 'user1@example.com', job: '事務スタッフ', jobId: 'JOB-101', messageId: 'reply-hold'
  });
  const draftSettings = normalizeReplySettings_({ companyName: 'デモ商事' });
  const queued = enqueueReplies_(s, draftSettings);
  t.check('登録：送信待ちの3件のみ登録（確認待ちは対象外）', queued.queued, 3);
  t.check('登録：応募は返信処理待ち', s.applications[0].replyStatus, '返信処理待ち');
  t.check('登録：件名にテンプレートを適用',
    s.outbox[0].subject, '【デモ商事】ご応募ありがとうございます（事務スタッフ）');
  t.check('登録：本文に氏名', s.outbox[0].body.indexOf('応募者1 様') === 0, true);

  s.applications[0].replyStatus = '送信待ち'; // 誤って状態が戻った場合を想定
  const requeue = enqueueReplies_(s, draftSettings);
  t.check('二重登録防止：同じ応募は再登録しない', requeue.queued, 0);
  t.check('二重登録防止：返信管理は3件のまま', s.outbox.length, 3);
  s.applications[0].replyStatus = '返信処理待ち';

  // ---------------- 下書きモード ----------------
  const mailer = createFakeMailer();
  const persist = createPersist();
  const draftRun = dispatchReplies_(s, draftSettings, mailer, persist, { actor: 'system' });
  t.check('下書き：3件作成', draftRun.drafted, 3);
  t.check('下書き：送信は0件', mailer.calls.filter(function(c) { return c.type === 'send'; }).length, 0);
  t.check('下書き：状態は下書き作成済み', s.outbox[0].status, '下書き作成済み');
  t.check('下書き：下書きIDを記録', s.outbox[0].draftId, 'draft-1');
  t.check('下書き：応募の返信状態も更新', s.applications[0].replyStatus, '下書き作成済み');
  t.check('下書き：処理前に「処理中」を保存している', persist.snapshots[0][0].status, '処理中');
  t.check('下書き：1件ごとに処理前後で保存（計6回）', persist.snapshots.length, 6);

  const rerun = dispatchReplies_(s, draftSettings, mailer, createPersist());
  t.check('再実行：作成済みは再処理しない', rerun.processed, 0);
  t.check('再実行：外部呼び出しは増えない', mailer.calls.length, 3);

  // ---------------- 停止モード ----------------
  const offStore = seedStore(2);
  enqueueReplies_(offStore, draftSettings);
  const offMailer = createFakeMailer();
  const offRun = dispatchReplies_(offStore, normalizeReplySettings_({ replyMode: '停止' }), offMailer, createPersist());
  t.check('停止：処理しない', offRun.processed, 0);
  t.check('停止：外部呼び出しなし', offMailer.calls.length, 0);
  t.check('停止：処理待ちのまま', offStore.outbox[0].status, '処理待ち');

  // ---------------- 自動送信モード ----------------
  const sendStore = seedStore(2);
  const sendSettings = normalizeReplySettings_({ replyMode: '自動送信', autoSendConfirmed: '確認済み' });
  enqueueReplies_(sendStore, sendSettings);
  const sendMailer = createFakeMailer();
  const sendRun = dispatchReplies_(sendStore, sendSettings, sendMailer, createPersist());
  t.check('自動送信：2件送信', sendRun.sent, 2);
  t.check('自動送信：下書きは作らない', sendMailer.calls.filter(function(c) { return c.type === 'draft'; }).length, 0);
  t.check('自動送信：状態は送信済み', sendStore.outbox[1].status, '送信済み');
  t.check('自動送信：応募の返信状態は送信済み', sendStore.applications[1].replyStatus, '送信済み');

  const forged = { ...sendSettings, autoSendConfirmed: false };
  const forgedStore = seedStore(1);
  enqueueReplies_(forgedStore, forged);
  const forgedMailer = createFakeMailer();
  dispatchReplies_(forgedStore, forged, forgedMailer, createPersist());
  t.check('自動送信：確認フラグのない設定を直接渡しても送信しない', forgedMailer.calls.length, 0);

  // ---------------- テスト送信先 ----------------
  const testStore = seedStore(2);
  const testSettings = normalizeReplySettings_({
    replyMode: '自動送信', autoSendConfirmed: 'はい', testRecipient: 'tester@example.com'
  });
  enqueueReplies_(testStore, testSettings);
  const testMailer = createFakeMailer();
  dispatchReplies_(testStore, testSettings, testMailer, createPersist());
  t.check('テスト送信先：全てテスト用アドレス宛',
    testMailer.calls.every(function(c) { return c.to === 'tester@example.com'; }), true);
  t.check('テスト送信先：件名に[テスト]', testMailer.calls[0].subject.indexOf('[テスト] ') === 0, true);
  t.check('テスト送信先：本来の宛先は保持', testStore.outbox[0].to, 'user1@example.com');
  t.check('テスト送信先：実際の宛先を記録', testStore.outbox[0].actualTo, 'tester@example.com');

  // ---------------- 最大件数 ----------------
  const limitStore = seedStore(5);
  const limitSettings = normalizeReplySettings_({ maxPerRun: 2 });
  enqueueReplies_(limitStore, limitSettings);
  const limitRun = dispatchReplies_(limitStore, limitSettings, createFakeMailer(), createPersist());
  t.check('最大件数：1回で2件まで', limitRun.processed, 2);
  t.check('最大件数：残りは処理待ち',
    limitStore.outbox.filter(function(o) { return o.status === '処理待ち'; }).length, 3);

  // ---------------- 障害時 ----------------
  const failStore = seedStore(3);
  enqueueReplies_(failStore, draftSettings);
  const failMailer = createFakeMailer({ failOn: function(n) { return n === 2; } });
  const failRun = dispatchReplies_(failStore, draftSettings, failMailer, createPersist());
  t.check('障害：失敗した1件は要確認', failStore.outbox[1].status, '要確認');
  t.check('障害：エラー内容を記録', failStore.outbox[1].error, 'ダミーの障害');
  t.check('障害：他の2件は処理を継続', failRun.drafted, 2);
  t.check('障害：要確認は次回自動で再処理しない',
    dispatchReplies_(failStore, draftSettings, failMailer, createPersist()).processed, 0);

  t.check('再処理許可：理由なしは拒否', allowReplyRetry_(failStore, 'S002', '').success, false);
  t.check('再処理許可：処理済みは対象外', allowReplyRetry_(failStore, 'S001', '確認').success, false);
  t.check('再処理許可：要確認は理由付きで許可', allowReplyRetry_(failStore, 'S002', '下書きがないことを確認').success, true);
  const retryRun = dispatchReplies_(failStore, draftSettings, createFakeMailer(), createPersist());
  t.check('再処理許可：次回の実行で1件だけ処理', retryRun.processed, 1);
  t.check('再処理許可：試行回数は2回', failStore.outbox[1].attempts, 2);

  // 処理中の保存に失敗 → 外部処理をしない
  const saveFailStore = seedStore(1);
  enqueueReplies_(saveFailStore, draftSettings);
  const saveFailMailer = createFakeMailer();
  const saveFailRun = dispatchReplies_(saveFailStore, draftSettings, saveFailMailer,
    createPersist({ failOn: function(n) { return n === 1; } }));
  t.check('保存失敗（処理前）：外部処理をしない', saveFailMailer.calls.length, 0);
  t.check('保存失敗（処理前）：処理待ちに戻す', saveFailStore.outbox[0].status, '処理待ち');
  t.check('保存失敗（処理前）：中止理由を返す', saveFailRun.stoppedReason !== '', true);

  // 処理後の保存に失敗 → シート上は「処理中」のまま → 次回「要確認」
  const crashStore = seedStore(1);
  enqueueReplies_(crashStore, draftSettings);
  const crashPersist = createPersist({ failOn: function(n) { return n === 2; } });
  dispatchReplies_(crashStore, draftSettings, createFakeMailer(), crashPersist);
  const savedState = crashPersist.snapshots[crashPersist.snapshots.length - 1][0];
  t.check('保存失敗（処理後）：最後に保存された状態は処理中', savedState.status, '処理中');

  crashStore.outbox[0] = { ...savedState }; // シートから読み直した状態を再現
  const crashMailer = createFakeMailer();
  const recovered = dispatchReplies_(crashStore, draftSettings, crashMailer, createPersist());
  t.check('保存失敗（処理後）：次回は要確認に変更', crashStore.outbox[0].status, '要確認');
  t.check('保存失敗（処理後）：二重作成しない', crashMailer.calls.length, 0);
  t.check('保存失敗（処理後）：要確認件数を報告', recovered.recovered, 1);

  // ---------------- 取消 ----------------
  const cancelStore = seedStore(1);
  enqueueReplies_(cancelStore, draftSettings);
  t.check('取消：処理待ちは取消可能', cancelReply_(cancelStore, 'S001', '応募辞退の連絡あり').success, true);
  t.check('取消：応募は送信対象外', cancelStore.applications[0].replyStatus, '送信対象外');
  t.check('取消：取消済みは処理しない',
    dispatchReplies_(cancelStore, draftSettings, createFakeMailer(), createPersist()).processed, 0);
  t.check('取消：処理済みは取消不可', cancelReply_(s, 'S001', '誤り').success, false);

  return t.done();
}
