/**
 * スプレッドシートのカスタムメニュー
 *
 * onOpen はスプレッドシートを開いたときに自動で実行され、メニューを追加するだけ（データは変更しない）。
 * 書き込みを伴う項目は安全ロックにより現在は実行できず、ロックのメッセージが表示される。
 * 本ファイルはGoogle Apps Script上では未実行・未検証です。
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('応募者管理')
    .addItem('取り込みのドライラン（変更なし）', 'menuIntakeDryRun')
    .addItem('担当者操作のドライラン（変更なし）', 'menuStaffOperationsDryRun')
    .addSeparator()
    .addItem('担当者操作を実行', 'menuRunStaffOperations')
    .addItem('取り込み・返信を実行', 'menuRunIntake')
    .addSeparator()
    .addItem('初期設定（シート作成）', 'menuSetupSheets')
    .addItem('Googleフォームを作成', 'menuCreateApplicationForm')
    .addItem('応募フォームの職種を更新', 'menuSyncFormJobChoices')
    .addToUi();
}

/** メニューから呼んだ処理の結果・エラーをダイアログで表示する */
function runMenuAction_(title, fn) {
  const ui = SpreadsheetApp.getUi();
  try {
    const result = fn();
    const lines = result && result.lines ? result.lines : ['完了しました'];
    ui.alert(title, lines.slice(0, 30).join('\n'), ui.ButtonSet.OK);
    return result;
  } catch (e) {
    ui.alert(title, '実行できませんでした：\n' + (e && e.message ? e.message : e), ui.ButtonSet.OK);
    return null;
  }
}

function menuIntakeDryRun() {
  return runMenuAction_('取り込みのドライラン', runApplicantIntakeDryRun);
}

function menuStaffOperationsDryRun() {
  return runMenuAction_('担当者操作のドライラン', runStaffOperationsDryRun);
}

function menuRunStaffOperations() {
  return runMenuAction_('担当者操作', runStaffOperations);
}

function menuRunIntake() {
  return runMenuAction_('取り込み・返信', function() {
    const result = runApplicantIntake();
    return result ? result : { lines: ['別の処理が実行中のため終了しました。しばらくしてから実行してください。'] };
  });
}

function menuSetupSheets() {
  return runMenuAction_('初期設定', function() {
    const created = gasSetupApplicantSheets();
    return { lines: ['作成したシート：' + (created.length ? created.join('、') : 'なし')] };
  });
}

function menuCreateApplicationForm() {
  return runMenuAction_('Googleフォームを作成', function() {
    const result = gasCreateApplicationForm();
    return { lines: [
      '応募フォームを作成しました。',
      '回答用URL：' + result.publishedUrl,
      '編集用URL：' + result.editUrl,
      '職種の選択肢：' + result.choices.join('、')
    ] };
  });
}

function menuSyncFormJobChoices() {
  return runMenuAction_('応募フォームの職種を更新', function() {
    const result = gasSyncFormJobChoices();
    return { lines: ['職種の選択肢を更新しました：' + result.choices.join('、')] };
  });
}
