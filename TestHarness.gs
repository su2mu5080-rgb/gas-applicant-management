/**
 * ローカルテスト用の共通ヘルパー
 * 架空データ専用・Gmail／スプレッドシートへのアクセスなし
 *
 * 出力形式は既存テストと揃える（「名前 / PASS / 実際：… / 期待：…」）。
 * run-tests.cjs は PASS／FAIL 行と「n/m件成功」行を集計する。
 */
function createTestSuite_(suiteName) {
  let passed = 0;
  let total = 0;

  function format_(value) {
    if (value === undefined) return 'undefined';
    if (value === null) return 'null';
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
  }

  return {
    check: function(name, actual, expected) {
      total++;
      const success = actual === expected;
      if (success) passed++;

      console.log(
        name + ' / ' + (success ? 'PASS' : 'FAIL') +
        ' / 実際：' + format_(actual) +
        ' / 期待：' + format_(expected)
      );
      return success;
    },

    done: function() {
      console.log(
        suiteName + '結果：' + passed + '/' + total + '件成功'
      );
      return { passed: passed, total: total };
    }
  };
}
