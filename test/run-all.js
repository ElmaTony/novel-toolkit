'use strict';

// 一键全量测试: node test/run-all.js
// 任何套件失败 → 退出码 1（安装/提交前必须全绿）

const cp = require('child_process');
const path = require('path');

const suites = ['syntax.test.js', 'engine.test.js', 'cool18-core.test.js', 'site-samples.test.js', 'panel.test.js', 'panel-host.test.js', 'batch.test.js', 'commands.test.js', 'audit-regression.test.js'];
let failed = 0;

for (const s of suites) {
  const r = cp.spawnSync(process.execPath, [path.join(__dirname, s)], { encoding: 'utf8' });
  const out = r.stdout || '';
  const hasCompletionSummary = /通过|PASS/.test(out);
  const ok = r.status === 0 && hasCompletionSummary;
  console.log('== ' + s + ' → ' + (ok ? 'PASS' : 'FAIL'));
  if (out) {
    process.stdout.write(out);
  }
  if (r.stderr) {
    process.stderr.write(r.stderr);
  }
  if (r.status === 0 && !hasCompletionSummary) {
    console.error('✗ 套件以退出码 0 结束但未输出完成汇总（疑似未决 Promise 静默提前退出）: ' + s);
  }
  if (!ok) {
    failed++;
  }
}

console.log(failed === 0 ? '\n全部测试通过 ✓' : '\n' + failed + ' 个套件失败 ✗');
process.exit(failed ? 1 : 0);
