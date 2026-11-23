/**
 * Googleフォームからの応募の取り込み（回答 → 応募者情報）
 * ローカル検証専用・フォーム／Gmail／スプレッドシートへのアクセスなし
 *
 * フォームの回答は項目ごとに分かれているため、メール本文のような解析は不要。
 * 回答は「メールと同じ形の入力（MailDTO＋解析済みの結果）」に変換し、
 * processIncomingMails_() でGmailの応募と同じ重複判定・確認待ち・返信の流れに乗せる。
 *
 * 二重取り込みの防止：回答IDに接頭辞を付けた値（form-<回答ID>）をメッセージIDとして扱う。
 *
 * フォームの読み取り・作成は GasAdapters.gs（gasFetchFormResponses_ / gasCreateApplicationForm）。
 */

const APPLICATION_FORM = Object.freeze({
  TITLE: '応募フォーム',
  Q_NAME: '氏名',
  Q_EMAIL: 'メールアドレス',
  Q_JOB: '応募職種',
  ID_PREFIX: 'form-',
  SOURCE_LABEL: '受付：応募フォーム'
});

/** 案件マスターの有効な案件から、フォームの職種の選択肢を作る（例：事務スタッフ（JOB-101）） */
function buildFormJobChoices_(jobMaster) {
  return (jobMaster || [])
    .filter(function(row) {
      return row && row.active !== false && normalizeIdentifier_(row.jobId) && String(row.jobName || '').trim();
    })
    .map(function(row) {
      return String(row.jobName).trim() + '（' + normalizeIdentifier_(row.jobId) + '）';
    });
}

/** 選択肢「事務スタッフ（JOB-101）」から職種名と案件IDを取り出す。括弧がなければ職種名のみ */
function parseFormJobChoice_(text) {
  const value = nfkc_(text).trim();
  const match = /^(.*?)\s*\(\s*([^()]+?)\s*\)\s*$/.exec(value);
  if (!match) return { job: value, jobId: '' };
  return { job: match[1].trim(), jobId: normalizeIdentifier_(match[2]) };
}

function formMessageId_(responseId) {
  return APPLICATION_FORM.ID_PREFIX + String(responseId || '').trim();
}

/**
 * フォームの回答1件を、取り込み処理に渡す形に変換する
 * @param {object} response { responseId, timestamp, answers: { 質問タイトル: 回答 } }
 * @returns {object} MailDTO と同じ項目＋ parsed（解析済みの結果）
 */
function formResponseToIntakeItem_(response) {
  const source = response || {};
  const answers = source.answers || {};
  const errors = [];
  const choice = parseFormJobChoice_(answers[APPLICATION_FORM.Q_JOB]);
  const responseId = String(source.responseId || '').trim();

  const applicant = {
    name: normalizeNameDisplay_(answers[APPLICATION_FORM.Q_NAME]),
    email: extractEmailAddress_(answers[APPLICATION_FORM.Q_EMAIL]),
    job: choice.job,
    jobId: choice.jobId,
    messageId: responseId ? formMessageId_(responseId) : ''
  };

  if (!responseId) errors.push('回答IDがありません');
  if (!applicant.name) errors.push('氏名がありません');
  if (!applicant.email) errors.push('メールアドレスがありません');
  else if (!isValidEmail_(applicant.email)) errors.push('メールアドレスの形式が不正です');
  if (!applicant.job) errors.push('応募職種がありません');

  return {
    messageId: applicant.messageId,
    threadId: '',
    subject: APPLICATION_FORM.TITLE,
    from: '',
    date: source.timestamp ? String(source.timestamp) : '',
    source: APPLICATION_FORM.SOURCE_LABEL,
    parsed: {
      ok: errors.length === 0,
      errors: errors,
      applicant: applicant,
      meta: { subject: APPLICATION_FORM.TITLE, receivedAt: source.timestamp || '', threadId: '' }
    }
  };
}

function formResponsesToIntakeItems_(responses) {
  return (responses || []).map(formResponseToIntakeItem_);
}
