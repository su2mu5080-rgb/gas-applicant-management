/**
 * 応募通知メールの解析
 * ローカル検証専用・Gmail／スプレッドシートへのアクセスなし
 *
 * 入力はGmailから取り出した値だけを持つ単純なオブジェクト（MailDTO）：
 *   { messageId, threadId, subject, from, date, plainBody }
 * Gmailとの接続は GasAdapters.gs の gasFetchMails_() が担当する。
 *
 * 個人情報保護のため、解析結果に本文全文は含めない。
 */

/** 本文の項目名（NFKC正規化後の文字列で照合。長い名前を優先するため、正規表現側で順に試す） */
const MAIL_FIELD_LABELS = Object.freeze({
  name: ['氏名(漢字)', 'お名前(漢字)', '応募者氏名', '応募者名', '氏名', 'お名前', '名前'],
  email: ['PCメールアドレス', '連絡先メールアドレス', 'メールアドレス', 'Eメール', 'E-mail', 'Email', 'Mail', 'メール'],
  job: ['応募職種', '募集職種', '応募求人', '求人タイトル', '求人名', '応募先', '職種'],
  jobId: ['募集案件ID', '案件ID', '求人ID', '求人番号', '求人No.', '求人No', 'お仕事No.', 'お仕事No', '仕事番号']
});

/** 見出しの先頭に付く記号（■氏名、●お名前、・職種 など） */
const MAIL_LABEL_MARKS = '[■□●○◆◇▼▽▶▷★☆・*\\-]*';

function escapeRegExp_(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 見出しらしい行か（「項目名の次の行に値」の形式で、次の行が別の見出しなら値として扱わない） */
function isLabelLikeLine_(line) {
  const text = String(line || '').trim();
  if (!text) return false;
  if (/^mailto:/i.test(text)) return false;
  if (/^[■□●○◆◇▼▽▶▷★☆・]/.test(text)) return true;
  if (/^[【\[][^】\]]+[】\]]/.test(text)) return true;
  return /^[^:\s@]{1,20}\s*:/.test(text);
}

/**
 * 本文から項目の値を取り出す。対応する書き方：
 *   氏名：山田 太郎 ／ 氏名: 山田 太郎 ／ 【氏名】山田 太郎 ／ ■氏名：山田 太郎
 *   氏名　山田 太郎（空白区切り）
 *   ■氏名        ← 見出しだけの行
 *   山田 太郎     ← 次の行が値（次の行が別の見出しなら値なしとする）
 * 項目名の直後は「】」「:」「空白」に限る（「職種名：」を「職種」と誤認しない、
 * 「氏名（カナ）：」を氏名と誤認しない）。最初に見つかった行を採用する。
 */
function extractMailField_(lines, labels, accept) {
  const alt = '(?:' + labels.map(escapeRegExp_).join('|') + ')';
  // 区切りの種類を後で判別できるよう、空白区切りは別のグループにする
  const pattern = new RegExp(
    '^\\s*' + MAIL_LABEL_MARKS + '\\s*(?:[【\\[]\\s*' + alt + '\\s*[】\\]]\\s*:?|' + alt + '(?:\\s*:|(\\s+)|$))\\s*(.*)$',
    'i'
  );
  const ok = typeof accept === 'function' ? accept : function() { return true; };
  let firstValue = '';

  for (let i = 0; i < lines.length; i++) {
    const match = pattern.exec(lines[i]);
    if (!match) continue;

    const spaceSeparated = !!match[1];
    let value = match[2].trim();

    // 空白区切りは文章の行（「名前 を入力してください。」など）を誤認しやすいため、文末の句点がある行は除く
    if (spaceSeparated && /。/.test(value)) continue;

    if (!value) {
      // 見出しだけの行：次の空でない行を値とみなす（2行先まで。別の見出しなら値なし）
      for (let j = i + 1; j < lines.length && j <= i + 2; j++) {
        const next = String(lines[j] || '').trim();
        if (!next) continue;
        value = isLabelLikeLine_(next) ? '' : next;
        break;
      }
    }

    if (value && ok(value)) return value;
    // 条件に合う値がなかった場合に備えて、最初の値を覚えておく（形式不正として利用者に知らせるため）
    if (value && !firstValue) firstValue = value;
    if (!value && !spaceSeparated && !firstValue) return '';
  }
  return firstValue;
}

/** 「山田 <taro@example.com>」「mailto:…」などからアドレスだけを取り出す */
function extractEmailAddress_(value) {
  const text = nfkc_(value).trim();
  if (!text) return '';

  const angle = /<\s*([^<>\s]+@[^<>\s]+)\s*>/.exec(text);
  if (angle) return normalizeEmail_(angle[1].replace(/^mailto:/i, ''));

  const plain = /(?:mailto:)?([^\s<>()"'、，,;]+@[^\s<>()"'、，,;]+)/i.exec(text);
  return plain ? normalizeEmail_(plain[1]) : normalizeEmail_(text);
}

/**
 * @param {object} mail MailDTO
 * @returns {{ok: boolean, errors: string[], applicant: object, meta: object}}
 */
function parseApplicationMail_(mail) {
  const source = mail || {};
  const body = nfkc_(source.plainBody || '');
  const lines = body.split(/\r?\n/);
  const errors = [];

  const applicant = {
    name: normalizeNameDisplay_(extractMailField_(lines, MAIL_FIELD_LABELS.name)),
    // メールは「@」を含む候補だけを採用（署名の「Mail: 〜」より前の行に本人の値がなくても誤認しにくくする）
    email: extractEmailAddress_(extractMailField_(lines, MAIL_FIELD_LABELS.email, function(v) {
      return v.indexOf('@') !== -1;
    })),
    job: String(extractMailField_(lines, MAIL_FIELD_LABELS.job) || '').trim(),
    jobId: normalizeIdentifier_(extractMailField_(lines, MAIL_FIELD_LABELS.jobId)),
    messageId: normalizeIdentifier_(source.messageId)
  };

  if (!applicant.messageId) errors.push('メッセージIDがありません');
  if (!applicant.name) errors.push('氏名がありません');
  if (!applicant.email) errors.push('メールアドレスがありません');
  else if (!isValidEmail_(applicant.email)) errors.push('メールアドレスの形式が不正です');
  if (!applicant.job) errors.push('応募職種がありません');

  return {
    ok: errors.length === 0,
    errors: errors,
    applicant: applicant,
    meta: {
      subject: String(source.subject || ''),
      receivedAt: source.date ? String(source.date) : '',
      threadId: String(source.threadId || '')
    }
  };
}

/**
 * 案件IDの引き当て
 * 優先順位：本文の案件ID（案件マスターに存在するもの）→ 職種名の完全一致 → 件名キーワード
 * 該当なし・複数該当の場合は空にし、担当者確認に回す。
 *
 * @param {object} applicant parseApplicationMail_() の applicant
 * @param {string} subject メール件名
 * @param {Array<{jobId, jobName, subjectKeyword, active}>} jobMaster 案件マスター
 * @returns {{jobId: string, source: string, warning: string}}
 */
function resolveJobId_(applicant, subject, jobMaster) {
  const master = (jobMaster || []).filter(function(row) {
    return row && normalizeIdentifier_(row.jobId) && row.active !== false;
  });
  const bodyJobId = normalizeIdentifier_(applicant && applicant.jobId);

  if (bodyJobId) {
    if (master.length === 0) {
      return { jobId: bodyJobId, source: '本文（募集案件が未登録）', warning: '' };
    }
    const found = master.find(function(row) {
      return normalizeIdentifier_(row.jobId) === bodyJobId;
    });
    if (found) return { jobId: bodyJobId, source: '本文', warning: '' };
    return {
      jobId: '',
      source: '',
      warning: '本文の案件ID「' + bodyJobId + '」は「募集案件」シートにないか無効です'
    };
  }

  if (master.length === 0) {
    return { jobId: '', source: '', warning: '案件IDを特定できません（募集案件が未登録）' };
  }

  const byName = master.filter(function(row) {
    return row.jobName && isSameName_(row.jobName, applicant && applicant.job);
  });
  if (byName.length === 1) {
    return { jobId: normalizeIdentifier_(byName[0].jobId), source: '職種名', warning: '' };
  }
  if (byName.length > 1) {
    return { jobId: '', source: '', warning: '職種名に該当する案件が複数あります' };
  }

  const normalizedSubject = nfkc_(subject);
  const bySubject = master.filter(function(row) {
    const keyword = nfkc_(row.subjectKeyword).trim();
    return keyword && normalizedSubject.indexOf(keyword) !== -1;
  });
  if (bySubject.length === 1) {
    return { jobId: normalizeIdentifier_(bySubject[0].jobId), source: '件名', warning: '' };
  }
  if (bySubject.length > 1) {
    return { jobId: '', source: '', warning: '件名に該当する案件が複数あります' };
  }

  return { jobId: '', source: '', warning: '案件IDを特定できません' };
}
