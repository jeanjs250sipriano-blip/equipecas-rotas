# Relatório — Etapa 4: migração para o plano gratuito (Spark), sem Cloud Functions

Versão **4.0.0**. Escopo: remover Cloud Functions/Blaze; admin escreve direto no Firestore protegido por **Firebase Authentication + regras**; leitura/mesclagem automática; fila de verificação (`oficinas_pendentes`); senha operacional 3003.

## 1. Serviços pagos / dependentes do Blaze removidos
- **Cloud Functions** (`adminPublicarOficinas`, `adminExcluirOficina`, `adminBackupOficial`) — removidas.
- **Cloud Run** (usado por baixo pelas Functions v2), **Secret Manager** (`ADMIN_PASSWORD`), **Cloud Build/Artifact Registry** (deploy das Functions) — não são mais usados.
- SDK `firebase-functions-compat` removido do `index.html`; região de Functions removida da configuração.
- Arquivos removidos: `cloud-functions.js`, `cloud-functions-core.js`, `functions-package.json`, `implantar-functions*.sh`, `gerar-implantador.js`, `testes-functions-wrapper.js`, `testes-emulador.js`.

## 2. Arquivos modificados / criados
Alterados: `admin-service.js`, `app.js`, `core.js`, `firebase-service.js`, `firebase-config.js` (só comentários), `firebase.json`, `index.html`, `styles.css`, `regras.txt`, `package.json`, `README.md`, `executar-testes.js`, `test-helpers.js`, `testes-app-integracao.js`, `testes-concorrencia.js`, `testes-exclusao-local.js`.
Novos: `servico-admin.js`, `testes-pendentes.js`, `testes-regras-emulador.js`, este relatório.
Sem alteração funcional: `local-storage.js`, `firestore.indexes.json`, rotas/entregas/backup/restauração/mapa/otimização.

## 3. O que foi feito (por requisito do prompt)
| Req. | Implementação |
|------|----------------|
| 2 Leitura/sincronização | `FirebaseService.carregarCatalogo` + listener; `core.aplicarCatalogoOficial`: mescla por UUID/`idUnico`; **nunca apaga local por ausência**; atualizações de oficiais existentes aplicadas; rotas/entregas intactas; leitura independe de senha |
| 3 Senha 3003 | `admin-service.js` (constante `SENHA_ADMIN_OPERACIONAL`), só trava de interface |
| 4 Fila de verificação | `core.montarPendenteEnvio`, `app.enviarFilaVerificacao` (automática, sem senha/login, sem foto, retry offline), `FirebaseService.enviarPendente`; tela “Oficinas salvas em outros dispositivos para verificação” com dados completos, **Ver no mapa** (mesmo gerador do botão existente), **Adicionar esta oficina** (individual), Descartar; falha não tira da fila; duplicada informa e não duplica |
| 5 Publicação manual | `servico-admin.publicar`: mesclagem; novas adicionadas; existentes **ignoradas** (por ID, conteúdo, telefone); nunca apaga/sobrescreve; resumo adicionadas/ignoradas/erros; ID oficial = `idUnico` (idempotente) |
| 6 Segurança | `regras.txt` (abaixo); Authentication + UID admin; nenhuma credencial no código |
| 7 Preservação | testes de regressão e dos 4 pontos da etapa 3 mantidos e passando |

Mantidos da etapa 3 (agora executados no navegador do admin, em transações do Firestore): controle de concorrência por `versao`, lápides de exclusão oficial, snapshots nas rotas.

## 4. Regras finais do Firestore
Ver `regras.txt` (entregue). Resumo: `oficinas_oficiais` — leitura pública, criar/alterar/excluir só admin (com validação de tipos/tamanhos; criação bloqueada se houver lápide); `oficinas_excluidas` — leitura pública, escrita só admin; `oficinas_pendentes` — **qualquer um só CRIA** (campos fixos, `status='aguardando'`, `enviadoEm==request.time`, ID==`idUnico`), só admin lê/atualiza/exclui; todo o resto negado. Nunca há `allow write: if true`.

## 5. Configuração manual necessária no console Firebase
1. Authentication → ativar **E-mail/senha** e criar o usuário administrador. 2. Copiar o **UID** para `regras.txt` (substituir `COLE_AQUI_O_UID_DO_ADMINISTRADOR`). 3. Publicar as regras no console. 4. (Se necessário) adicionar `jeanjs250sipriano-blip.github.io` em Domínios autorizados. **Sem os passos 1–3 nenhuma gravação administrativa funciona** (falha segura).

## 6. Compatibilidade com o Spark — confirmação
Usa somente: Cloud Firestore, Firebase Authentication (e-mail/senha), GitHub Pages. Não há Functions, Cloud Run, Secret Manager, Storage nem servidor; nenhum código exige faturamento (verificado por teste estático `S16`). **Ressalva honesta:** não executei nada no Firebase real; a compatibilidade decorre de só haver chamadas ao Firestore/Auth, que existem no Spark. Limites do Spark (50 mil leituras/20 mil escritas por dia) podem ser atingidos — ao estourar, as operações falham até o dia seguinte (sem cobrança).

## 7. Testes
`npm test` → **todos os testes automatizados passam** (ver contagem na saída). Novos em `testes-pendentes.js` (S1–S17): leitura sem login; sincronização sem duplicar; fila (aceita/recusa malformados); admin vê fila (visitante e conta errada não); aprovação individual; já-existente/parecida; falha mantém na fila; publicação de 400 oficinas e republicação ignorando existentes; bloqueio de não autorizados; lápide; adoção pelo aparelho de origem; `app.js` real (salvar → fila; mapa; aprovar); ausência de Functions; análise estática das regras.

**Classificação:**
- ✅ Executados e aprovados: todos acima (contra Firebase **falso** com **simulação** das regras).
- ⚠ **Simulação das regras**: lê do `regras.txt` apenas as listas de campos e o UID; tipos/limites e decisões (admin/visitante) foram espelhados à mão no helper. **Não substitui** o teste real.
- ❌ **Não executados**: `testes-regras-emulador.js` (regras reais no Emulator — sem Java/rede aqui); qualquer teste no Firebase real; login real no Authentication; navegador/aparelho real.

## 8. Limitações / riscos
1. **Fila é pública para criar**: qualquer pessoa que conheça o projeto pode enviar cadastros falsos (validados em formato, mas não em verdade) e consumir cota de escrita. Mitigação recomendada (não implementada): Firebase **App Check** (compatível com Spark) ou revisar/descartar periodicamente.
2. A chave `apiKey` e o projectId são públicos por natureza; a segurança está nas regras.
3. O UID do admin fica nas regras (não é segredo). A conta do admin precisa de senha **forte**; a senha 3003 não protege nada.
4. Oficina editada **depois** de enviada à fila não reenvia a alteração (a fila é só criação; o admin vê a versão enviada).
5. Fotos **não** são enviadas à fila/catálogo (documentos pequenos; permanecem locais).
6. O app lê o catálogo inteiro a cada abertura (e o listener) — ver cotas; otimização possível (leitura incremental) não implementada.
7. Se um aparelho for o do admin (logado), não envia à fila (publica direto); oficinas antigas/importadas **não** vão à fila (só as cadastradas após esta versão).
8. Exclusão oficial só propaga a aparelhos que leem as lápides; aparelhos offline por muito tempo mantêm a cópia até a próxima sincronização.
9. Troca de aparelho do admin exige novo login (senha da conta Firebase).

---

# Etapa 4.1 — Autenticação removida (decisão do proprietário): somente senha 3003

**Pedido:** tirar o login por e-mail; usar só a senha 3003 para publicar, aprovar e excluir (para poder entrar no aparelho de outro motorista sem colocar o e-mail pessoal).

**O que mudou:** removidos Firebase Authentication (SDK, login, modal, botão “Sair”, UID nas regras), `ehAdminLogado/loginAdmin/...`; `admin-service.js` só confere a 3003; `regras.txt` reescrito (sem `isAdmin`).

**Novas regras (resumo):** leitura pública; criação/alteração **sem login**, mas validadas; **ninguém apaga documentos** (`allow delete: if false` nas 3 coleções) — a exclusão oficial virou **lápide** (o documento permanece oculto e os aparelhos o ignoram); alterar oficina oficial exige `versao+1`; a fila (`oficinas_pendentes`) é legível, só aceita criação e depois só `status/processadoEm/oficialId`; lápide só criar. Ajustes de código: `core.aplicarCatalogoOficial` ignora documentos com lápide; `servico-admin` checa lápide antes de criar/atualizar.

**⚠ Risco assumido (importante):** sem autenticação, **qualquer pessoa que consulte o código do site (que contém projectId/apiKey e a senha 3003) pode publicar/alterar oficinas e gravar lápides** respeitando as validações. Lápides **não são reversíveis pelo app** (não há tela para desfazer; só pelo console do Firebase). Alterações maliciosas em oficinas existem ao alcance de quem queira. Mitigações disponíveis no futuro: Firebase App Check, ou reativar o login do administrador. Backups locais e o “Baixar backups (catálogo oficial)” são a rede de segurança — **faça backup do catálogo periodicamente**.

**Testes:** `npm test` → 95/95 (Firebase falso + simulação das regras). **Não executados:** `testes-regras-emulador.js` (regras reais), Firebase real, aparelho real.
