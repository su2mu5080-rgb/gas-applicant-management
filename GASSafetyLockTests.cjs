
const fs = require('node:fs');
const path = require('node:path');

// 修正：未定義の sourceFile を参照して起動時に停止していた。
// エラーメッセージの意図どおり コード.gs.txt を検査対象にする。
const sourceFile = path.join(__dirname, 'コード.gs.txt');

if (!fs.existsSync(sourceFile)) {
  console.log('検査対象ファイルがありません：コード.gs.txt');
  process.exitCode = 1;
} else {
  const source = fs.readFileSync(sourceFile, 'utf8');

  const functionName = 'sendConsistencyAlertTest';

  const pattern = new RegExp(
    'function\\s+' + functionName + '\\s*\\([^)]*\\)\\s*\\{'
  );

  const match = pattern.exec(source);

  if (!match) {
    console.log('対象関数が見つかりません');
    process.exitCode = 1;
  } else {
    const start = match.index + match[0].length;
    const firstStatements = source
  .slice(start)
  .replace(/^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*/, '');

const hasGuard = /^assertGASWriteEnabled_\s*\(/.test(
  firstStatements
);

    console.log('検査対象：' + functionName);
    console.log(
      hasGuard
        ? 'PASS：関数の先頭に安全ロックがあります'
        : 'FAIL：関数の先頭に安全ロックがありません'
    );

    if (!hasGuard) {
      process.exitCode = 1;
    }
  }
}
