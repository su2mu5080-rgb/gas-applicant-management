/**
 * 安全ロック静的検査
 * - コード.gs.txt と全ての .gs ファイルを検査する
 * - 危険な呼び出しを含む関数は、先頭で assertGASWriteEnabled_() を呼ぶ必要がある
 * - スキャナ自体が危険な関数を検出できることを、陰性サンプルで確認する
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { scanSource } = require('./tools/safety-scan.cjs');

const dir = __dirname;
let checked = 0;
let passed = 0;
let failed = 0;

function report(file, scan) {
  if (scan.topLevelDanger.length > 0) {
    failed++;
    console.log('FAIL：' + file + '（関数外の危険な呼び出し：' + scan.topLevelDanger.join(', ') + '）');
  }
  for (const r of scan.results) {
    checked++;
    if (r.guarded) {
      passed++;
      console.log('PASS：' + r.name);
    } else {
      failed++;
      console.log('FAIL：' + file + ' / ' + r.name + '（' + r.danger.join(', ') + '）');
    }
  }
}

// 1. 元コード
const mainFile = 'コード.gs.txt';
report(mainFile, scanSource(fs.readFileSync(path.join(dir, mainFile), 'utf8')));

// 2. 追加の .gs ファイル（テスト・業務ロジック・GAS接続部を含む全て）
const gsFiles = fs.readdirSync(dir).filter(function(f) { return f.endsWith('.gs'); }).sort()
  .concat(['verification/VerificationSafetyLock.js']);
for (const file of gsFiles) {
  report(file, scanSource(fs.readFileSync(path.join(dir, file), 'utf8')));
}

console.log('\n=== 安全ロック検査結果 ===');
console.log('検査ファイル：' + (gsFiles.length + 1) + '件');
console.log('検査対象関数：' + checked + '件');
console.log('PASS：' + passed + '件');
console.log('FAIL：' + failed + '件');

// 3. スキャナの陰性テスト：ロックのない関数を確実に検出できること
const negative = scanSource(
  fs.readFileSync(path.join(dir, 'GASSafetyNegativeSample.gs.txt'), 'utf8')
);
const unsafe = negative.results.find(function(r) { return r.name === 'unsafeSample'; });
const safe = negative.results.find(function(r) { return r.name === 'safeSample'; });
const negativeOk = !!unsafe && unsafe.guarded === false && !!safe && safe.guarded === true;

console.log('\n=== スキャナ陰性テスト ===');
console.log(
  (negativeOk ? 'PASS' : 'FAIL') +
  '：ロックのない unsafeSample を検出し、safeSample は合格'
);

if (failed > 0 || !negativeOk) {
  process.exitCode = 1;
}
