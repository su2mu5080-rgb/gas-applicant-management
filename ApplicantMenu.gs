/**
 * スプレッドシートのカスタムメニュー
 *
 * onOpen はスプレッドシートを開いたときに自動で実行され、メニューを追加するだけ（データは変更しない）。
 * 書き込みを伴う項目は安全ロックにより現在は実行できず、ロックのメッセージが表示される。
 * 本ファイルはGoogle Apps Script上では未実行・未検証です。
 */
function onOpen() {
  // 項目は MENU_ITEMS（ApplicantSheetLayout.gs）から作る。「はじめに」のメニューの説明も同じ一覧から作る
  const menu = SpreadsheetApp.getUi().createMenu('応募者管理');
  MENU_ITEMS.forEach(function(item) {
    if (item.sep) menu.addSeparator();
    menu.addItem(item.label, item.fn);
  });
  menu.addToUi();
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

/** 担当者操作：実行前に件数と内容を確認してから実行する */
function menuRunStaffOperations() {
  const ui = SpreadsheetApp.getUi();
  let preview;
  try {
    // 書き込みが許可されていなければ、確認画面を出す前に知らせる
    assertGASWriteEnabled_('runStaffOperations');
    preview = previewStaffOperations_();
  } catch (e) {
    ui.alert('担当者操作', '実行できませんでした：\n' + (e && e.message ? e.message : e), ui.ButtonSet.OK);
    return null;
  }
  if (preview.count === 0) {
    ui.alert('担当者操作', '実行する操作がありません。\n「要対応」シートの「操作」列で操作を選んでから実行してください。', ui.ButtonSet.OK);
    return null;
  }
  const answer = ui.alert('担当者操作の確認', preview.lines.join('\n'), ui.ButtonSet.YES_NO);
  if (answer !== ui.Button.YES) {
    ui.alert('担当者操作', '実行を取りやめました（何も変更していません）。', ui.ButtonSet.OK);
    return null;
  }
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
    return { lines: [
      '作成したシート：' + (created.length ? created.join('、') : 'なし'),
      'シートの見た目（並び順・色・列幅・折り返し）を整えました。',
      '版：' + APP_VERSION
    ] };
  });
}

function menuStartSchedule() {
  return runMenuAction_('定期実行の開始', gasStartScheduledIntake);
}

function menuStopSchedule() {
  return runMenuAction_('定期実行の停止', gasStopScheduledIntake);
}

function menuScheduleStatus() {
  return runMenuAction_('定期実行の状態', gasScheduleStatus);
}

function menuMigrateSheetLayout() {
  return runMenuAction_('シート構成の移行', gasMigrateSheetLayout);
}

function menuCreateApplicationForm() {
  return runMenuAction_('Googleフォームを作成', function() {
    const result = gasCreateApplicationForm();
    return { lines: [
      '応募フォームを作成しました。',
      '回答用URL：' + result.publishedUrl,
      '編集用URL：' + result.editUrl,
      '職種の選択肢：' + result.choices.join('、'),
      '',
      '※ 回答はすぐにはシートに反映されません。「取り込み・返信を実行」（本番では定期実行）のときに取り込まれます。'
    ] };
  });
}

function menuSyncFormJobChoices() {
  return runMenuAction_('応募フォームの職種を更新', function() {
    const result = gasSyncFormJobChoices();
    return { lines: ['職種の選択肢を更新しました：' + result.choices.join('、')] };
  });
}
