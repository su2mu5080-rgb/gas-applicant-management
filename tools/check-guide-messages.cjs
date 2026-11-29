/**
 * 「困ったとき」シートに書いたメッセージが、実際のプログラムのメッセージと一致しているかを確認する
 *   node tools/check-guide-messages.cjs
 * 「」で囲んだ表示（エラー：… や「…」と出る）を取り出し、本体のソースに同じ文があるかを調べる。
 * 文言を変えたのに「困ったとき」を直し忘れると失敗する。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { appFiles } = require('./app-files.cjs');

const root = path.join(__dirname, '..');
const sources = appFiles.filter(function(f) { return !/Views\.gs$/.test(f); })
  .map(function(f) { return fs.readFileSync(path.join(root, f), 'utf8'); })
  .concat([fs.readFileSync(path.join(root, 'verification/VerificationSafetyLock.js'), 'utf8')])
  .join('\n');

const ctx = vm.createContext({ console: console });
appFiles.forEach(function(f) { vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f }); });
const rows = vm.runInContext('TROUBLESHOOTING_ROWS', ctx);

let ng = 0;
let checked = 0;
rows.forEach(function(r) {
  const symptom = r[1];
  const m = symptom.match(/^(?:処理結果に)?「(.*)」と出る$/);
  if (!m) return;
  let text = m[1].replace(/^エラー：/, '');
  // 「…」「○○」は可変部分。前後の固定部分だけを確認する
  const parts = text.split(/…|○○/).map(function(p) { return p.replace(/^「|」$/g, ''); }).filter(function(p) { return p.length >= 4; });
  parts.forEach(function(p) {
    checked++;
    if (sources.indexOf(p) === -1) {
      ng++;
      console.log('NG：「困ったとき」の表示が実際のメッセージにありません：' + p);
    }
  });
});
console.log('困ったとき：メッセージの照合 ' + (checked - ng) + '/' + checked + '件一致');
if (ng > 0 || checked === 0) process.exit(1);
