/**
 * 【検証用プロジェクト専用】条件付き安全ロック
 *
 * 本番用プロジェクトには絶対に配置しないこと。本番の安全ロック（コード.gs の
 * assertGASWriteEnabled_：常に停止）はそのまま残す。誤って .gs として一括アップロード
 * されないよう、拡張子を .js にして verification/ に置いている。
 * 検証用バンドル（dist/）にのみ含める。
 *
 * 書き込みを許可する条件（全てを満たす場合のみ。1つでも欠ければ停止）
 *   1. 実行中のスプレッドシートが、スクリプトプロパティ VERIFY_SPREADSHEET_ID と一致する
 *   2. スクリプトプロパティ VERIFY_WRITE_UNTIL（ISO日時）が未来で、24時間以内である
 *   3. 下書き作成・送信は、宛先がスクリプトプロパティ VERIFY_TEST_RECIPIENT と一致する
 *
 * スクリプトプロパティは、担当者がGASエディタの「プロジェクトの設定」から手で設定する
 * （このコードからは書き込まない）。期限を過ぎると自動的に停止に戻る。
 */

const VERIFICATION_MAX_HOURS = 24;
const VERIFICATION_RECIPIENT_FUNCTIONS = Object.freeze(['gasCreateDraft_', 'gasSendEmail_']);

/**
 * 許可の判定（純粋関数）。許可なら空文字、停止なら理由を返す。
 * @param {object} input { registeredId, activeId, untilText, nowMs, testRecipient, functionName, to }
 */
function evaluateVerificationLock_(input) {
  const registeredId = String(input.registeredId || '').trim();
  const activeId = String(input.activeId || '').trim();

  if (!registeredId) return '検証用スプレッドシートIDが未設定';
  if (!activeId || activeId !== registeredId) return '検証用スプレッドシートではない';

  const until = Date.parse(String(input.untilText || '').trim());
  if (isNaN(until)) return '書き込み許可の期限が未設定または不正';
  if (input.nowMs >= until) return '書き込み許可の期限切れ';
  if (until - input.nowMs > VERIFICATION_MAX_HOURS * 3600 * 1000) {
    return '書き込み許可の期限が長すぎる（' + VERIFICATION_MAX_HOURS + '時間以内にすること）';
  }

  if (VERIFICATION_RECIPIENT_FUNCTIONS.indexOf(input.functionName) !== -1) {
    const recipient = String(input.testRecipient || '').trim().toLowerCase();
    const to = String(input.to || '').trim().toLowerCase();
    if (!recipient) return 'テスト送信先が未設定';
    if (to !== recipient) return 'テスト送信先以外への下書き・送信';
  }

  return '';
}

/**
 * 検証用プロジェクトの安全ロック（本番の assertGASWriteEnabled_ と同じ名前で置き換える）
 * @param {string} functionName 呼び出し元
 * @param {object} [context] { to } 下書き作成・送信の宛先
 */
function assertGASWriteEnabled_(functionName, context) {
  let reason = '';
  try {
    const props = PropertiesService.getScriptProperties();
    const active = SpreadsheetApp.getActiveSpreadsheet();
    reason = evaluateVerificationLock_({
      registeredId: props.getProperty('VERIFY_SPREADSHEET_ID'),
      activeId: active ? active.getId() : '',
      untilText: props.getProperty('VERIFY_WRITE_UNTIL'),
      nowMs: Date.now(),
      testRecipient: props.getProperty('VERIFY_TEST_RECIPIENT'),
      functionName: functionName,
      to: context && context.to
    });
  } catch (e) {
    reason = '判定できない（' + (e && e.message) + '）';
  }

  if (reason) {
    throw new Error(
      '安全ロック：' + functionName + ' は無効化されています（' + reason + '）。' +
      'シート変更・メール送信は行いません。'
    );
  }
}

/** 現在のロック状態を表示する（読み取りのみ） */
function showVerificationLockStatus() {
  const props = PropertiesService.getScriptProperties();
  const active = SpreadsheetApp.getActiveSpreadsheet();
  const reason = evaluateVerificationLock_({
    registeredId: props.getProperty('VERIFY_SPREADSHEET_ID'),
    activeId: active ? active.getId() : '',
    untilText: props.getProperty('VERIFY_WRITE_UNTIL'),
    nowMs: Date.now(),
    testRecipient: props.getProperty('VERIFY_TEST_RECIPIENT'),
    functionName: 'showVerificationLockStatus'
  });
  const lines = [
    '実行中のスプレッドシートID：' + (active ? active.getId() : '（なし）'),
    '登録済みの検証用ID：' + (props.getProperty('VERIFY_SPREADSHEET_ID') || '（未設定）'),
    '書き込み許可の期限：' + (props.getProperty('VERIFY_WRITE_UNTIL') || '（未設定）'),
    'テスト送信先：' + (props.getProperty('VERIFY_TEST_RECIPIENT') || '（未設定）'),
    '判定：' + (reason ? '停止中（' + reason + '）' : '書き込み許可中')
  ];
  lines.forEach(function(line) { console.log(line); });
  return { allowed: !reason, reason: reason, lines: lines };
}
