# Equipe Peças – Rotas

Aplicativo web para consulta de oficinas, montagem e otimização de rotas de expedição.

**URL pública (preservada):** https://jeanjs250sipriano-blip.github.io/equipecas-rotas/

## Arquitetura (pós-migração)

| Camada | Responsabilidade |
|--------|------------------|
| **Firestore** (`oficinas_oficiais`) | Catálogo oficial compartilhado (leitura pública) |
| **Cloud Functions** | Publicação, exclusão oficial e backup oficial (senha no servidor) |
| **localStorage** | Rotas, oficinas locais, alterações pendentes, fotos, preferências |

- Motoristas **não** precisam de conta, login ou e-mail.
- Rotas **nunca** são enviadas ao Firebase.
- Oficinas cadastradas sem senha ficam **somente no aparelho**.
- Edição de oficina oficial sem senha gera **alteração pendente** local.
- Publicação oficial usa **merge** (não sobrescreve o catálogo inteiro).

## Arquivos na raiz (obrigatório para GitHub Pages)

| Arquivo | Função |
|---------|--------|
| `index.html` | Entrada principal |
| `styles.css` | Estilos |
| `app.js` | Lógica principal (rotas, UI, Mapbox, etc.) |
| `firebase-config.js` | Configuração pública do Firebase (**preencher**) |
| `firebase-service.js` | Leitura Firestore + chamadas às Functions |
| `core.js` | **Regras de negócio puras** (backup v2, restauração, remapeamento de IDs, exclusão local, sincronização, pendências/versão). Roda no navegador e no Node |
| `local-storage.js` | Persistência local: estado, pendências, exclusões locais, auxiliares do backup |
| `admin-service.js` | Fluxo de senha e publicação administrativa |
| `regras.txt` | Regras do Firestore (copiar no console) |
| `cloud-functions.js` | Entrada das Cloud Functions (deploy separado) — wrappers + senha + rate-limit |
| `cloud-functions-core.js` | Lógica do backend com **transações Firestore** e controle de versão (deploy junto com `cloud-functions.js`) |
| `functions-package.json` | Modelo de `functions/package.json` para o deploy |
| `package.json` | Apenas scripts de teste do repositório (`npm test`) |
| `test-helpers.js`, `testes-*.js`, `executar-testes.js` | Testes automatizados (Node ≥ 18, sem dependências) |
| `RELATORIO_ETAPA3.md` | Relatório da terceira auditoria |
| `firebase.json` | Config de referência do projeto Firebase |
| `README.md` | Esta documentação |

**Não criar subpastas** no repositório do GitHub Pages.

## Configuração Firebase (proprietário)

### 1. Projeto e app Web

1. Acesse [Firebase Console](https://console.firebase.google.com).
2. Crie/selecione o projeto.
3. Ative **Firestore Database** (modo produção).
4. Em *Project settings → Your apps*, registre um app Web e copie o `firebaseConfig`.
5. Cole os valores em `firebase-config.js` (substitua os PLACEHOLDERs).

### 2. Regras de segurança

No console: **Firestore → Rules**, cole o conteúdo de `regras.txt` e publique.

Ou, com Firebase CLI:

```bash
# salve regras.txt como firestore.rules e:
firebase deploy --only firestore:rules
```

### 3. Cloud Functions

> **Requisito:** o projeto Firebase precisa estar no plano **Blaze** (pagamento conforme o uso; o uso deste app costuma ficar dentro da cota gratuita). Cloud Functions e Secret Manager **não funcionam no plano gratuito Spark**. Sem isso o deploy falha e a publicação nunca funciona (o app mostra "função não implantada").

O GitHub Pages exige arquivos na raiz; o CLI do Firebase espera uma pasta `functions/`.

**Procedimento recomendado (máquina do administrador):**

```bash
mkdir equipecas-functions && cd equipecas-functions
firebase login
firebase init functions   # mesmo projectId, JavaScript, Node 20
# Copie cloud-functions.js  -> functions/index.js
# Copie cloud-functions-core.js -> functions/cloud-functions-core.js   (OBRIGATÓRIO: index.js o requer)
# Copie functions-package.json -> functions/package.json (ou mantenha as dependências do init)
```

Defina a senha administrativa (Secret Manager) **antes** do deploy:

```bash
firebase functions:secrets:set ADMIN_PASSWORD
# Digite uma senha FORTE e NOVA (não reutilize 3003 nem chaves antigas do JSONBin)
```

As functions em `cloud-functions.js` usam a API **v2** (`onCall`) e declaram
explicitamente o segredo:

```js
const ADMIN_PASSWORD = defineSecret('ADMIN_PASSWORD');
exports.adminPublicarOficinas = onCall(
  { region: 'southamerica-east1', secrets: [ADMIN_PASSWORD], cors: true },
  async (request) => { /* ... ADMIN_PASSWORD.value() ... */ }
);
```

Isso vincula o Secret Manager à function no deploy. Sem `secrets: [ADMIN_PASSWORD]`,
`process.env.ADMIN_PASSWORD` / `.value()` ficaria vazio em runtime.

No `package.json` das functions:

```json
{
  "engines": { "node": "18" },
  "dependencies": {
    "firebase-admin": "^12.0.0",
    "firebase-functions": "^5.0.0"
  }
}
```

Deploy:

```bash
firebase deploy --only functions,firestore:rules
```

Confirme no console que o segredo aparece vinculado às três functions
(`adminPublicarOficinas`, `adminExcluirOficina`, `adminBackupOficial`).

Funções exportadas:

- `adminPublicarOficinas` — merge controlado
- `adminExcluirOficina` — exclusão oficial definitiva
- `adminBackupOficial` — exporta só o catálogo

### 4. Migração dos dados antigos (JSONBin)

As credenciais antigas do JSONBin foram consideradas **comprometidas** e removidas do código.

Procedimento seguro:

1. Exporte o Bin antigo manualmente (console JSONBin ou backup local já baixado).
2. No app, use **Restaurar Backup Local** e escolha *mesclar novos*.
3. Revise as oficinas.
4. Com senha administrativa, use **Publicar locais/pendentes no Firebase**.
5. Confira no console Firestore se os documentos foram criados em `oficinas_oficiais`.
6. Só então desative o Bin antigo.

### 5. Publicação no GitHub Pages

1. Commit de **todos** os arquivos da raiz (sem pastas).
2. Push para o branch usado pelo Pages (geralmente `main` ou `gh-pages`).
3. Confirme que a URL continua:  
   `https://jeanjs250sipriano-blip.github.io/equipecas-rotas/`

## Modelo de dados (oficina)

```text
{
  id: number | string,     // compatibilidade com rotas antigas
  uuid: string,            // id do documento Firestore
  nome, endereco, cidade, estado, telefone, mapsLink,
  lat, lng, verificada,
  fotoDataUrl,             // somente local
  deletada,                // soft-delete local
  origem: 'oficial' | 'local' | 'pendente',
  oficialId,               // se pendente
  versao,                  // inteiro do servidor (0 = legado); base do controle de concorrência
  ocultaLocalmente,        // exclusão local persistente (somente este aparelho)
  atualizadoEm
}
```

### Estruturas locais (localStorage)

| Chave | Conteúdo |
|-------|----------|
| `motorista_expedicao_dados_v1` | oficinas, rotas, contadores |
| `equipecas_alteracoes_pendentes_v1` | `{ [uuid]: { opId, versaoBase, base, dados, editadoEm, marcadoEm } }` |
| `equipecas_exclusoes_locais_v1` | `{ [uuid]: { uuid, nome, excluidoEm } }` — exclusão/ocultação **local** |

### Backup local completo (formato v2)

```text
{ backupVersion: 2, tipo, createdAt, appVersion, resumo,
  payload: { oficinas, rotas, proximoIdOficina, proximoIdRota,
             pendentes, exclusoesLocais, usosMapbox, preferencias, desconhecidos } }
```

Lê também backups antigos (array puro e objeto sem `backupVersion`). Backups de versão futura são recusados sem alterar nada.

### Concorrência nas edições oficiais

Cada documento oficial tem `versao`. A pendência guarda `versaoBase`+`base`. O servidor, **dentro de transação**, compara `versaoBase` × versão atual: iguais → grava `versao+1`; diferentes (ou sem base) → rejeita e devolve os dados atuais para revisão. Exclusões oficiais gravam lápide em `_oficinas_excluidas` para impedir recriação por clientes antigos.

Rotas permanecem apenas em `localStorage` (`motorista_expedicao_dados_v1`).

## Segurança

- Senha administrativa **não** fica no JavaScript/HTML.
- Regras do Firestore: leitura pública em `oficinas_oficiais`; escrita negada no cliente.
- Cloud Functions validam senha, aplicam rate-limit por IP e registram auditoria simples.
- App Check pode ser adicionado depois como camada extra (não substitui a senha).

## Funcionalidades preservadas

Interface, cores, navegação, modais, cadastro/edição/consulta de oficinas, fotos locais, rotas, otimização (Haversine + Mapbox), origem GPS/sede, modos de transporte, compartilhamento, WhatsApp, modo desktop/mobile, backups, lixeira local, ditação por voz, contadores Mapbox, etc.

## Testes sugeridos

Após configurar Firebase e senha:

1. Abrir o link sem login → catálogo carrega (ou fica vazio se ainda não migrado).
2. Cadastrar oficina sem senha → aparece só no aparelho.
3. Editar oficina oficial → fica pendente; sync da nuvem não apaga a pendência.
4. Publicar com senha correta → merge; com senha errada → erro do servidor.
5. Excluir oficialmente → some do catálogo; rotas antigas mantêm dados da parada.
6. Offline → rotas e dados locais continuam utilizáveis.
7. Backup local e restauração com mesclagem.

## Testes automatizados

```bash
npm test        # ou: node executar-testes.js
```

Executa `core.js`, `local-storage.js`, `firebase-service.js`, `cloud-functions-core.js` e o `app.js` reais (este em contexto `vm` com DOM e Firebase **falsos**). Teste contra o Firebase Emulator: `testes-emulador.js` (ver cabeçalho do arquivo).

## Limitações conhecidas

- Os testes de concorrência usam um **mock** de Firestore; o teste do Emulator (`testes-emulador.js`) e testes no Firebase real dependem do proprietário.
- Publicação processa uma transação por oficina (lote de 100 por chamada, ate 200 no servidor).
- Deploy das Functions exige pasta `functions/` **fora** do repo do Pages (ou repo separado).
- Fotos continuam só no dispositivo (Firebase Storage fica para etapa futura).
- Rate-limit das Functions é por instância (adequado ao volume atual).

## Contato / manutenção

Documente no próprio repositório qualquer alteração de `projectId`, região das Functions ou nome da coleção (`FIRESTORE_COLECAO_OFICINAS` em `firebase-config.js`).

## Dados de demonstração

Por padrão o app **não** cria oficinas fictícias quando o Firebase falha ou está vazio.
O modo demo só ativa se `window.EQUIPECAS_MODO_DEMO = true` (desenvolvimento).
