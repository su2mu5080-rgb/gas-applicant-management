/**
 * 確認待ち応募の重複疑いを検出
 * ローカル検証専用
 * Gmail送信・シート操作なし
 *
 * 同じメールアドレス・同じ募集案件IDで「確認待ち」の応募が他にあれば重複疑いとする。
 *
 * 変更点（2026-11-21）
 * - 確認待ちキューだけでなく、応募履歴側の確認待ち（同一案件への再応募など）も検索する。
 *   以前は応募履歴側の確認待ちが2件あっても両方承認でき、二重返信のおそれがあった。
 */
function findPendingDuplicateLocal_(store, target) {
  if (!store || !target) {
    return {
      hasDuplicate: false,
      matches: []
    };
  }

  const email = normalizeEmail_(target.email);
  const jobId = normalizeIdentifier_(target.jobId);
  const messageId = normalizeIdentifier_(target.messageId);

  // 案件IDやメールアドレスが不明なら判定しない
  if (!email || !jobId) {
    return {
      hasDuplicate: false,
      matches: []
    };
  }

  const candidates = (store.reviewQueue || []).concat(store.applications || []);

  const matches = candidates.filter(function(item) {
    if (item === target) return false;

    // 同一メッセージの再処理は別扱い
    if (messageId && normalizeIdentifier_(item.messageId) === messageId) {
      return false;
    }

    return (
      item.reviewStatus === REVIEW_STATUS.PENDING &&
      normalizeEmail_(item.email) === email &&
      normalizeIdentifier_(item.jobId) === jobId
    );
  });

  return {
    hasDuplicate: matches.length > 0,
    matches: matches.map(function(item) {
      return {
        reviewId: item.reviewId,
        applicationId: item.applicationId,
        jobId: item.jobId,
        decision: item.decision
      };
    })
  };
}
