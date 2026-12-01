# Relatório técnico — Segunda etapa (correção crítica)

## Bugs corrigidos

| # | Problema | Correção | Arquivo(s) |
|---|----------|----------|------------|
| 1 | `normalizarOficina` descartava uuid, origem, oficialId | Preserva identidade, metadados e campos desconhecidos de backups | `app.js` |
| 2 | Backup antigo perdia IDs, rotas e fotos; substituía e publicava | `interpretarBackupCompleto`; mescla/substitui com confirmação; **não publica** no Firebase | `app.js` |
| 3 | Publicação de pendentes tratada como duplicata | `_operacao: atualizar` + `_oficialId`; backend faz merge no doc correto | `app.js`, `admin-service.js`, `cloud-functions.js` |
| 4 | `excluirOficinaDireto` removia `oficinaIds` das rotas e exigia senha local | Exclusão local sem senha; snapshot em `paradasSnapshot`; oficial via Function | `app.js` |
| 5 | Secret Manager não vinculado às functions | API v2 `defineSecret` + `secrets: [ADMIN_PASSWORD]` em cada `onCall` | `cloud-functions.js`, `README.md` |
| 6 | `semear()` preenchia dados fictícios se Firebase falhasse | Guard `EQUIPECAS_MODO_DEMO`; boot não semeia em falha/vazio | `app.js` |
| 7 | Batch Firestore reutilizado após `commit()` | `commitEmLotes` cria **novo** batch a cada fatia | `cloud-functions.js` |
| 8 | Detecção de duplicatas fraca | UUID, oficialId, telefone, chave nome+endereço+cidade+estado | `admin-service.js`, `cloud-functions.js` |
| 9 | `obterLocaisRota` ignorava oficinas excluídas | Resolve via `paradasSnapshot` | `app.js` |

## Funções principais modificadas

- `normalizarOficina`, `excluirOficinaDireto`, `preservarSnapshotNasRotas`, `obterLocaisRota`
- `interpretarBackupCompleto`, `normalizarOficinasBackup`, `aoSelecionarArquivoBackup`
- `restaurarSubstituirTudo`, `restaurarMesclarNovos`, `finalizarRestauracao`
- `publicarSelecionadasNoFirebase`, `excluirOficinaOficialmente`, `semear`, boot inicial
- Cloud Functions: `adminPublicarOficinas`, `adminExcluirOficina`, `adminBackupOficial`

## Funcionalidades preservadas

Interface, navegação, rotas, otimização, Mapbox, GPS, fotos locais, WhatsApp, modo UI, lixeira local, ditação, backups, experiência sem login, URL pública.

## Testes executados

| Teste | Resultado |
|-------|-----------|
| Unitários Node (`testes-locais.js`): identidade, backup IDs/fotos, snapshot, colisão id, pendente, não-publicação automática | **Aprovado** (17 asserts) |
| Sintaxe / presença de segredos no frontend (`$2a$10`, senha 3003) | **Aprovado** (ausentes) |
| Deploy real Firebase / E2E com projeto do proprietário | **Não executado** (depende de configuração externa) |
| Escrita direta no Firestore pelo navegador | **Não executado** (requer projeto real; regras em `regras.txt` negam write) |

## Configurações que ainda dependem do proprietário

1. Preencher `firebase-config.js`
2. Publicar `regras.txt`
3. `firebase functions:secrets:set ADMIN_PASSWORD` + deploy de `cloud-functions.js`
4. Migrar dados do JSONBin via backup local → publicar com senha
5. Push para o repositório do GitHub Pages

## Limitações e riscos remanescentes

- Conflito de edição concorrente (dois admins) é reportado de forma simples; UI de resolução detalhada lado a lado ainda é básica (console + contagem).
- Rate-limit das Functions é por instância (suficiente para o volume atual).
- Fotos continuam apenas locais.
- Deploy das Functions exige pasta `functions/` fora do repo Pages.

## Critérios de conclusão

- Identidade de oficinas preservada: **sim**
- Backups antigos restauráveis sem perda indevida: **sim** (lógica + testes unitários)
- Rotas/snapshots intactos após exclusão: **sim**
- Pendentes publicáveis como update: **sim**
- Exclusão oficial definitiva com auditoria: **sim** (código)
- Secrets vinculados: **sim** (código v2)
- Sem dados fictícios em falha de rede: **sim**
- Lotes Firestore corretos: **sim**
- Sem login para motoristas: **sim**
