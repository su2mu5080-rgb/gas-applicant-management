/**
 * メモリ上のスプレッドシート＋Gmail（統合テスト・デモ用）
 * Gmail／スプレッドシートへのアクセスなし
 *
 * runIntakeWorkflow_() / runStaffWorkflow_() に渡す入出力（io）を、2次元配列のシートで再現する。
 * 保存のたびに store → シートの行 → store と変換されるため、本番と同じく
 * 「毎回シートから読み直して処理する」流れを検証できる。
 *
 * @param {object} [options]
 *   tables     初期のシート（省略時は初期構成＋架空の案件マスター）
 *   mails      Gmailにあるメール（MailDTO）
 *   clock      現在時刻を返す関数
 *   failSave   function(n) → true で n 回目の保存を失敗させる
 *   failMail   function(n) → true で n 回目の下書き作成／送信を失敗させる
 *   failLabels function() → true でラベル付けを失敗させる
 *   now        function() → 現在時刻（ミリ秒）。実行時間の打ち切りの検証用
 *   formResponses フォームの回答 [{ responseId, timestamp, answers }]
 */
function createInMemoryWorkbook_(options) {
  const opts = options || {};
  const state = {
    tables: opts.tables || buildDemoWorkbookTables_(),
    mails: (opts.mails || []).slice(),
    formResponses: (opts.formResponses || []).slice(),
    formReads: 0,
    threadLabels: {},
    outgoing: [],
    saveCount: 0,
    mailCount: 0,
    sheetWrites: 0,
    bodyReads: 0,
    writeLog: []
  };

  function inputSheets() {
    const current = {};
    INPUT_SHEETS.forEach(function(def) { current[def.sheet] = state.tables[def.sheet]; });
    return current;
  }

  const io = {
    load: function() {
      return tablesToStore_(state.tables, opts.clock ? { clock: opts.clock } : undefined);
    },
    save: function(store, results, options) {
      state.saveCount++;
      if (opts.failSave && opts.failSave(state.saveCount)) {
        throw new Error('ダミーの保存失敗（' + state.saveCount + '回目）');
      }
      // GASと同じく、内容が変わったシートだけを書き込む
      const plan = filterUnchangedTables_(storeToTables_(store, inputSheets(), results, options), store);
      const written = Object.keys(plan.replace).concat(Object.keys(plan.append));
      state.sheetWrites += written.length;
      state.writeLog.push(written);
      state.tables = applyPlanToTables_(state.tables, plan);
      markStorePersisted_(store, plan);
    },
    fetchMails: function(settings, store) {
      // GASと同じく、取り込み済みのメールは本文を読まない
      return state.mails.map(function(m) {
        const labels = (state.threadLabels[m.threadId] || []).slice();
        if (store && isMessageAlreadyHandled_(store, normalizeIdentifier_(m.messageId))) {
          return { messageId: m.messageId, threadId: m.threadId, handled: true, threadLabels: labels };
        }
        state.bodyReads++;
        return Object.assign({}, m, { threadLabels: labels });
      });
    },
    fetchFormResponses: function(settings, store) {
      state.formReads++;
      return state.formResponses.filter(function(r) {
        return !(store && isMessageAlreadyHandled_(store, formMessageId_(r.responseId)));
      }).map(function(r) { return JSON.parse(JSON.stringify(r)); });
    },
    now: opts.now,
    createMailer: function(settings) {
      function record(type, to, subject, body) {
        state.mailCount++;
        if (opts.failMail && opts.failMail(state.mailCount)) throw new Error('ダミーのGmail障害');
        state.outgoing.push({ type: type, to: to, subject: subject, body: body });
        return { id: type + '-' + state.outgoing.length };
      }
      return {
        createDraft: function(to, subject, body) { return record('下書き', to, subject, body); },
        sendEmail: function(to, subject, body) {
          if (!(settings.replyMode === REPLY_MODE.SEND && settings.autoSendConfirmed === true)) {
            throw new Error('自動送信は許可されていません');
          }
          return record('送信', to, subject, body);
        }
      };
    },
    applyLabels: function(plan) {
      if (opts.failLabels && opts.failLabels()) throw new Error('ダミーのラベル障害');
      plan.forEach(function(item) {
        const current = state.threadLabels[item.threadId] || [];
        const next = current.filter(function(l) { return item.remove.indexOf(l) === -1; });
        item.add.forEach(function(l) { if (next.indexOf(l) === -1) next.push(l); });
        state.threadLabels[item.threadId] = next;
      });
      return { applied: plan.length, failed: [] };
    }
  };

  return {
    io: io,
    state: state,
    addMails: function(mails) { state.mails = state.mails.concat(mails); },
    addFormResponses: function(responses) { state.formResponses = state.formResponses.concat(responses); },
    rows: function(sheetName) { return rowsToObjects_(sheetName, state.tables[sheetName]); },
    /** 担当者がシートに入力する操作を再現する（列名で指定） */
    setCells: function(sheetName, idValue, values) {
      const headers = sheetHeaders_(sheetName);
      const row = state.tables[sheetName].find(function(r, i) { return i > 0 && r[0] === idValue; });
      if (!row) throw new Error(sheetName + 'に ' + idValue + ' の行がありません');
      Object.keys(values).forEach(function(header) {
        const c = headers.indexOf(header);
        if (c === -1) throw new Error('列がありません：' + header);
        row[c] = values[header];
      });
    },
    setSetting: function(label, value) {
      const row = state.tables[SHEET_NAMES.SETTINGS].find(function(r) { return r[0] === label; });
      if (!row) throw new Error('設定項目がありません：' + label);
      row[1] = value;
    }
  };
}

/** 初期構成のシート＋架空の案件マスター */
function buildDemoWorkbookTables_() {
  const tables = buildInitialSheetLayout_();
  tables[SHEET_NAMES.JOBS] = [sheetHeaders_(SHEET_NAMES.JOBS)].concat(
    getDemoJobMaster_().map(function(j) { return [j.jobId, j.jobName, j.subjectKeyword, j.active]; })
  );
  return tables;
}
