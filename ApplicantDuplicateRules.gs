/**
 * 応募者管理：B＋C方式の重複判定
 * ローカル検証専用
 * Gmail・スプレッドシートへのアクセスなし
 *
 * 判定の優先順位：
 *   1. 入力不備（氏名・メール・職種・メッセージIDのいずれかが欠落、またはメール形式不正）
 *   2. 同一メール再処理（同じメッセージID）
 *   3. 新規応募（同じメールアドレスの履歴なし）
 *   4. 氏名不一致（同じメールアドレスの履歴に、同じ氏名が1件もない）
 *   5. 募集案件IDなし
 *   6. 同一案件への再応募
 *   7. 別案件への応募
 *
 * 戻り値の shouldReply は「承認後に返信対象となりうるか」を表す。
 * 担当者確認待ちの場合、実際の返信可否は registerApplicationLocal_() が
 * 送信保留に上書きする（承認前に返信されることはない）。
 *
 * 変更点（2026-11-21）
 * - メールアドレスを全角→半角で正規化
 * - 氏名は空白・全角半角の違いを無視して比較
 * - 氏名不一致は「同じメールの履歴に同じ氏名が1件もない」場合のみ。
 *   担当者が別名を既存応募者に紐付けた後、本人の次回応募が
 *   毎回氏名不一致になる問題を解消
 */
function judgeApplicantApplication_(applicant, existingApplications) {
  const email = normalizeEmail_(applicant.email);
  const name = normalizeNameDisplay_(applicant.name);
  const job = String(applicant.job || '').trim();
  const messageId = normalizeIdentifier_(applicant.messageId);
  const jobId = normalizeIdentifier_(applicant.jobId);
  const existing = existingApplications || [];

  if (!name || !email || !job || !messageId || !isValidEmail_(email)) {
    return {
      decision: APPLICANT_DECISION.INVALID,
      shouldReply: false
    };
  }

  const sameMessage = existing.find(function(item) {
    return normalizeIdentifier_(item.messageId) === messageId;
  });

  if (sameMessage) {
    return {
      decision: APPLICANT_DECISION.SAME_MESSAGE,
      shouldReply: false
    };
  }

  const samePerson = existing.filter(function(item) {
    return normalizeEmail_(item.email) === email;
  });

  if (samePerson.length === 0) {
    return {
      decision: APPLICANT_DECISION.NEW,
      shouldReply: true
    };
  }

  const nameMatched = samePerson.some(function(item) {
    return isSameName_(item.name, name);
  });

  if (!nameMatched) {
    return {
      decision: APPLICANT_DECISION.REVIEW_NAME_MISMATCH,
      shouldReply: false
    };
  }

  if (!jobId) {
    return {
      decision: APPLICANT_DECISION.REVIEW_NO_JOB_ID,
      shouldReply: false
    };
  }

  const sameJob = samePerson.some(function(item) {
    return normalizeIdentifier_(item.jobId) === jobId;
  });

  if (sameJob) {
    return {
      decision: APPLICANT_DECISION.REVIEW_SAME_JOB,
      shouldReply: true
    };
  }

  return {
    decision: APPLICANT_DECISION.OTHER_JOB,
    shouldReply: true
  };
}
