/**
 * テスト専用：GASサービスのダミー（SpreadsheetApp / GmailApp / LockService）
 *
 * 【注意】このファイルはGASプロジェクトにアップロードしないこと。
 *  本物のサービスを上書きしてしまうため、拡張子を .gs にせず tools/ に置いている。
 *
 * 書き込み系の呼び出しは全て FAKE_GAS.writeLog に記録する。
 * 安全ロックのテストでは「writeLog が空のまま」であることを確認する。
 */
var FAKE_GAS = (function() {
  var state = { triggers: [], filters: {}, hidden: {}, protectedSheets: {}, hiddenColumns: {}, tabColors: {}, conditionalRules: {}, validations: {}, activeSheet: null, forms: {}, formCount: 0, sheets: {}, mails: [], writeLog: [], threadLabels: {}, alerts: [], drafts: [], sent: [], props: {}, spreadsheetId: 'fake-sheet-id', createdLabels: [] };

  function log(kind, detail) {
    state.writeLog.push({ kind: kind, detail: detail });
  }

  function copy2d(rows) {
    return rows.map(function(r) { return r.slice(); });
  }

  function makeRange(name, row, col, numRows, numCols) {
    return {
      getValues: function() {
        var data = state.sheets[name];
        var out = [];
        for (var r = 0; r < numRows; r++) {
          var src = data[row - 1 + r] || [];
          var line = [];
          for (var c = 0; c < numCols; c++) {
            var v = src[col - 1 + c];
            line.push(v === undefined ? '' : v);
          }
          out.push(line);
        }
        return out;
      },
      setValues: function(values) {
        log('setValues', { sheet: name, row: row, rows: values.length });
        var data = state.sheets[name];
        for (var r = 0; r < values.length; r++) {
          var idx = row - 1 + r;
          while (data.length <= idx) data.push([]);
          for (var c = 0; c < values[r].length; c++) data[idx][col - 1 + c] = values[r][c];
        }
      },
      setValue: function() { log('setValue', { sheet: name, row: row }); },
      clearContent: function() {
        log('clearContent', { sheet: name, row: row });
        var data = state.sheets[name];
        for (var r = 0; r < numRows; r++) {
          var line = data[row - 1 + r];
          if (!line) continue;
          for (var c = 0; c < numCols; c++) line[col - 1 + c] = '';
        }
        // 末尾の空行を取り除く（getLastRow の挙動に合わせる）
        while (data.length && data[data.length - 1].every(function(v) { return v === '' || v === undefined; })) data.pop();
      },
      setDataValidation: function(rule) {
        log('setDataValidation', { sheet: name });
        state.validations[name] = { column: col, rule: rule };
      },
      setBackground: function() { log('format', { sheet: name }); return this; },
      setFontColor: function() { log('format', { sheet: name }); return this; },
      setFontWeight: function() { log('format', { sheet: name }); return this; },
      setVerticalAlignment: function() { log('format', { sheet: name }); return this; },
      setHorizontalAlignment: function() { log('format', { sheet: name }); return this; },
      breakApart: function() { log('format', { sheet: name }); return this; },
      clear: function() {
        log('clear', { sheet: name });
        for (var r = 0; r < numRows; r++) {
          var target = state.sheets[name][row - 1 + r];
          if (!target) continue;
          for (var c = 0; c < numCols; c++) {
            if (col - 1 + c < target.length) target[col - 1 + c] = '';
          }
        }
        return this;
      },
      setBackgrounds: function() { log('format', { sheet: name }); return this; },
      setFontSize: function() { log('format', { sheet: name }); return this; },
      createFilter: function() {
        log('createFilter', { sheet: name });
        var cols = numCols;
        state.filters[name] = {
          getRange: function() { return { getNumColumns: function() { return cols; } }; },
          remove: function() { log('removeFilter', { sheet: name }); delete state.filters[name]; }
        };
        return state.filters[name];
      },
      setNote: function(text) {
        log('setNote', { sheet: name });
        (state.notes = state.notes || {})[name + '!' + row + ',' + col] = text;
        return this;
      },
      setBorder: function() { log('format', { sheet: name }); return this; },
      merge: function() {
        log('merge', { sheet: name });
        (state.merges = state.merges || []).push({ sheet: name, row: row, col: col, numCols: numCols });
        return this;
      },
      setWrap: function(v) { log('format', { sheet: name }); (state.wrapped = state.wrapped || {})[name] = v; return this; },
      setNumberFormat: function() { log('format', { sheet: name }); return this; }
    };
  }

  /** シートの並び（state.sheets のキーの順番）を作り直す */
  function rebuildSheets(keys, rename) {
    var next = {};
    keys.forEach(function(k) {
      var target = rename && rename.from === k ? rename.to : k;
      next[target] = state.sheets[k];
    });
    state.sheets = next;
  }

  function makeSheet(name) {
    return {
      getName: function() { return name; },
      getLastRow: function() { return state.sheets[name].length; },
      getMaxRows: function() { return 1000; },
      getLastColumn: function() {
        return state.sheets[name].reduce(function(m, r) { return Math.max(m, r.length); }, 0);
      },
      getDataRange: function() {
        return {
          getValues: function() {
            var rows = state.sheets[name];
            return rows.length ? copy2d(rows) : [['']];
          }
        };
      },
      getRange: function(row, col, numRows, numCols) {
        return makeRange(name, row, col, numRows || 1, numCols || 1);
      },
      appendRow: function(row) { log('appendRow', { sheet: name }); state.sheets[name].push(row.slice()); },
      setFrozenRows: function() { log('setFrozenRows', { sheet: name }); },
      getFilter: function() { return state.filters[name] || null; },
      setTabColor: function(c) { log('setTabColor', { sheet: name }); state.tabColors[name] = c; },
      setColumnWidth: function() { log('setColumnWidth', { sheet: name }); },
      hideColumns: function(c) {
        log('hideColumns', { sheet: name });
        (state.hiddenColumns[name] = state.hiddenColumns[name] || []).push(c);
      },
      setConditionalFormatRules: function(rules) {
        log('setConditionalFormatRules', { sheet: name });
        state.conditionalRules[name] = rules.slice();
      },
      getProtections: function() { return state.protectedSheets[name] ? [state.protectedSheets[name]] : []; },
      protect: function() {
        log('protect', { sheet: name });
        var p = { warningOnly: false, description: '' };
        state.protectedSheets[name] = p;
        var api = {
          setWarningOnly: function(v) { p.warningOnly = v; return api; },
          setDescription: function(d) { p.description = d; return api; }
        };
        return api;
      },
      isSheetHidden: function() { return !!state.hidden[name]; },
      hideSheet: function() {
        log('hideSheet', { sheet: name });
        if (state.activeSheet === name) throw new Error('表示中のシートは非表示にできません');
        state.hidden[name] = true;
      },
      setName: function(newName) {
        log('setName', { from: name, to: newName });
        if (state.sheets[newName]) throw new Error('同じ名前のシートがあります：' + newName);
        rebuildSheets(Object.keys(state.sheets), { from: name, to: newName });
      },
      deleteColumns: function(start, count) {
        log('deleteColumns', { sheet: name, start: start, count: count });
        state.sheets[name].forEach(function(row) { row.splice(start - 1, count); });
      }
    };
  }

  var spreadsheet = {
    getSheetByName: function(name) {
      return Object.prototype.hasOwnProperty.call(state.sheets, name) ? makeSheet(name) : null;
    },
    insertSheet: function(name) {
      log('insertSheet', { sheet: name });
      if (!state.sheets[name]) state.sheets[name] = [];
      return makeSheet(name);
    },
    getId: function() { return state.spreadsheetId; },
    getUrl: function() { return 'https://docs.google.com/spreadsheets/d/' + state.spreadsheetId + '/edit'; },
    getName: function() { return '応募者管理_検証用'; },
    getSheets: function() { return Object.keys(state.sheets).map(makeSheet); },
    setActiveSheet: function(sheet) { state.activeSheet = sheet.getName(); return sheet; },
    moveActiveSheet: function(position) {
      log('moveActiveSheet', { sheet: state.activeSheet, position: position });
      var keys = Object.keys(state.sheets).filter(function(k) { return k !== state.activeSheet; });
      keys.splice(position - 1, 0, state.activeSheet);
      rebuildSheets(keys);
    },
    deleteSheet: function(sheet) {
      log('deleteSheet', { sheet: sheet.getName() });
      delete state.sheets[sheet.getName()];
    }
  };

  function makeMessage(m) {
    return {
      getId: function() { return m.messageId; },
      getSubject: function() { return m.subject; },
      getFrom: function() { return m.from; },
      getDate: function() { return new Date(m.date); },
      getPlainBody: function() { state.bodyReads = (state.bodyReads || 0) + 1; return m.plainBody; }
    };
  }

  function makeThread(id, msgs) {
    return {
      getId: function() { return id; },
      getMessages: function() { return msgs.map(makeMessage); },
      getLabels: function() {
        return (state.threadLabels[id] || []).map(function(n) { return { getName: function() { return n; } }; });
      },
      addLabel: function(label) {
        log('addLabel', { thread: id, label: label.getName() });
        var list = state.threadLabels[id] || (state.threadLabels[id] = []);
        if (list.indexOf(label.getName()) === -1) list.push(label.getName());
      },
      removeLabel: function(label) {
        log('removeLabel', { thread: id, label: label.getName() });
        state.threadLabels[id] = (state.threadLabels[id] || []).filter(function(n) { return n !== label.getName(); });
      }
    };
  }

  function makeItemBuilder(form, type) {
    var item = { title: '', type: type, required: false, choices: [], validation: null };
    form.items.push(item);
    var builder = {
      setTitle: function(t) { item.title = t; return builder; },
      setRequired: function(v) { item.required = v; return builder; },
      setValidation: function(v) { item.validation = v; return builder; },
      setChoiceValues: function(c) { log('setChoiceValues', { title: item.title }); item.choices = c.slice(); return builder; },
      getTitle: function() { return item.title; },
      asListItem: function() { return builder; }
    };
    return builder;
  }

  function makeForm(id) {
    var form = state.forms[id];
    var api = {
      getId: function() { return id; },
      getPublishedUrl: function() { return 'https://docs.google.com/forms/d/e/' + id + '/viewform'; },
      getEditUrl: function() { return 'https://docs.google.com/forms/d/' + id + '/edit'; },
      setDescription: function() { log('formSetting', { id: id }); return api; },
      setAllowResponseEdits: function() { log('formSetting', { id: id }); return api; },
      setConfirmationMessage: function() { log('formSetting', { id: id }); return api; },
      addTextItem: function() { log('addItem', { id: id }); return makeItemBuilder(form, 'TEXT'); },
      addListItem: function() { log('addItem', { id: id }); return makeItemBuilder(form, 'LIST'); },
      getItems: function() {
        return form.items.map(function(item) {
          return {
            getTitle: function() { return item.title; },
            asListItem: function() {
              return { setChoiceValues: function(c) { log('setChoiceValues', { title: item.title }); item.choices = c.slice(); } };
            }
          };
        });
      },
      getResponses: function() {
        return form.responses.map(function(r) {
          return {
            getId: function() { return r.id; },
            getTimestamp: function() { return new Date(r.timestamp); },
            getItemResponses: function() {
              return Object.keys(r.answers).map(function(title) {
                return {
                  getItem: function() { return { getTitle: function() { return title; } }; },
                  getResponse: function() { return r.answers[title]; }
                };
              });
            }
          };
        });
      }
    };
    return api;
  }

  return {
    state: state,
    reset: function() {
      state.sheets = {};
      state.hidden = {};
      state.protectedSheets = {};
      state.hiddenColumns = {};
      state.tabColors = {};
      state.conditionalRules = {};
      state.validations = {};
      state.activeSheet = null;
      state.wrapped = {};
      state.merges = [];
      state.filters = {};
      state.triggers = [];
      state.notes = {};
      state.mails = [];
      state.writeLog = [];
      state.threadLabels = {};
      state.alerts = [];
      state.drafts = [];
      state.sent = [];
      state.props = {};
      state.createdLabels = [];
      state.forms = {};
      state.formCount = 0;
    },
    addFormResponse: function(formId, response) {
      if (!state.forms[formId]) state.forms[formId] = { title: '', items: [], responses: [] };
      state.forms[formId].responses.push(response);
    },
    form: function(formId) { return state.forms[formId]; },
    setProps: function(props) { state.props = Object.assign({}, props); },
    setThreadLabels: function(threadId, names) { state.threadLabels[threadId] = names.slice(); },
    alerts: function() { return state.alerts.slice(); },
    setSheet: function(name, rows) { state.sheets[name] = copy2d(rows); },
    setMails: function(mails) { state.mails = mails.slice(); },
    writeLog: function() { return state.writeLog.slice(); },

    sheetNames: function() { return Object.keys(state.sheets); },
    sheet: function(name) { return state.sheets[name]; },

    SpreadsheetApp: {
      ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' },
      BorderStyle: { SOLID: 'SOLID' },
      newConditionalFormatRule: function() {
        var rule = {};
        var builder = {
          whenFormulaSatisfied: function(f) { rule.formula = f; return builder; },
          setBackground: function(c) { rule.color = c; return builder; },
          setRanges: function(r) { rule.ranges = r; return builder; },
          build: function() { return rule; }
        };
        return builder;
      },
      getActiveSpreadsheet: function() { return spreadsheet; },
      flush: function() {},
      newDataValidation: function() {
        var builder = {
          requireValueInList: function(list) { builder.list = list; return builder; },
          setAllowInvalid: function() { return builder; },
          setHelpText: function(t) { builder.help = t; return builder; },
          build: function() { return { list: builder.list, help: builder.help }; }
        };
        return builder;
      },
      getUi: function() {
        var menu = {
          addItem: function(label, fn) { (state.menuItems = state.menuItems || []).push({ label: label, fn: fn }); return menu; },
          addSeparator: function() { return menu; },
          addToUi: function() { state.alerts.push({ menu: true }); }
        };
        return {
          ButtonSet: { OK: 'OK', YES_NO: 'YES_NO' },
          Button: { YES: 'YES', NO: 'NO', OK: 'OK' },
          createMenu: function() { return menu; },
          alert: function(title, message, buttons) {
            state.alerts.push({ title: title, message: message, buttons: buttons });
            // 確認画面には state.nextAnswer（既定は「いいえ」）で答える
            if (buttons === 'YES_NO') return state.nextAnswer || 'NO';
            return 'OK';
          }
        };
      }
    },

    ScriptApp: {
      getProjectTriggers: function() { return state.triggers.slice(); },
      deleteTrigger: function(t) {
        log('deleteTrigger', { handler: t.getHandlerFunction() });
        state.triggers = state.triggers.filter(function(x) { return x !== t; });
      },
      newTrigger: function(handler) {
        var spec = { handler: handler };
        var builder = {
          timeBased: function() { return builder; },
          everyHours: function(n) { spec.everyHours = n; return builder; },
          create: function() {
            log('createTrigger', { handler: handler });
            var trigger = { spec: spec, getHandlerFunction: function() { return handler; } };
            state.triggers.push(trigger);
            return trigger;
          }
        };
        return builder;
      }
    },

    FormApp: {
      create: function(title) {
        log('createForm', { title: title });
        state.formCount++;
        var id = 'fake-form-' + state.formCount;
        state.forms[id] = { title: title, items: [], responses: [] };
        return makeForm(id);
      },
      openById: function(id) {
        if (!state.forms[id]) throw new Error('フォームが見つかりません：' + id);
        return makeForm(id);
      },
      createTextValidation: function() {
        var v = {
          setHelpText: function() { return v; },
          requireTextIsEmail: function() { return v; },
          build: function() { return { email: true }; }
        };
        return v;
      }
    },

    PropertiesService: {
      getScriptProperties: function() {
        return {
          getProperty: function(key) {
            return Object.prototype.hasOwnProperty.call(state.props, key) ? state.props[key] : null;
          },
          setProperty: function(key, value) {
            log('setProperty', { key: key });
            state.props[key] = String(value);
          }
        };
      }
    },

    Session: {
      getActiveUser: function() { return { getEmail: function() { return 'staff@example.com'; } }; }
    },

    GmailApp: {
      search: function(query, start, max) {
        // スレッドIDごとにまとめる
        var byThread = {};
        var order = [];
        state.mails.forEach(function(m) {
          if (!byThread[m.threadId]) { byThread[m.threadId] = []; order.push(m.threadId); }
          byThread[m.threadId].push(m);
        });
        return order.slice(start || 0, (start || 0) + (max || 50)).map(function(id) {
          return makeThread(id, byThread[id]);
        });
      },
      getThreadById: function(id) {
        var msgs = state.mails.filter(function(m) { return m.threadId === id; });
        return msgs.length ? makeThread(id, msgs) : null;
      },
      getUserLabelByName: function(name) {
        return state.createdLabels.indexOf(name) !== -1 ? { getName: function() { return name; } } : null;
      },
      createLabel: function(name) {
        log('createLabel', { name: name });
        state.createdLabels.push(name);
        return { getName: function() { return name; } };
      },
      createDraft: function(to, subject, body) {
        log('createDraft', { to: to });
        state.drafts.push({ to: to, subject: subject, body: body });
        var n = state.drafts.length;
        return { getId: function() { return 'fake-draft-' + n; } };
      },
      sendEmail: function(to, subject, body) {
        log('sendEmail', { to: to });
        state.sent.push({ to: to, subject: subject, body: body });
      }
    },

    LockService: {
      getScriptLock: function() {
        return { tryLock: function() { return true; }, releaseLock: function() {} };
      }
    }
  };
})();

var SpreadsheetApp = FAKE_GAS.SpreadsheetApp;
var GmailApp = FAKE_GAS.GmailApp;
var LockService = FAKE_GAS.LockService;
var Session = FAKE_GAS.Session;
var PropertiesService = FAKE_GAS.PropertiesService;
var FormApp = FAKE_GAS.FormApp;
var ScriptApp = FAKE_GAS.ScriptApp;
