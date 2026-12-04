# Relatório — Terceira etapa (auditoria independente e correções de integridade)

Versão do aplicativo: **3.0.0** · Formato de backup: **v2**.
Método: leitura do código real do ZIP → confirmação dos 4 problemas → correção → testes que **executam o código real** → empacotamento.

## 1. Auditoria: os 4 problemas apontados (confirmados no código da etapa 2)

| # | Problema | Confirmado? | Evidência no código original |
|---|----------|-------------|-------------------------------|
| 1 | Backup sem pendências | **Sim** | `gerarPublicarBackupOficial()` montava `{proximoIdOficina, proximoIdRota, oficinas, rotas}`; o mapa `equipecas_alteracoes_pendentes_v1` nunca entrava. `restaurarSubstituirTudo` só restaurava `pack.pendentes` se existisse (nunca existia). |
| 2 | Exclusão local reaparece | **Sim** | `excluirOficinaDireto()` só fazia `of.deletada = true`; `aplicarOficinasDaNuvem()` reconstruía a lista a partir do Firebase (`deletada:false`) e descartava o flag. |
| 3 | Sem controle de concorrência | **Sim** | `adminPublicarOficinas` fazia `batch.set(ref, data, {merge:true})` sem ler/comparar versão; a pendência não guardava versão-base. |
| 4 | Importação altera IDs sem atualizar rotas | **Sim** | `restaurarMesclarNovos()` trocava `novo.id = proximoIdOficina++` na colisão e copiava as rotas com `oficinaIds` antigos; rotas com ID colidente eram **descartadas em silêncio**. |

## 2. Problemas adicionais encontrados (relacionados) e corrigidos

| ID | Problema | Correção |
|----|----------|----------|
| X1 | Fotos locais de oficinas oficiais **perdidas** a cada sincronização (a nuvem não tem foto e a lista era substituída) | `aplicarCatalogoOficial` reaproveita `fotoDataUrl` local por UUID |
| X2 | Oficina excluída oficialmente por outro admin sumia do catálogo local **sem snapshot** → parada desaparecia das rotas | snapshot é gravado nas rotas antes de remover |
| X3 | ID oficial (`idNumerico`) podia colidir com ID de oficina local → duas oficinas com o mesmo ID e rota ambígua | oficial colidente passa a usar o UUID como ID; ID de cada oficial é estável entre sincronizações |
| X4 | `onclick="...(${of.id})"` quebrava (erro de sintaxe) com IDs em UUID | helper `idLit()`; lixeira não usa mais `+dataset.id` |
| X5 | Backend podia zerar `idNumerico` ao atualizar (payload com `idNumerico:null` + merge) | atualização usa **lista branca** de campos; `versao`/`idNumerico`/`deletada` não são graváveis pelo cliente |
| X6 | Cliente antigo podia **recriar** oficina excluída oficialmente (`criar` com mesmo UUID) | lápide em `_oficinas_excluidas`, checada na transação de criação |
| X7 | Após publicar, o app casava a oficina criada **pelo nome** (nomes iguais → oficina errada) | servidor devolve `localId`/`opId`; casamento por ID |
| X8 | Resolver conflito reaplicando a pendência inteira reverteria os campos do outro usuário (detectado pelo teste K11) | "manter minha" reaplica **só os campos que o usuário alterou**, sobre a versão atual |
| X9 | Comparação de senha própria | `sha256` + `timingSafeEqual` |
| X10 | `testes-locais.js` testava **réplicas** da lógica | substituído; todos os testes importam o código real |
| X11 | Duplicação de `normalizarOficina` (app.js × local-storage.js) | implementação única em `core.js` |

## 3. Correções — arquivo / função / teste / resultado

| Correção | Arquivos e funções | Testes | Resultado |
|----------|--------------------|--------|-----------|
| **1. Backup completo** | `core.js`: `criarBackupCompleto`, `interpretarBackup`, `restaurarSubstituir`; `local-storage.js`: `lerAuxiliares`, `gravarAuxiliares`; `app.js`: `gerarPublicarBackupOficial`, `aoSelecionarArquivoBackup`, `restaurarSubstituirTudo`, `aplicarRestauracao` | `testes-backup.js` B1–B13; `testes-app-integracao.js` A5, A6 | ✅ aprovados |
| **2. Exclusão local persistente** | `core.js`: `excluirLocalmente`, `restaurarLocalmente`, `aplicarCatalogoOficial`, `aplicarExclusaoOficial`; `local-storage.js`: `carregarExclusoes/salvarExclusoes`; `app.js`: `excluirOficinaDireto`, `aplicarOficinasDaNuvem`, `_restaurarLocal` | `testes-exclusao-local.js` E1–E13; `testes-app-integracao.js` A2, A3 | ✅ aprovados |
| **3. Concorrência** | `cloud-functions-core.js`: `criarServico().publicar/excluir` (transações); `cloud-functions.js` (wrappers); `core.js`: `registrarPendente`, `prepararPublicacao`, `aplicarResultadoPublicacao`, `resolverConflito`; `firebase-service.js`: `docParaOficina`; `admin-service.js`: `publicarComSenha`; `app.js`: `publicarSelecionadasNoFirebase`, `abrirModalConflitos`, `resolverConflitoUI`; `index.html`/`styles.css`: modal de conflitos | `testes-concorrencia.js` K1–K19; `testes-app-integracao.js` A4, A8 | ✅ aprovados (com **mock** de Firestore) |
| **4. IDs e rotas na importação** | `core.js`: `restaurarMesclar`, `remapearRota`, `reancorarRotas`, `verificarIntegridade`; `app.js`: `restaurarMesclarNovos`, `aplicarRestauracao` | `testes-ids-rotas.js` I1–I14; `testes-backup.js` B6c; `testes-app-integracao.js` A7 | ✅ aprovados |

### Como cada exigência foi atendida
- **Restauração em ordem**: validar/interpretar → restaurar → verificar integridade (aborta sem alterar nada se houver erro) → `_syncBloqueada` → salvar estado + pendências + exclusões → só então liberar sync. Nenhuma função de restauração/sincronização contém chamada de rede/publicação.
- **Sincronização**: lê pendências e exclusões do armazenamento **no momento da aplicação**, então resposta antiga não desfaz ação local; pendência mostrada com a edição do usuário, marcada `divergente` quando a versão da nuvem mudou.
- **Concorrência**: comparação e gravação **dentro de `runTransaction`** no servidor; conflito devolve `atual`, `pendente`, `base`, `camposAlteradosPorOutro`, `camposConflitantes`; reenvio com mesmo `opId` é idempotente; pendência legada **sem versão-base** nunca é aceita automaticamente.
- **Remapeamento**: mapa explícito `{de, para, motivo}` por importação; resolução **dentro do espaço de IDs do arquivo** (nunca troca global de números); UUID tem prioridade; sem UUID → correspondência por conteúdo só se for única e "forte" (endereço/cidade), senão vira ambiguidade; referências ambíguas/ausentes viram parada-snapshot **visível** ("Parada não identificada") + relatório — nunca apontam para oficina existente; snapshots históricos nunca são sobrescritos.

## 4. Resultado dos testes

`npm test` (74 asserts agrupados em 7 suítes) — **74/74 aprovados**:

| Suíte | Aprovados |
|-------|-----------|
| testes-backup.js | 13/13 |
| testes-exclusao-local.js | 12/12 |
| testes-concorrencia.js | 14/14 |
| testes-ids-rotas.js | 12/12 |
| testes-app-integracao.js (app.js real em `vm`) | 9/9 |
| testes-regressao.js (app.js real em `vm`) | 10/10 |
| testes-locais.js | 4/4 |

Os testes de integração acharam, durante o desenvolvimento, dois defeitos meus (função `restaurarMesclarNovos` antiga duplicada sobrescrevendo a nova; reaplicação indevida de campos ao resolver conflito) — ambos corrigidos antes da entrega.

**Reprovados:** nenhum na versão entregue.

**NÃO executados / dependem de terceiros:**
- `testes-emulador.js` (Firebase Emulator) — **não executado** (ambiente sem Java/firebase-tools/rede). Arquivo incluído; rodar com `firebase emulators:exec --only firestore "node testes-emulador.js"`.
- Qualquer teste no **Firebase real** (deploy das Functions, Secret Manager, regras publicadas, escrita direta bloqueada pelas regras, CORS, região) — **não executado**. Os testes de concorrência usam **mock** transacional (`FakeFirestore`), que reproduz o reexecutar-em-conflito do Firestore mas **não é** o Firestore.
- Navegador real (layout do novo modal de conflitos, Mapbox, GPS, câmera, ditação, WhatsApp real, PWA): **não testado visualmente**; o `app.js` foi exercitado em DOM falso. As funções de rota/Mapbox/WhatsApp cobertas foram as puras (links, otimização, distâncias).
- Regras do Firestore (`regras.txt`): apenas comentário alterado; **não** testadas com o Emulator.

## 5. Regras preservadas
Link público sem login/e-mail/instalação; leitura pública; escrita só via Functions com senha no servidor; rotas só locais (nunca vão ao Firebase); publicação sempre merge, sem substituir catálogo; duplicatas para revisão; nada publica automaticamente após importação; arquivos na raiz (sem subpastas); URL inalterada.

## 6. Limitações restantes (honestas)
1. `salvarEstado()` (inalterado) ainda grava **sem fotos** se o estado passar de ~4,5 MB; o backup gerado antes disso (em memória) tem as fotos — recomenda-se backup periódico. Solução definitiva = IndexedDB (fora do escopo).
2. Edição de uma oficina **durante** uma publicação em andamento mantém a pendência e provoca conflito na próxima publicação (seguro, mas exige revisão).
3. "Publicar locais/pendentes" ainda envia **todas** as locais/pendentes (agora com confirmação e contagem); não há seleção individual.
4. Pendências criadas antes desta versão não têm versão-base → na 1ª publicação aparecem como conflito `versao_base_ausente` (revisão consciente, sem perda).
5. Correspondência por conteúdo na importação sem UUID é heurística (única + endereço/cidade); casos duvidosos são reportados, mas o revisor é o usuário (relatório no console/alerta; não há tela dedicada de revisão para importações).
6. Guardas heurísticas: catálogo vazio recebido com oficiais locais é ignorado (evita apagar tudo por resposta anômala); se o catálogo oficial for realmente zerado, as oficiais locais permanecem até uma resposta não vazia.
7. Rate-limit de senha continua em memória por instância; publicação faz 1 transação por oficina (máx. 200 por chamada, cliente envia em lotes de 100).
8. Observados e **não alterados** (fora do escopo / decisão do proprietário): `SENHA_MODO_UI = '2525'` e token Mapbox no código do cliente (são visíveis a qualquer visitante — restrinja o token por URL no painel Mapbox); a senha de alternância de modo não é segurança real.
9. Não declaro o projeto "pronto para produção": faltam os testes do Emulator/Firebase real e em dispositivos.

## 7. Instruções de implantação
1. Preencher `firebase-config.js`; publicar `regras.txt` (`firebase deploy --only firestore:rules`).
2. Em pasta **separada**: `firebase init functions` (JavaScript, Node 20); copiar `cloud-functions.js` → `functions/index.js`, `cloud-functions-core.js` → `functions/cloud-functions-core.js`, `functions-package.json` → `functions/package.json`.
3. `firebase functions:secrets:set ADMIN_PASSWORD` (senha forte/nova) e `firebase deploy --only functions`.
4. Rodar `firebase emulators:exec --only firestore "node testes-emulador.js"` (opcional, recomendado).
5. Enviar os arquivos da raiz do ZIP para o repositório do GitHub Pages, **sem subpastas** (os arquivos de Functions e de teste podem ir junto: não são carregados pelo `index.html`).
6. **Compatibilidade de dados**: documentos oficiais existentes sem `versao` valem 0; nenhuma migração é necessária. Cada aparelho migra sozinho: exclusões locais antigas (`deletada:true`) viram exclusões persistentes na 1ª sincronização.

## 8. Configurações que dependem do proprietário
`firebase-config.js` (apiKey/projectId…), projeto Firebase + Firestore, publicação das regras, segredo `ADMIN_PASSWORD`, deploy das Functions e região, restrição do token Mapbox por domínio, push para o GitHub Pages, execução dos testes do Emulator/Firebase real.

## 9. Correção visual (pós-entrega): CSS inválido

**Sintoma:** app em produção sem cores (painéis transparentes, botões sem fundo).
**Causa-raiz:** `styles.css` começava com `<style>` (linha 1) e terminava com `</style>`, sobras da separação do HTML único em arquivos na etapa 1/2. Esse texto invalida a regra `:root`, e todas as variáveis de cor (`--fundo-card`, `--primaria`…) ficavam indefinidas. O defeito já existia no ZIP recebido; não foi introduzido pela etapa 3, mas o CSS novo do modal de conflitos também caía fora do trecho válido.
**Correção:** tags removidas + camada "Tema claro moderno (v3)" no fim do `styles.css` (maior contraste, cantos 18px, sombras suaves, botões com gradiente, barra inferior com pílula ativa, campos de 48px, modais brancos). Estrutura, ícones e comportamento intactos.
**Verificação:** renderizado em Chromium headless (390×844) — início, rotas, detalhe da rota, oficinas, formulário, ajustes, painel de backup e modal de conflitos. Não testado em aparelho real nem sob sol direto.

## 10. Correções pós-entrega: publicação "não sobe" e campo de senha

1. **Cartão de senha escondido:** todos os `.modal-overlay` tinham `z-index:500` e o Painel (`modalAdmin`) vem depois no HTML, cobrindo o cartão da senha. Agora `#modalSenha/#modalSenhaModo` = 700 e `#modalConflitos/#modalRestaurarOpcoes` = 600.
2. **Senha aceita, ação descartada (causa principal):** `app.js` e `admin-service.js` tinham dois fluxos de senha. O `app.js` guardava o callback em `_posSenhaAdminCb`, mas "Entrar" executava o `AdminService.validarSenhaAdmin`, que lia outro callback (vazio) → nada era publicado/excluído/restaurado. Agora `abrirModalSenha/fecharModalSenha` do `app.js` delegam ao AdminService (fluxo único). Teste `A10` (falhava antes, passa agora) usa o fluxo real, sem substituir `exigirSenhaAdmin`.
3. **Sugestão de senha:** campos de senha trocados para `type="text"` mascarado por CSS (`.campo-senha`) + `autocomplete="off"`, `name` neutro, `data-lpignore/1p-ignore/bwignore` — sem gerenciador de senhas. Não testado em Chrome Android real/Samsung Pass.

## 11. Pós-entrega: "publiquei e o outro navegador não recebe"

Verificado: `firebase-config.js` do proprietário coerente (projectId `equipecas-rotas`, região `southamerica-east1` = região das Functions); regras do Firestore equivalentes às do projeto.
Causa não determinável sem acesso ao Firebase do proprietário, porém o app **escondia o motivo**: erro de publicação em toast de 3 s e "Testar conexão" só testava a LEITURA.
Mudanças: `FirebaseService.diagnosticar()` (config → leitura direta do servidor → Cloud Function alcançável via `permission-denied`/`not-found`); "Testar conexão" agora mostra esse diagnóstico; publicação passa a exibir aviso **persistente** (sucesso com releitura do servidor e total real; falha com código + explicação em português); última publicação registrada no resumo do painel; `experimentalAutoDetectLongPolling` (navegadores/redes que bloqueiam o streaming do Firestore, ex.: Brave Shields — não testado em Brave real).
Testes: `testes-functions-wrapper.js` (cloud-functions.js real com SDK simulado: carrega, senha, rate-limit, publicação), K21, A12, A13. **Total 85/85.** O deploy real das Functions continua **não verificado**.

## 12. Pós-entrega: erro `[internal] internal` ao publicar
Sem texto do servidor, `functions/internal` indica que a chamada não chegou a uma função em execução (não implantada na região, plano Spark, bloqueio de CORS/permissão). `explicarErroFirebase` e `diagnosticar()` agora distinguem esse caso (`sem_resposta`) de um erro interno com mensagem do servidor. Adicionado `implantar-functions.sh` (Cloud Shell) — **testado apenas na etapa de montagem da pasta (`PREPARAR_APENAS=1`)**; instalação, login, secret e deploy reais **não foram executados** (sem rede/CLI no ambiente de auditoria). Teste A14.

## 13. Pós-entrega: "vincular o app ao Firebase"
O app Web já está registrado no console (print do proprietário) e `firebase-config.js` bate com ele (authDomain, projectId, storageBucket, messagingSenderId, appId iguais; apiKey diferia em 1 caractere, l/L na posição 20, **possível erro de leitura do print — conferir copiando do console**). Não há "vínculo de site" adicional: o site (GitHub Pages) só precisa carregar `firebase-config.js`; "Domínios autorizados" só vale para Firebase Auth (não usado). O que faltava era implantar as Cloud Functions. Criado `implantar-functions-tudo-em-um.sh` (1 arquivo) + `gerar-implantador.js` + teste W6 (conteúdo embutido == fontes). Deploy real **não executado** aqui.
