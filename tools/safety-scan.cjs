/**
 * 安全ロック静的検査モジュール
 *
 * 書き込み・送信・トリガー作成などの危険な呼び出しを含む関数が、
 * 先頭（コメントを除く最初の文）で assertGASWriteEnabled_() を呼んでいるかを検査する。
 * 関数の外（トップレベル）に危険な呼び出しがある場合も失敗として扱う。
 */
'use strict';

const DANGEROUS_PATTERNS = [
  // メール送信・下書き・返信
  { label: 'GmailApp.sendEmail', re: /\bGmailApp\s*\.\s*sendEmail\s*\(/ },
  { label: 'GmailApp.createDraft', re: /\bGmailApp\s*\.\s*createDraft\s*\(/ },
  { label: 'MailApp', re: /\bMailApp\s*\.\s*\w+\s*\(/ },
  { label: '.reply/.replyAll/.forward', re: /\.\s*(?:reply|replyAll|forward)\s*\(/ },
  { label: '.createDraftReply', re: /\.\s*createDraftReply(?:All)?\s*\(/ },
  { label: 'draft.send', re: /\.\s*send\s*\(/ },
  // Gmailの状態変更
  { label: 'Gmail label/read/trash', re: /\.\s*(?:addLabel|removeLabel|markRead|markUnread|moveToTrash|moveToArchive|star|unstar)\s*\(/ },
  { label: 'Gmail label create/delete', re: /\bGmailApp\s*\.\s*(?:createLabel|deleteLabel)\s*\(/ },
  // スプレッドシートの変更
  { label: '.appendRow', re: /\.\s*appendRow\s*\(/ },
  { label: '.setValue(s)', re: /\.\s*setValues?\s*\(/ },
  { label: '.setFormula(s)', re: /\.\s*setFormulas?(?:R1C1)?\s*\(/ },
  { label: '.clear*', re: /\.\s*clear(?:Content|Contents|Format|Formats|Note|Notes)?\s*\(/ },
  { label: 'row/column insert/delete', re: /\.\s*(?:insertRows?\w*|deleteRows?|insertColumns?\w*|deleteColumns?)\s*\(/ },
  { label: 'sheet insert/delete', re: /\.\s*(?:insertSheet|deleteSheet)\s*\(/ },
  { label: 'sheet format/validation', re: /\.\s*(?:setDataValidations?|setFrozenRows|setFrozenColumns|setNumberFormats?|protect)\s*\(/ },
  { label: 'sheet appearance', re: /\.\s*(?:setTabColor|setBackgrounds?|setFontColors?|setFontWeights?|setVerticalAlignments?|setHorizontalAlignments?|setWraps?|setWrapStrategies?|setFontSizes?|setBorder|setNotes?|createFilter|remove|merge\w*|breakApart|setColumnWidths?|hideColumns|showColumns|hideSheet|showSheet|setConditionalFormatRules|moveActiveSheet|setWarningOnly)\s*\(/ },
  { label: 'sheet rename', re: /\.\s*setName\s*\(/ },
  // Googleフォームの作成・変更
  { label: 'FormApp.create', re: /\bFormApp\s*\.\s*create\s*\(/ },
  { label: 'form item/settings change', re: /\.\s*(?:add\w+Item|setChoiceValues|setChoices|deleteItem|setAcceptingResponses|deleteAllResponses|deleteResponse|setAllowResponseEdits|setConfirmationMessage|setDescription)\s*\(/ },
  // トリガー・設定値
  { label: 'ScriptApp.newTrigger', re: /\bScriptApp\s*\.\s*(?:newTrigger|deleteTrigger)\s*\(/ },
  { label: 'Properties write', re: /\.\s*(?:setProperty|setProperties|deleteProperty|deleteAllProperties)\s*\(/ },
  // 外部通信
  { label: 'UrlFetchApp', re: /\bUrlFetchApp\s*\.\s*fetch(?:All)?\s*\(/ }
];

const GUARD_RE = /^assertGASWriteEnabled_\s*\(/;
const LEADING_COMMENTS_RE = /^\s*(?:\/\/[^\n]*(?:\n|$)\s*|\/\*[\s\S]*?\*\/\s*)*/;

function stripComments(source) {
  // 行コメント・ブロックコメントを空白に置き換える（位置は維持）
  return source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, function(m) {
    return m.replace(/[^\n]/g, ' ');
  });
}

function findDanger(text) {
  const code = stripComments(text);
  return DANGEROUS_PATTERNS
    .filter(function(p) { return p.re.test(code); })
    .map(function(p) { return p.label; });
}

/**
 * @param {string} source 検査対象のソース
 * @param {object} [options]
 * @param {string[]} [options.exempt] 検査対象外の関数名（安全ロック本体など）
 * @returns {{results: Array, topLevelDanger: string[], failed: number}}
 */
function scanSource(source, options) {
  const exempt = new Set((options && options.exempt) || ['assertGASWriteEnabled_']);
  const functionRegex = /function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/g;
  const functions = [...source.matchAll(functionRegex)];
  const results = [];

  // 最初の関数より前のトップレベル部分
  const head = functions.length > 0 ? source.slice(0, functions[0].index) : source;
  const topLevelDanger = findDanger(head);

  for (let i = 0; i < functions.length; i++) {
    const match = functions[i];
    const name = match[1];
    if (exempt.has(name)) continue;

    const start = match.index + match[0].length;
    const end = i + 1 < functions.length ? functions[i + 1].index : source.length;
    const body = source.slice(start, end);
    const danger = findDanger(body);
    if (danger.length === 0) continue;

    const firstStatement = body.replace(LEADING_COMMENTS_RE, '');
    results.push({
      name: name,
      danger: danger,
      guarded: GUARD_RE.test(firstStatement)
    });
  }

  const failed = results.filter(function(r) { return !r.guarded; }).length +
    (topLevelDanger.length > 0 ? 1 : 0);

  return { results: results, topLevelDanger: topLevelDanger, failed: failed };
}

module.exports = { scanSource, DANGEROUS_PATTERNS };
