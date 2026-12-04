# Equipe Peças – Rotas

Aplicativo web (HTML/CSS/JS puro) hospedado no **GitHub Pages**, com banco local no navegador de cada aparelho e um **catálogo central de oficinas no Firebase — somente plano gratuito (Spark)**: Cloud Firestore + Firebase Authentication. **Sem Cloud Functions, sem Cloud Run, sem servidor, sem Blaze, sem cartão.**

URL: https://jeanjs250sipriano-blip.github.io/equipecas-rotas/

## Como funciona

| Quem | O que pode | Como é garantido |
|------|-----------|-------------------|
| Qualquer motorista/funcionário (sem login, sem senha) | Ler o catálogo oficial; cadastrar oficinas **localmente**; enviar o cadastro à **fila de verificação** | Regras do Firestore: leitura pública; `oficinas_pendentes` só aceita **criar** (com validação de campos) |
| Administrador | Publicar oficinas, aprovar pendentes, excluir oficialmente, ler a fila | Senha operacional **3003** (trava de tela) **+ login no Firebase Authentication** — e o **Firestore** só aceita a conta cujo UID está em `regras.txt` |

> A senha **3003** está no código público: serve só para evitar toques acidentais. **Quem protege o banco são as regras do Firestore + o login do administrador.** Se o UID das regras não for configurado, ninguém consegue gravar (falha segura).

### Fluxo das oficinas
1. O funcionário salva uma oficina → fica no banco local **e** vai (automaticamente, sem senha) para `oficinas_pendentes` (sem foto). Offline: tenta de novo depois.
2. O administrador abre **Ajustes → Painel → “Oficinas salvas em outros dispositivos para verificação”** (senha 3003 + login), confere os dados, abre o **mapa** e toca **Adicionar esta oficina** (uma por vez). Duplicada → informa e não duplica. Falha → continua na fila.
3. Todo aparelho, ao abrir (e em tempo real), lê o catálogo, **mescla** com as oficinas locais (por identificação única), nunca apaga oficinas locais nem rotas.
4. Publicação em lote (**Publicar oficinas deste aparelho no catálogo oficial**): mesclagem; existentes são ignoradas; no fim mostra **adicionadas / ignoradas / erros**.

## Configuração (uma vez) — tudo pelo navegador, sem instalar nada

1. **Firestore** já criado (modo produção).
2. **Authentication → Método de login → ativar “E-mail/senha”.**
3. **Authentication → Usuários → Adicionar usuário**: e-mail + senha **forte** do administrador. Copie o **UID do usuário**.
4. Abra `regras.txt`, troque `COLE_AQUI_O_UID_DO_ADMINISTRADOR` pelo UID e **cole o conteúdo em Firestore → Regras → Publicar**.
5. `firebase-config.js` com os dados do app Web (já feito; **não sobrescreva o seu ao subir arquivos**).
6. Suba os arquivos da raiz para o GitHub Pages (sem subpastas).
7. No app: Ajustes → Painel → **Testar conexão** (deve mostrar leitura OK; após logar, “administrador OK”).

Se o login falhar com “domínio não autorizado”: Authentication → Configurações → Domínios autorizados → adicione `jeanjs250sipriano-blip.github.io`.

## Cotas do plano gratuito (Spark)
Firestore: 50 mil leituras/dia e 20 mil escritas/dia. Cada abertura do app lê o catálogo (≈ 400 a 800 leituras com 400 oficinas), então ~60 aberturas/dia somadas já chegam a 50 mil. **No Spark, ao estourar a cota as operações falham até o dia seguinte — não há cobrança.** O app continua funcionando com os dados locais. Alerta/monitoramento: Firebase Console → Uso.

## Arquivos (raiz do repositório)
| Arquivo | Função |
|---------|--------|
| `index.html`, `styles.css`, `app.js` | Interface e lógica de tela |
| `core.js` | Regras de negócio puras (backup v2, restauração, remapeamento de IDs, exclusão local, sincronização, pendências/versão, fila de verificação). Roda no navegador e no Node |
| `servico-admin.js` | Operações administrativas executadas no navegador do admin (publicar por mesclagem com transações, aprovar/descartar pendentes, excluir oficial) |
| `firebase-service.js` | Firestore + Authentication (leitura pública, login do admin, envio à fila, diagnóstico) |
| `admin-service.js` | Senha operacional 3003 + login do administrador |
| `local-storage.js` | Persistência local (estado, pendências, exclusões locais) |
| `firebase-config.js` | Configuração pública do app Web (modelo; use o seu) |
| `regras.txt` | Regras do Firestore (colar no console) |
| `firebase.json`, `firestore.indexes.json` | Configuração para o Emulator |
| `test-helpers.js`, `testes-*.js`, `executar-testes.js`, `package.json` | Testes (Node ≥ 18, sem dependências) |
| `RELATORIO*.md` | Relatórios das etapas |

## Coleções do Firestore
- `oficinas_oficiais/{idUnico}`: `nome, endereco, cidade, estado, telefone, mapsLink, lat, lng, verificada, deletada, idNumerico, versao, ultimaOperacaoId, criadoEm, atualizadoEm`. O ID do documento é a **identificação única** (idUnico) da oficina.
- `oficinas_pendentes/{idUnico}`: dados do cadastro + `dispositivo, appVersion, status ('aguardando'|'aprovada'|'ja_cadastrada'|'descartada'), enviadoEm`.
- `oficinas_excluidas/{id}`: lápides de exclusão **oficial** (impedem recriação e fazem os aparelhos removerem a cópia).
- **Rotas, entregas e fotos nunca vão ao Firebase.**

## Dados locais
`motorista_expedicao_dados_v1` (oficinas/rotas/contadores), `equipecas_alteracoes_pendentes_v1` (edições de oficinas oficiais com versão-base), `equipecas_exclusoes_locais_v1` (ocultação local). Backup local completo v2 (`backupVersion: 2`) inclui tudo isso e lê backups antigos. Toda oficina local tem `idUnico`.

## Testes
```bash
npm test      # node executar-testes.js — executa o código real contra Firebase FALSO
```
Regras reais no Emulator (opcional, recomendado): ver cabeçalho de `testes-regras-emulador.js`.

## Limitações conhecidas
Ver `RELATORIO_ETAPA4.md` (seção “Limitações”).
