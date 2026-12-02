/** Executa todas as suítes e imprime um resumo. Uso: node executar-testes.js */
'use strict';
const { spawnSync } = require('child_process');
const suites = ['testes-backup.js', 'testes-exclusao-local.js', 'testes-concorrencia.js', 'testes-functions-wrapper.js', 'testes-ids-rotas.js', 'testes-app-integracao.js', 'testes-regressao.js', 'testes-locais.js'];
let tot = 0, ok = 0, falhou = [];
suites.forEach((f) => {
  const r = spawnSync(process.execPath, [f], { encoding: 'utf8', cwd: __dirname });
  process.stdout.write(r.stdout); if (r.stderr) process.stderr.write(r.stderr);
  const m = /(\d+)\/(\d+) aprovados/.exec(r.stdout || '');
  if (m) { ok += +m[1]; tot += +m[2]; }
  if (r.status !== 0) falhou.push(f);
});
console.log('\n================ RESUMO ================');
console.log('Aprovados: ' + ok + ' / ' + tot + (falhou.length ? '  | Suítes com falha: ' + falhou.join(', ') : '  | TODAS AS SUÍTES OK'));
process.exit(falhou.length ? 1 : 0);
