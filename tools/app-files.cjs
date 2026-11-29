/**
 * 業務ロジック・GAS接続部のファイル一覧（読み込み順）
 * GASでは各ファイルが並び順に読み込まれるため、プロジェクト内の配置もこの順にする
 * （ApplicantCore.gs の定数を他のファイルが読み込み時に参照するため、先頭に置く）。
 */
'use strict';

const appFiles = [
  'TestHarness.gs',
  'ApplicantCore.gs',
  'ApplicantDuplicateRules.gs',
  'ApplicantHistoryManager.gs',
  'ApplicantPendingDuplicateGuard.gs',
  'ApplicantReviewActions.gs',
  'ApplicantReviewApproval.gs',
  'ApplicantJobIdManager.gs',
  'ApplicantMailParser.gs',
  'ApplicantFormIntake.gs',
  'ApplicantIntakeService.gs',
  'ApplicantReplyManager.gs',
  'ApplicantSheetSchema.gs',
  'ApplicantViews.gs',
  'ApplicantSheetLayout.gs',
  'ApplicantLabelPlanner.gs',
  'ApplicantStaffOperations.gs',
  'GasAdapters.gs',
  'ApplicantMain.gs',
  'ApplicantMenu.gs',
  'ApplicantInMemoryWorkbook.gs',
  'DemoData.gs',
  'DryRun.gs'
];

module.exports = { appFiles };
