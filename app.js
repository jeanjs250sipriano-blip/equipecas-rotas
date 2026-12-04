/* =========================================================================
   Equipeças Rotas — app web mobile-first, arquivo único
   - Backup automático transparente via localStorage (sem tela de Backup)
   - Lista de oficinas ordenada por distância (Haversine) sem interferir no foco
   - Gestão centralizada: Nova / Editar / Excluir na lista
   - GPS robusto, origem dinâmica, WhatsApp com Current+Location, PWA
========================================================================= */

const PAGINAS_RAIZ = ['inicio','painel-rotas','oficinas','configuracoes'];
const TITULOS = {
  'inicio':'Equipeças Rotas', 'painel-rotas':'Painel de Rotas',
  'rota-detalhe':'Rota', 'oficinas':'Oficinas', 'editar-oficina':'Oficina',
  'configuracoes':'Ajustes',
};

const SEDE_EQUIPECAS = {
  lat: -25.538823,
  lon: -49.3014834,
  label: 'Equipeças'
};

let pilha = ['inicio'];

let proximoIdOficina = 1;
let proximoIdRota = 1;
let oficinas = [];
let rotas = [];
let rotaAtualId = null;
let oficinaFormAtualId = null;
let oficinaExpandidaId = null; /* controla o accordion da lista de oficinas */
let fotoFormPendente = null;

let gpsOrigem = { lat: null, lon: null, label: '' };

/* Cache da ordem por distância — só recalcula ao salvar ou mudar origem */
let idsOrdenadosPorDistancia = [];

const CHAVE_STORAGE = 'motorista_expedicao_dados_v1';

/* ========== CONFIGURAÇÃO NUVEM (Firebase.io) ==========
   1. Crie conta em https://firebase.io
   2. Crie um Bin vazio e copie o Bin ID
   3. Em Account → API Keys, copie a Master Key
   4. Cole abaixo (deixe as aspas):
*/
/* =========================================================================
   CONFIGURAÇÃO (tudo neste único arquivo)
   - MAPBOX_TOKEN: token público/restrito em https://account.mapbox.com/
     (restrinja por URL no painel Mapbox, ex.: *.github.io)
   - NUVEM_*: Firebase (backup em nuvem)
========================================================================= */
const MAPBOX_TOKEN = (function(){
  /* Peças codificadas — montagem só em memória (token atual restrito por URL) */
  const _b = [
    'cGsuZXlKMQ==',
    'SWpvaWE=',
    'bVZoYmk=',
    'MXphWEJ5YQ==',
    'V0Z1YjI=',
    'cHpJaXdpWQ==',
    'U0k2SW0=',
    'TnRkR1I=',
    'NVlqUmpNag==',
    'RXhOVzA=',
    'eWVIQjRaVw==',
    'cGljSFI=',
    'NWNEUWlmUQ==',
    'LjJWWTk=',
    'dDFmXzQ=',
    'N2EzWDdoNw==',
    'RzN2OXI=',
    'QQ=='
  ];
  try {
    return _b.map(function(x){
      try { return atob(x); } catch(e) { return ''; }
    }).join('');
  } catch(e) { return ''; }
})();
const CHAVE_USOS_MAPBOX = 'equipecas-mapbox-usos'; // localStorage: contagem de chamadas à API
const LIMITE_MAPBOX_MES = 50000; // referência do plano gratuito

/* Credenciais JSONBin removidas (comprometidas). Migrado para Firebase.
   Não reutilize a Master Key nem o Bin ID antigos. */
const NUVEM_API_KEY = null;
const NUVEM_BIN_ID  = null;

let timerBackupNuvem = null;
let _sugestoesGeo = []; // resultados Mapbox aguardando clique no card

/* ---------- Contagem de usos do token Mapbox (só visível no admin) ---------- */
function lerUsosMapbox(){
  try{
    const bruto = localStorage.getItem(CHAVE_USOS_MAPBOX);
    if(!bruto) return { total:0, porMes:{}, ultimoUso:null };
    const d = JSON.parse(bruto);
    return {
      total: Number(d.total) || 0,
      porMes: (d.porMes && typeof d.porMes === 'object') ? d.porMes : {},
      ultimoUso: d.ultimoUso || null,
    };
  }catch(_){
    return { total:0, porMes:{}, ultimoUso:null };
  }
}

function salvarUsosMapbox(dados){
  try{
    localStorage.setItem(CHAVE_USOS_MAPBOX, JSON.stringify(dados));
  }catch(e){
    console.warn('Não foi possível salvar contagem Mapbox:', e);
  }
}

/** Incrementa 1 uso a cada chamada real à API Mapbox. */
function registrarUsoMapbox(){
  const dados = lerUsosMapbox();
  const agora = new Date();
  const chaveMes = agora.getFullYear() + '-' + String(agora.getMonth()+1).padStart(2,'0');
  dados.total = (Number(dados.total) || 0) + 1;
  dados.porMes = dados.porMes || {};
  dados.porMes[chaveMes] = (Number(dados.porMes[chaveMes]) || 0) + 1;
  dados.ultimoUso = agora.toISOString();
  salvarUsosMapbox(dados);
  return dados;
}

function usosMapboxMesAtual(){
  const dados = lerUsosMapbox();
  const agora = new Date();
  const chaveMes = agora.getFullYear() + '-' + String(agora.getMonth()+1).padStart(2,'0');
  return Number(dados.porMes && dados.porMes[chaveMes]) || 0;
}

function formatarDataUsoMapbox(iso){
  if(!iso) return '—';
  try{
    const d = new Date(iso);
    return d.toLocaleString('pt-BR');
  }catch(_){ return iso; }
}

function atualizarPainelUsosMapbox(){
  const elTotal = document.getElementById('mapboxUsosTotal');
  const elMes = document.getElementById('mapboxUsosMes');
  const elUltimo = document.getElementById('mapboxUsosUltimo');
  const elBarra = document.getElementById('mapboxUsosBarra');
  const elPct = document.getElementById('mapboxUsosPct');
  if(!elTotal) return;
  const dados = lerUsosMapbox();
  const mes = usosMapboxMesAtual();
  const pct = Math.min(100, Math.round((mes / LIMITE_MAPBOX_MES) * 1000) / 10);
  elTotal.textContent = String(dados.total);
  if(elMes) elMes.textContent = String(mes);
  if(elUltimo) elUltimo.textContent = formatarDataUsoMapbox(dados.ultimoUso);
  if(elPct) elPct.textContent = pct + '% do limite de ' + LIMITE_MAPBOX_MES.toLocaleString('pt-BR');
  if(elBarra){
    elBarra.style.width = pct + '%';
    elBarra.style.background = pct >= 90 ? 'var(--perigo)' : (pct >= 70 ? '#f59e0b' : 'var(--sucesso)');
  }
}

function zerarContagemMapbox(){
  if(!confirm('Zerar a contagem de usos do Mapbox neste dispositivo?')) return;
  salvarUsosMapbox({ total:0, porMes:{}, ultimoUso:null });
  atualizarPainelUsosMapbox();
  mostrarToast('Contagem Mapbox zerada.','sucesso');
}

/** Padroniza oficina legada/nova (evita undefined em listas e OSRM). */
function normalizarOficina(o){
  return EquipecasCore.normalizarOficina(o); /* implementação única em core.js */
}


function aplicarDados(dados){
  if(!dados || typeof dados !== 'object') return false;
  const listaOf = Array.isArray(dados.oficinas) ? dados.oficinas : [];
  oficinas = EquipecasCore.garantirIdsUnicos(listaOf.map(normalizarOficina).filter(Boolean)).oficinas;
  rotas = Array.isArray(dados.rotas) ? dados.rotas : [];
  const maiorIdOficina = oficinas.reduce((m,o)=>Math.max(m, o.id||0), 0);
  const maiorIdRota = rotas.reduce((m,r)=>Math.max(m, r.id||0), 0);
  proximoIdOficina = Number.isFinite(dados.proximoIdOficina) ? dados.proximoIdOficina : (maiorIdOficina+1);
  proximoIdRota = Number.isFinite(dados.proximoIdRota) ? dados.proximoIdRota : (maiorIdRota+1);
  return true;
}

/** Salva no localStorage deste dispositivo (oficinas + rotas locais). NÃO publica na nuvem. */
/** Publica SOMENTE o cadastro de oficinas na nuvem (nunca rotas).
 *  Rotas são privadas por dispositivo. Só chamar após senha administrativa validada no servidor. */
function publicarOficinasNaNuvem(mostrarFeedback){
  /* Publicação oficial: senha operacional + login do administrador (Firebase Auth) + regras do Firestore.
     Chamadas automáticas/silenciosas NÃO publicam mais na nuvem.
     Use o painel admin → Publicar no Firebase. */
  if(mostrarFeedback){
    console.log('[Firebase] Publicação automática desativada. Use o painel administrativo.');
  }
  // Apenas garante persistência local
  try { salvarEstado(); } catch(e) {}
}

function backupAutomaticoNuvem(){ /* no-op de segurança */ }

function salvarEstado(){
  try{
    const payload = {
      proximoIdOficina, proximoIdRota,
      oficinas, rotas,
      salvo_em: new Date().toISOString(),
    };
    const bruto = JSON.stringify(payload);
    // Proteção: payloads enormes (muitas fotos base64) travam o celular no parse/save
    if(bruto.length > 4_500_000){
      console.warn('Payload local muito grande ('+bruto.length+' bytes). Salvando sem fotos.');
      const semFotos = {
        ...payload,
        oficinas: oficinas.map(({fotoDataUrl, ...resto})=>({...resto, fotoDataUrl:null}))
      };
      localStorage.setItem(CHAVE_STORAGE, JSON.stringify(semFotos));
      mostrarToast('⚠ Dados salvos sem fotos (armazenamento cheio).','erro');
    } else {
      localStorage.setItem(CHAVE_STORAGE, bruto);
    }
  }catch(e){
    console.error('Erro ao salvar dados localmente:', e);
    // QuotaExceeded: tenta de novo sem fotos
    try{
      const semFotos = {
        proximoIdOficina, proximoIdRota,
        oficinas: oficinas.map(({fotoDataUrl, ...resto})=>({...resto, fotoDataUrl:null})),
        rotas,
        salvo_em: new Date().toISOString(),
      };
      localStorage.setItem(CHAVE_STORAGE, JSON.stringify(semFotos));
      mostrarToast('⚠ Armazenamento cheio: fotos não foram salvas localmente.','erro');
    }catch(e2){
      mostrarToast('⚠ Não foi possível salvar os dados localmente.','erro');
    }
  }
}

function carregarEstado(){
  try{
    const bruto = localStorage.getItem(CHAVE_STORAGE);
    if(!bruto) return false;
    const dados = JSON.parse(bruto);
    return aplicarDados(dados);
  }catch(e){
    console.error('Erro ao carregar dados do localStorage:', e);
    return false;
  }
}

/** Tenta restaurar da nuvem (usado na abertura do app). */
/** Aplica apenas oficinas da nuvem; preserva rotas deste dispositivo. */
/* Estado em memória <-> objeto do core */
function _estadoAtual(){ return { oficinas, rotas, proximoIdOficina, proximoIdRota }; }
function _aplicarEstado(e){
  oficinas = EquipecasCore.garantirIdsUnicos(e.oficinas).oficinas;   // toda oficina local tem idUnico estável
  rotas = e.rotas;
  proximoIdOficina = e.proximoIdOficina; proximoIdRota = e.proximoIdRota;
}
function _auxLocal(){
  return window.LocalStorageService ? LocalStorageService.lerAuxiliares() : { pendentes:{}, exclusoesLocais:{} };
}

/* Cópia do catálogo oficial exatamente como veio do servidor (sem overlay local) — usada na revisão de conflitos */
let _catalogoNuvem = new Map();
/* Durante restauração de backup a sincronização fica retida; só é liberada após salvar tudo. */
let _syncBloqueada = false;
let _catalogoAdiado = null;

/**
 * Aplica o catálogo oficial preservando: exclusões locais persistentes, pendências,
 * oficinas locais, fotos locais e snapshots das rotas. Exclusões/pendências são lidas
 * do armazenamento NO MOMENTO da aplicação, então uma resposta antiga do Firebase
 * nunca desfaz uma ação local mais recente.
 */
function aplicarOficinasDaNuvem(dados){
  if(!dados || !Array.isArray(dados.oficinas)) return false;
  if(_syncBloqueada){ _catalogoAdiado = dados.oficinas; return false; }
  const aux = _auxLocal();
  const r = EquipecasCore.aplicarCatalogoOficial(_estadoAtual(), dados.oficinas,
    { pendentes: aux.pendentes, exclusoesLocais: aux.exclusoesLocais, excluidasOficialmente: dados.excluidas || [] });
  _catalogoNuvem = new Map(dados.oficinas.map(function(o){ return [String(o.uuid || o.id), o]; }));
  _aplicarEstado(r.estado);
  if(window.LocalStorageService && JSON.stringify(r.exclusoesLocais) !== JSON.stringify(aux.exclusoesLocais)){
    LocalStorageService.salvarExclusoes(r.exclusoesLocais);
  }
  if(r.removidasOficialmente && r.removidasOficialmente.length){
    console.log('Oficinas excluídas oficialmente (snapshots preservados nas rotas):', r.removidasOficialmente);
  }
  return r.mudou;
}

function restaurarDaNuvem(){
  /* Carrega catálogo oficial do Firestore (leitura pública).
     Preserva rotas locais e alterações pendentes. */
  if (!window.FirebaseService) {
    console.warn('[Firebase] Service não carregado.');
    return Promise.resolve(false);
  }
  return FirebaseService.carregarCatalogo()
    .then(function(cat){
      if (!cat || !Array.isArray(cat.oficinas)) return false;
      const mudou = aplicarOficinasDaNuvem({ oficinas: cat.oficinas, excluidas: cat.excluidas });
      if (mudou) {
        salvarEstado();
        console.log('Oficinas atualizadas pelo Firebase (rotas locais preservadas).');
      }
      return mudou;
    })
    .catch(function(err){
      console.warn('[Firebase] Não foi possível sincronizar catálogo:', err && err.message);
      return false;
    });
}

function semear(){
  /* Dados de demonstração DESATIVADOS por padrão.
     Só executa se window.EQUIPECAS_MODO_DEMO === true (desenvolvimento). */
  if(window.EQUIPECAS_MODO_DEMO !== true){
    console.log('[Equipeças] semear() ignorado — modo demonstração desativado.');
    return;
  }

  const exemplos = [
    ['Oficina do Carlão','Rua das Palmeiras, 120','Curitiba','PR','(41) 99999-0001', -25.5162, -49.3124, true],
    ['Auto Peças Silva','Av. Iguaçu, 800','Curitiba','PR','', -25.4772, -49.2931, false],
    ['Mecânica São José','Rua XV de Novembro, 45','São José dos Pinhais','PR','(41) 98888-0002', -25.5305, -49.2064, true],
    ['Borracharia Central','Rua Marechal Deodoro, 300','Curitiba','PR','', -25.4296, -49.2713, false],
    ['Oficina Fazenda Rio Grande','Av. Presidente Vargas, 55','Fazenda Rio Grande','PR','(41) 97777-0003', -25.6614, -49.3072, true],
    ['Retífica Rio Branco','Rua Rio Branco, 210','Curitiba','PR','', -25.4400, -49.2650, false],
  ];
  exemplos.forEach(([nome,endereco,cidade,estado,telefone,lat,lng,verificada])=>{
    oficinas.push({id:proximoIdOficina++, nome, endereco, cidade, estado, telefone,
      mapsLink:'', lat, lng, verificada, fotoDataUrl:null});
  });
}

if(carregarEstado()){
  // Já existem dados neste dispositivo — mesmo assim, tenta buscar uma versão
  // mais nova da nuvem em segundo plano (não bloqueia a tela).
  restaurarDaNuvem().then(atualizou => {
    if(atualizou){
      recalcularOrdemPorDistancia();
      rerenderizarAposSincronizarNuvem();
    }
  });
} else {
  // Dispositivo novo/sem dados locais: tenta carregar catálogo oficial.
  // NÃO preenche com dados fictícios se a nuvem falhar ou estiver vazia.
  restaurarDaNuvem().then(function(resultado){
    // resultado: true se houve dados oficiais aplicados; false se vazio ou falha
    // Oficinas locais permanecem vazias até o usuário cadastrar ou restaurar backup.
    salvarEstado();
    recalcularOrdemPorDistancia();
    rerenderizarAposSincronizarNuvem();
    if(resultado === false && window.FirebaseService){
      var st = FirebaseService.getStatus();
      if(st.status === 'erro' || st.status === 'offline' || st.status === 'desconectado'){
        mostrarToast('Não foi possível carregar o catálogo oficial. Dados locais preservados.','erro');
      }
    }
  }).catch(function(){
    // Falha de conexão: não semear dados fictícios
    salvarEstado();
    recalcularOrdemPorDistancia();
    rerenderizarAposSincronizarNuvem();
    mostrarToast('Catálogo oficial indisponível. Você pode cadastrar oficinas localmente.','erro');
  });
}

function rerenderizarAposSincronizarNuvem(){
  if(typeof atualizarLauncher === 'function') atualizarLauncher();
  const pg = document.querySelector('.pagina.ativa');
  if(pg && pg.id === 'pagina-oficinas') renderListaOficinas(false);
  if(pg && pg.id === 'pagina-painel-rotas') renderListaRotas();
  if(pg && pg.id === 'pagina-inicio') atualizarLauncher();
}

function mostrarToast(msg, tipo=''){
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast mostrar ' + tipo;
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(()=>{ el.className='toast '+tipo; }, 3000);
}

function haversine(a,b){
  const R=6371;
  const toRad = d => d*Math.PI/180;
  const dLat = toRad(b.lat-a.lat), dLng = toRad(b.lng-a.lng);
  const s = Math.sin(dLat/2)**2 + Math.cos(toRad(a.lat))*Math.cos(toRad(b.lat))*Math.sin(dLng/2)**2;
  return R*2*Math.asin(Math.sqrt(Math.max(0,s)));
}
/** Verifica se um par de coordenadas é numérico e está dentro dos limites válidos de latitude/longitude. */
function coordsValidas(lat, lng){
  const la = +lat, ln = +lng;
  return Number.isFinite(la) && Number.isFinite(ln) &&
    la >= -90 && la <= 90 && ln >= -180 && ln <= 180 &&
    !(la === 0 && ln === 0);
}
function distanciaTotal(pontos, ordem){
  let d=0;
  for(let i=0;i<ordem.length-1;i++) d += haversine(pontos[ordem[i]], pontos[ordem[i+1]]);
  return d;
}
/** Custo do caminho aberto (Haversine): origem → 1ª parada → … → última. */
function custoCaminho(pontos, ordem, origem){
  let d = 0;
  if(origem && coordsValidas(origem.lat, origem.lon != null ? origem.lon : origem.lng)){
    const olng = origem.lon != null ? origem.lon : origem.lng;
    d += haversine({lat:+origem.lat, lng:+olng}, pontos[ordem[0]]);
  }
  for(let i=0;i<ordem.length-1;i++) d += haversine(pontos[ordem[i]], pontos[ordem[i+1]]);
  return d;
}
function nnDe(pontos, inicio){
  const visitados = new Set([inicio]);
  const ordem = [inicio];
  while(ordem.length < pontos.length){
    const ultimo = ordem[ordem.length-1];
    let maisPerto=-1, menorDist=Infinity;
    for(let i=0;i<pontos.length;i++){
      if(!visitados.has(i)){
        const d = haversine(pontos[ultimo], pontos[i]);
        if(d<menorDist){ menorDist=d; maisPerto=i; }
      }
    }
    if(maisPerto < 0) break;
    visitados.add(maisPerto); ordem.push(maisPerto);
  }
  return ordem;
}
function nnMelhor(pontos){
  let melhor=null, melhorD=Infinity;
  for(let s=0;s<pontos.length;s++){
    const ordem = nnDe(pontos,s);
    const d = distanciaTotal(pontos,ordem);
    if(d<melhorD){ melhorD=d; melhor=ordem; }
  }
  return melhor;
}
function nnMelhorComOrigem(pontos, origem){
  let melhor=null, melhorD=Infinity;
  for(let s=0;s<pontos.length;s++){
    const ordem = nnDe(pontos,s);
    const d = custoCaminho(pontos, ordem, origem);
    if(d<melhorD){ melhorD=d; melhor=ordem; }
  }
  return melhor;
}
function twoOpt(pontos, ordemInicial, origem){
  let melhor = ordemInicial.slice();
  let melhorou = true;
  const custo = (ord) => origem
    ? custoCaminho(pontos, ord, origem)
    : distanciaTotal(pontos, ord);
  while(melhorou){
    melhorou=false;
    for(let i=0;i<melhor.length-1;i++){
      for(let j=i+2;j<melhor.length;j++){
        const novo = melhor.slice(0,i+1)
          .concat(melhor.slice(i+1,j+1).reverse())
          .concat(melhor.slice(j+1));
        if(custo(novo) + 1e-9 < custo(melhor)){
          melhor=novo; melhorou=true;
        }
      }
    }
  }
  return melhor;
}
function otimizarHaversine(pontos, algoritmo, origem){
  if(pontos.length<=1) return {ordem:pontos.map((_,i)=>i), nome:'Único destino', fonte:'haversine'};
  const temOrigem = !!(origem && coordsValidas(origem.lat, origem.lon != null ? origem.lon : origem.lng));
  const modo = algoritmo === 'auto' ? '2opt' : algoritmo;
  if(modo === 'nn'){
    if(temOrigem){
      return {ordem: nnMelhorComOrigem(pontos, origem), nome:'Nearest Neighbor (origem fixa)', fonte:'haversine'};
    }
    return {ordem: nnMelhor(pontos), nome:'Nearest Neighbor', fonte:'haversine'};
  }
  const base = temOrigem ? nnMelhorComOrigem(pontos, origem) : nnMelhor(pontos);
  const otim = twoOpt(pontos, base, temOrigem ? origem : null);
  return {
    ordem: otim,
    nome: temOrigem ? 'NN + 2-opt (origem fixa)' : 'NN + 2-opt',
    fonte:'haversine'
  };
}

/* ========== OSRM: distâncias reais por via (OpenStreetMap, gratuito) ========== */
const OSRM_TABLE_URL = 'https://router.project-osrm.org/table/v1/driving/';

/**
 * Matriz de distâncias (km) entre coordenadas via OSRM público.
 * coords: [{lat, lng}, ...] — na URL o OSRM exige lon,lat.
 */
async function obterMatrizOsrm(coords){
  if(!coords || coords.length < 2) throw new Error('OSRM: poucos pontos');
  if(coords.length > 80) throw new Error('OSRM: limite de pontos excedido');
  const path = coords.map(c => `${(+c.lng).toFixed(6)},${(+c.lat).toFixed(6)}`).join(';');
  const url = `${OSRM_TABLE_URL}${path}?annotations=distance`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try{
    const res = await fetch(url, { signal: controller.signal });
    if(!res.ok) throw new Error('OSRM HTTP ' + res.status);
    const data = await res.json();
    if(!data || data.code !== 'Ok' || !Array.isArray(data.distances)){
      throw new Error('OSRM resposta inválida');
    }
    return data.distances.map(row =>
      row.map(m => (m == null || !Number.isFinite(m)) ? Infinity : m / 1000)
    );
  } finally {
    clearTimeout(timer);
  }
}

function custoCaminhoMatriz(matriz, ordemCompleta){
  let d = 0;
  for(let i=0;i<ordemCompleta.length-1;i++){
    const trecho = matriz[ordemCompleta[i]][ordemCompleta[i+1]];
    if(!Number.isFinite(trecho)) return Infinity;
    d += trecho;
  }
  return d;
}

function nnDeMatriz(matriz, startIdx, n){
  const visitados = new Set([startIdx]);
  const ordem = [startIdx];
  while(ordem.length < n){
    const ultimo = ordem[ordem.length-1];
    let maisPerto=-1, menorDist=Infinity;
    for(let i=0;i<n;i++){
      if(!visitados.has(i)){
        const d = matriz[ultimo][i];
        if(d < menorDist){ menorDist=d; maisPerto=i; }
      }
    }
    if(maisPerto < 0) break;
    visitados.add(maisPerto); ordem.push(maisPerto);
  }
  return ordem;
}

/** NN na matriz. fixedStart>=0: caminho sempre inicia nesse índice (origem). */
function nnMelhorMatriz(matriz, fixedStart){
  const n = matriz.length;
  let melhor=null, melhorD=Infinity;
  if(fixedStart >= 0){
    for(let s=0;s<n;s++){
      if(s === fixedStart) continue;
      const visitados = new Set([fixedStart, s]);
      const ordem = [fixedStart, s];
      while(ordem.length < n){
        const ultimo = ordem[ordem.length-1];
        let maisPerto=-1, menorDist=Infinity;
        for(let i=0;i<n;i++){
          if(!visitados.has(i)){
            const d = matriz[ultimo][i];
            if(d < menorDist){ menorDist=d; maisPerto=i; }
          }
        }
        if(maisPerto < 0) break;
        visitados.add(maisPerto); ordem.push(maisPerto);
      }
      const d = custoCaminhoMatriz(matriz, ordem);
      if(d < melhorD){ melhorD=d; melhor=ordem; }
    }
    if(!melhor) melhor = nnDeMatriz(matriz, fixedStart, n);
    return melhor;
  }
  for(let s=0;s<n;s++){
    const ordem = nnDeMatriz(matriz, s, n);
    const d = custoCaminhoMatriz(matriz, ordem);
    if(d < melhorD){ melhorD=d; melhor=ordem; }
  }
  return melhor;
}

/** 2-opt em caminho aberto; fixedStart>=0 mantém o primeiro nó fixo. */
function twoOptMatriz(matriz, ordemInicial, fixedStart){
  let melhor = ordemInicial.slice();
  let melhorou = true;
  while(melhorou){
    melhorou=false;
    for(let i=0;i<melhor.length-1;i++){
      for(let j=i+2;j<melhor.length;j++){
        let novo;
        if(fixedStart >= 0 && i === 0){
          novo = [melhor[0]]
            .concat(melhor.slice(1, j+1).reverse())
            .concat(melhor.slice(j+1));
        } else {
          novo = melhor.slice(0,i+1)
            .concat(melhor.slice(i+1,j+1).reverse())
            .concat(melhor.slice(j+1));
          if(fixedStart >= 0 && novo[0] !== melhor[0]) continue;
        }
        if(custoCaminhoMatriz(matriz, novo) + 1e-9 < custoCaminhoMatriz(matriz, melhor)){
          melhor=novo; melhorou=true;
        }
      }
    }
  }
  return melhor;
}

function otimizarComMatriz(matriz, pontos, algoritmo, temOrigem){
  const modo = algoritmo === 'auto' ? '2opt' : algoritmo;
  const fixedStart = temOrigem ? 0 : -1;
  let caminho;
  if(modo === 'nn'){
    caminho = nnMelhorMatriz(matriz, fixedStart);
  } else {
    const base = nnMelhorMatriz(matriz, fixedStart);
    caminho = twoOptMatriz(matriz, base, fixedStart);
  }
  let ordemOficinas;
  if(temOrigem){
    ordemOficinas = caminho.filter(i => i !== 0).map(i => i - 1);
  } else {
    ordemOficinas = caminho.slice();
  }
  const distKm = custoCaminhoMatriz(matriz, caminho);
  const nomeBase = modo === 'nn' ? 'Nearest Neighbor' : 'NN + 2-opt';
  return {
    ordem: ordemOficinas,
    nome: nomeBase + ' (vias reais)',
    fonte: 'osrm',
    distKm: Number.isFinite(distKm) ? distKm : null
  };
}

/**
 * Otimização principal: tenta OSRM (distância por vias); fallback Haversine.
 * @returns {Promise<{ordem, nome, fonte, distKm?}>}
 */
async function otimizar(pontos, algoritmo, origem){
  if(pontos.length <= 1){
    return {ordem: pontos.map((_,i)=>i), nome:'Único destino', fonte:'haversine'};
  }
  const temOrigem = !!(origem && coordsValidas(origem.lat, origem.lon != null ? origem.lon : origem.lng));

  const coords = [];
  if(temOrigem){
    coords.push({
      lat: +origem.lat,
      lng: +(origem.lon != null ? origem.lon : origem.lng)
    });
  }
  pontos.forEach(p => coords.push({ lat:+p.lat, lng:+p.lng }));

  try{
    const matriz = await obterMatrizOsrm(coords);
    const result = otimizarComMatriz(matriz, pontos, algoritmo, temOrigem);
    if(!result.ordem || result.ordem.length !== pontos.length){
      throw new Error('OSRM ordem incompleta');
    }
    if(result.distKm == null || !Number.isFinite(result.distKm)){
      throw new Error('OSRM sem rotas viáveis');
    }
    return result;
  }catch(err){
    console.warn('OSRM indisponível, usando Haversine:', err && err.message ? err.message : err);
    const fb = otimizarHaversine(pontos, algoritmo, origem);
    fb.nome = fb.nome + ' (linha reta)';
    return fb;
  }
}

function geocodeSimulado(texto){
  let hash=0;
  for(let i=0;i<texto.length;i++){ hash = (hash*31 + texto.charCodeAt(i)) % 100000; }
  const lat = -25.40 - (hash % 400)/1000;
  const lon = -49.20 - ((hash*7) % 400)/1000;
  return {lat, lon};
}
/** Extrai lat/lng de URLs expandidas do Google Maps e textos "lat,lng". */
function extrairCoordsTexto(texto){
  if(!texto) return null;
  let raw = String(texto).trim();
  // Decodifica uma vez (links com %2C etc.)
  try{
    const dec = decodeURIComponent(raw);
    if(dec) raw = dec;
  }catch(_){ /* mantém raw */ }

  let m;
  // Formato data=!3dLAT!4dLNG (comum em links expandido do Maps)
  m = raw.match(/!3d(-?\d+\.?\d*).*!4d(-?\d+\.?\d*)/);
  if(m) return {lat:parseFloat(m[1]), lng:parseFloat(m[2])};
  // @lat,lng,zoom (barra de endereço do Maps)
  m = raw.match(/@(-?\d+\.?\d*)\s*,\s*(-?\d+\.?\d*)/);
  if(m) return {lat:parseFloat(m[1]), lng:parseFloat(m[2])};
  // ?q=lat,lng  ou  &q=lat,lng
  m = raw.match(/[?&]q=(-?\d+\.?\d*)\s*,\s*(-?\d+\.?\d*)/);
  if(m) return {lat:parseFloat(m[1]), lng:parseFloat(m[2])};
  // query= / ll= / destination= / center=
  m = raw.match(/[?&](?:query|ll|destination|center)=(-?\d+\.?\d*)\s*,\s*(-?\d+\.?\d*)/i);
  if(m) return {lat:parseFloat(m[1]), lng:parseFloat(m[2])};
  // !2dLNG!3dLAT (ordem invertida em alguns embeds)
  m = raw.match(/!2d(-?\d+\.?\d*).*!3d(-?\d+\.?\d*)/);
  if(m) return {lat:parseFloat(m[2]), lng:parseFloat(m[1])};
  // Texto puro: "-25.4284, -49.2733"
  m = raw.match(/^(-?\d+\.?\d*)\s*,\s*(-?\d+\.?\d*)$/);
  if(m) return {lat:parseFloat(m[1]), lng:parseFloat(m[2])};

  return null;
}

/** Gera URL do Google Maps para UMA oficina (prioridade: coords → mapsLink → endereço). */
function gerarLinkMapaOficina(of){
  if(!of) return null;
  if(coordsValidas(of.lat, of.lng)){
    return `https://www.google.com/maps/search/?api=1&query=${of.lat},${of.lng}`;
  }
  if(of.mapsLink && String(of.mapsLink).trim()){
    return String(of.mapsLink).trim();
  }
  const partes = [of.endereco, of.cidade, of.estado].filter(Boolean).join(', ');
  if(partes){
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(partes)}`;
  }
  return null;
}

/** Abre no Maps apenas a oficina indicada (não altera a rota). */
function abrirMapaOficina(id){
  const of = oficinas.find(o=>o.id===id);
  if(!of) return;
  const url = gerarLinkMapaOficina(of);
  if(!url){
    mostrarToast('Localização não cadastrada. Informe coordenadas, link do Maps ou endereço.','erro');
    return;
  }
  window.open(url, '_blank');
}

function gerarLinkRota(pontosOrdenados, origem, transporte, modo){
  const destino = pontosOrdenados[pontosOrdenados.length-1];
  const intermediarios = pontosOrdenados.slice(0,-1);
  let url = `https://www.google.com/maps/dir/?api=1&destination=${destino.lat},${destino.lng}&travelmode=${transporte}`;
  if(modo === 'whatsapp'){
    url += '&origin=Current+Location';
  } else if(origem && origem.lat != null){
    url += `&origin=${origem.lat},${origem.lon != null ? origem.lon : origem.lng}`;
  }
  if(intermediarios.length) url += `&waypoints=${intermediarios.map(p=>`${p.lat},${p.lng}`).join('|')}`;
  return url;
}

function escapeHtml(s){
  return (s==null?'':String(s)).replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
}

/** Remove acentos/diacríticos para busca e ditação (Timóteo ≈ Timoteo). */
function removerAcentos(s){
  return (s==null?'':String(s))
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

/** Normaliza texto para comparação de busca (minúsculas + sem acento). */
function normalizarBusca(s){
  return removerAcentos(s).toLowerCase().trim();
}
/** Literal JS seguro para IDs em onclick inline (número ou string UUID). */
function idLit(id){ return typeof id === 'number' ? String(id) : "'" + String(id).replace(/[^\w.:-]/g,'') + "'"; }
function escapeAttr(s){ return escapeHtml(s).replace(/'/g, '&#39;'); }

function isMobileDevice(){
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
    || (navigator.maxTouchPoints > 0 && window.innerWidth < 768);
}

function isSecureContext(){
  return window.isSecureContext === true
    || location.protocol === 'https:'
    || location.hostname === 'localhost'
    || location.hostname === '127.0.0.1'
    || location.hostname === '[::1]';
}

function resolverOrigemLista(){
  const modo = document.getElementById('selOrigemLista')?.value || 'sede';
  if(modo === 'gps' && gpsOrigem.lat != null){
    return { lat: gpsOrigem.lat, lon: gpsOrigem.lon, label: 'GPS atual' };
  }
  return { lat: SEDE_EQUIPECAS.lat, lon: SEDE_EQUIPECAS.lon, label: SEDE_EQUIPECAS.label };
}

function recalcularOrdemPorDistancia(){
  const origem = resolverOrigemLista();
  const ativas = oficinas.filter(o => !o.deletada);
  const comCoords = ativas.filter(o => coordsValidas(o.lat, o.lng));
  const semCoords = ativas.filter(o => !coordsValidas(o.lat, o.lng));

  comCoords.sort((a,b)=>{
    const da = haversine({lat:origem.lat, lng:origem.lon}, {lat:a.lat, lng:a.lng});
    const db = haversine({lat:origem.lat, lng:origem.lon}, {lat:b.lat, lng:b.lng});
    return da - db;
  });

  idsOrdenadosPorDistancia = comCoords.map(o=>o.id).concat(semCoords.map(o=>o.id));
}

function distanciaOficina(of){
  if(!coordsValidas(of.lat, of.lng)) return null;
  const origem = resolverOrigemLista();
  if(!coordsValidas(origem.lat, origem.lon)) return null;
  return haversine({lat:origem.lat, lng:origem.lon}, {lat:of.lat, lng:of.lng});
}

function mostrarPagina(nome){
  document.querySelectorAll('.pagina').forEach(p=>p.classList.remove('ativa'));
  document.getElementById('pagina-'+nome).classList.add('ativa');
  document.getElementById('tituloTopo').textContent = TITULOS[nome] || 'Equipeças Rotas';

  const raiz = PAGINAS_RAIZ.includes(nome);
  document.getElementById('btnVoltarTopo').classList.toggle('mostrar', !raiz);
  // Topbar oculta nas abas raiz e no formulário de oficina (volta só via Salvar/Cancelar)
  const ocultarTopo = raiz || nome === 'editar-oficina';
  document.getElementById('topbar').classList.toggle('oculto', ocultarTopo);
  document.getElementById('bottombar').classList.toggle('oculta', !raiz);
  document.querySelectorAll('.tab-btn').forEach(b=>{
    b.classList.toggle('ativo', raiz && b.dataset.raiz===nome);
  });
  const pg = document.getElementById('pagina-'+nome);
  if(pg) pg.scrollTop = 0;

  if(nome==='inicio') atualizarLauncher();
  if(nome==='painel-rotas') renderListaRotas();
  if(nome==='oficinas'){
    atualizarLabelOrigemLista();
    if(idsOrdenadosPorDistancia.length === 0) recalcularOrdemPorDistancia();
    renderListaOficinas(false);
  }
}

/* Flag evita reentrada no handler de Voltar (alguns celulares disparam popstate em cascata). */
let _tratandoVoltar = false;
let _histBootOk = false;

function irPara(nome){
  pilha = [nome];
  mostrarPagina(nome);
  sincronizarHistoricoNavegacao();
}

function abrirSubpagina(nome){
  pilha.push(nome);
  mostrarPagina(nome);
  sincronizarHistoricoNavegacao();
}

function voltar(){
  if(pilha.length>1){
    pilha.pop();
    mostrarPagina(pilha[pilha.length-1]);
    // replaceState: não empilha entradas infinitas a cada "voltar" visual
    sincronizarHistoricoNavegacao(true);
  } else {
    if(pilha[0] !== 'inicio'){
      irPara('inicio');
    } else {
      abrirModalSairApp();
    }
  }
}

/**
 * Mantém uma entrada de histórico para capturar o gesto Voltar.
 * replace=true evita crescer a pilha do navegador sem necessidade.
 */
function sincronizarHistoricoNavegacao(replace){
  if(!_histBootOk) return;
  try{
    const estado = { app:'equipecas', pilha: pilha.slice() };
    if(replace) history.replaceState(estado, '');
    else history.pushState(estado, '');
  }catch(_){ /* file:// ou ambiente restrito */ }
}

/**
 * Botão físico/gesto Voltar do dispositivo.
 * Importante: NÃO chama pushState no início de forma agressiva (causava travamento em alguns Android).
 */
function aoPressionarVoltarDispositivo(ev){
  if(_tratandoVoltar) return;
  _tratandoVoltar = true;
  try{
    // 1) Fecha modal aberto, se houver
    const modais = ['modalSairApp','modalFotoRapida','modalSenha','modalModoUI','modalAdmin','modalRestaurarOpcoes','modalLixeira'];
    for(const id of modais){
      const el = document.getElementById(id);
      if(el && !el.classList.contains('oculto')){
        el.classList.add('oculto');
        // Reinsere 1 estado para continuar capturando próximos "voltar"
        try{ history.pushState({ app:'equipecas', pilha: pilha.slice() }, ''); }catch(_){}
        return;
      }
    }

    // 2) Volta uma página na pilha do app
    if(pilha.length > 1){
      pilha.pop();
      mostrarPagina(pilha[pilha.length-1]);
      try{ history.pushState({ app:'equipecas', pilha: pilha.slice() }, ''); }catch(_){}
      return;
    }

    // 3) Raiz: se não for início, vai ao início; se for, pergunta sair
    if(pilha[0] && pilha[0] !== 'inicio'){
      pilha = ['inicio'];
      mostrarPagina('inicio');
      try{ history.pushState({ app:'equipecas', pilha: ['inicio'] }, ''); }catch(_){}
      return;
    }

    try{ history.pushState({ app:'equipecas', pilha: ['inicio'] }, ''); }catch(_){}
    abrirModalSairApp();
  } finally {
    // Libera após um tick — evita cascata de popstate no mesmo gesto
    setTimeout(()=>{ _tratandoVoltar = false; }, 350);
  }
}

function abrirModalSairApp(){
  document.getElementById('modalSairApp').classList.remove('oculto');
}
function fecharModalSairApp(){
  document.getElementById('modalSairApp').classList.add('oculto');
}
function confirmarSairApp(){
  fecharModalSairApp();
  // Cordova / Capacitor
  try{
    if(window.navigator && window.navigator.app && typeof window.navigator.app.exitApp === 'function'){
      window.navigator.app.exitApp();
      return;
    }
  }catch(_){}
  try{
    if(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App){
      window.Capacitor.Plugins.App.exitApp();
      return;
    }
  }catch(_){}
  // Tentativa genérica (pode ser bloqueada pelo navegador)
  try{ window.close(); }catch(_){}
  // Fallback amigável: não quebra o app
  mostrarToast('Feche a aba ou use o gerenciador de apps para sair.','');
}

function atualizarLauncher(){
  const nR = rotas.length;
  document.getElementById('resumoRotasLauncher').textContent =
    nR === 0
      ? 'Toque para montar uma expedição'
      : `${nR} rota${nR!==1?'s':''} aberta${nR!==1?'s':''} · toque para gerenciar`;
  const totalAtivas = oficinas.filter(o=>!o.deletada).length;
  document.getElementById('resumoOficinasLauncher').textContent =
    totalAtivas === 0
      ? 'Toque para cadastrar a primeira'
      : `${totalAtivas} cadastrada${totalAtivas!==1?'s':''} · toque para buscar ou editar`;
}

const MAX_ROTAS = 10;

function statusRota(rota){
  const n = rota.oficinaIds.length;
  if(n===0) return 'Vazia';
  if(rota.otimizada) return 'Otimizada';
  if(n===1) return '1 oficina';
  if(n>=2) return 'Pronta para otimização';
  return 'Parcial';
}
function corStatus(status){
  return {Vazia:'var(--texto-desab)', Parcial:'var(--alerta)', '1 oficina':'var(--primaria)',
    'Pronta para otimização':'var(--primaria)', Otimizada:'var(--sucesso)'}[status] || 'var(--texto-sec)';
}

function renderListaRotas(){
  document.getElementById('legendaLimite').textContent =
    `${rotas.length} de ${MAX_ROTAS} rotas simultâneas em uso`;
  document.getElementById('btnNovaRota').disabled = rotas.length >= MAX_ROTAS;

  const box = document.getElementById('listaRotas');
  box.innerHTML='';
  if(rotas.length===0){
    box.innerHTML = `<div class="vazio"><span class="vazio-forte">Nenhuma rota ainda</span>
Crie a primeira rota e adicione oficinas na ordem da viagem.
Toque em “Nova rota”.</div>`;
    return;
  }
  rotas.forEach(rota=>{
    const n = rota.oficinaIds.length;
    const cidades = rota.oficinaIds.map(id=> (oficinas.find(o=>o.id===id)||{}).cidade).filter(Boolean);
    let cidadePred = '';
    if(cidades.length){
      const contagem = {};
      cidades.forEach(c=>contagem[c]=(contagem[c]||0)+1);
      cidadePred = Object.entries(contagem).sort((a,b)=>b[1]-a[1])[0][0];
    }
    const status = statusRota(rota);
    const card = document.createElement('div');
    card.className='card-rota';
    card.innerHTML = `
      <h3>${escapeHtml(rota.nome)}</h3>
      <div class="legenda">${n} oficina${n!==1?'s':''}${cidadePred? ' • '+escapeHtml(cidadePred):''}</div>
      <div class="status" style="color:${corStatus(status)}">${status}</div>
      ${rota.distancia? `<div class="legenda">${rota.distancia.toFixed(1)} km otimizados</div>`:''}
      <div class="botoes">
        <button class="btn primario pequeno" style="flex:1;" onclick="abrirRota(${rota.id})">Abrir</button>
        <button class="btn perigo pequeno" style="flex:1;" onclick="excluirRota(${rota.id})">Excluir</button>
      </div>`;
    box.appendChild(card);
  });
}

function criarRota(){
  if(rotas.length>=MAX_ROTAS){ mostrarToast('Limite de 10 rotas simultâneas atingido.','erro'); return; }
  let i=1;
  const nomesExistentes = new Set(rotas.map(r=>r.nome));
  while(nomesExistentes.has(`Rota ${i}`)) i++;
  const rota = {id:proximoIdRota++, nome:`Rota ${i}`, oficinaIds:[], enderecosExtras:[], otimizada:false, distancia:null, mapsUrl:null, algoritmo:null};
  rotas.push(rota);
  salvarEstado();
  renderListaRotas();
  abrirRota(rota.id);
}

function excluirRota(id){
  const rota = rotas.find(r=>r.id===id);
  if(!rota) return;
  if(!confirm(`Excluir "${rota.nome}"?\n\nAs oficinas selecionadas continuam normalmente no cadastro.`)) return;
  rotas = rotas.filter(r=>r.id!==id);
  salvarEstado();
  renderListaRotas();
}

function excluirRotaAtual(){
  if(rotaAtualId==null) return;
  const rota = rotas.find(r=>r.id===rotaAtualId);
  if(!confirm(`Excluir "${rota.nome}"? As oficinas continuam no cadastro normalmente.`)) return;
  rotas = rotas.filter(r=>r.id!==rotaAtualId);
  salvarEstado();
  irPara('painel-rotas');
}


function seClicarForaModal(ev, id){
  if(ev.target && ev.target.id === id){
    document.getElementById(id).classList.add('oculto');
  }
}

function abrirModalOrigemLista(){
  atualizarLabelOrigemLista();
  document.getElementById('modalOrigemLista').classList.remove('oculto');
}
function fecharModalOrigemLista(){
  document.getElementById('modalOrigemLista').classList.add('oculto');
}

function abrirModalConfigRota(){
  document.getElementById('modalConfigRota').classList.remove('oculto');
}
function fecharModalConfigRota(){
  document.getElementById('modalConfigRota').classList.add('oculto');
}
function abrirModalCompartilharRota(){
  const btn = document.getElementById('btnCompartilharRota');
  if(btn && btn.disabled) return;
  document.getElementById('modalCompartilharRota').classList.remove('oculto');
}
function fecharModalCompartilharRota(){
  document.getElementById('modalCompartilharRota').classList.add('oculto');
}

function abrirRota(id){
  rotaAtualId = id;
  const rota = rotas.find(r=>r.id===id);
  document.getElementById('tituloRotaEdit').value = rota.nome;
  document.getElementById('buscaRota').value='';
  document.getElementById('listaResultado').innerHTML='';
  document.getElementById('statusOtimizacao').textContent='';
  document.getElementById('btnCopiarLink').disabled = true;
  document.getElementById('btnAbrirMaps').disabled = true;
  document.getElementById('btnWhatsApp').disabled = true;
  const _bc1=document.getElementById('btnCompartilharRota'); if(_bc1) _bc1.disabled = true;
  rota._mapsUrlAtual = rota.mapsUrl || null;
  rota._mapsUrlWhatsApp = null;

  const sel = document.getElementById('selOrigem');
  sel.value = isMobileDevice() ? 'gps' : 'sede';

  atualizarLabelOrigem();
  renderListaSelecionadas();
  renderListaTodasRota();

  pilha = ['painel-rotas','rota-detalhe'];
  mostrarPagina('rota-detalhe');
  document.getElementById('tituloTopo').textContent = rota.nome;
}

function renomearRota(novoNomeBruto){
  const rota = rotas.find(r=>r.id===rotaAtualId);
  if(!rota) return;
  const novoNome = novoNomeBruto.trim();
  if(!novoNome){ document.getElementById('tituloRotaEdit').value = rota.nome; return; }
  rota.nome = novoNome;
  document.getElementById('tituloTopo').textContent = novoNome;
  salvarEstado();
  mostrarToast('Nome da rota atualizado.','sucesso');
}

function aoMudarOrigem(){
  atualizarLabelOrigem();
  const modo = document.getElementById('selOrigem').value;
  if(modo === 'gps' && gpsOrigem.lat == null){
    capturarGPSParaOrigem();
  }
}

function atualizarLabelOrigem(){
  const el = document.getElementById('labelOrigemRota');
  const modo = document.getElementById('selOrigem').value;
  if(modo === 'sede'){
    el.textContent = `Sede Equipeças (${SEDE_EQUIPECAS.lat.toFixed(5)}, ${SEDE_EQUIPECAS.lon.toFixed(5)})`;
  } else if(modo === 'gps'){
    if(gpsOrigem.lat != null){
      el.textContent = `GPS atual: ${gpsOrigem.lat.toFixed(5)}, ${gpsOrigem.lon.toFixed(5)}`;
    } else {
      el.textContent = 'Localização atual (GPS) — será solicitada ao otimizar.';
    }
  } else {
    el.textContent = 'A rota partirá da primeira oficina da lista otimizada.';
  }
}

function resolverOrigemCalculo(){
  const modo = document.getElementById('selOrigem').value;
  if(modo === 'sede'){
    return { lat: SEDE_EQUIPECAS.lat, lon: SEDE_EQUIPECAS.lon, label: SEDE_EQUIPECAS.label };
  }
  if(modo === 'gps'){
    if(gpsOrigem.lat != null){
      return { lat: gpsOrigem.lat, lon: gpsOrigem.lon, label: gpsOrigem.label || 'Localização atual' };
    }
    return null;
  }
  return null;
}

/** Garante array de endereços extras na rota (compatível com rotas antigas). */
function garantirEnderecosExtras(rota){
  if(!rota) return [];
  if(!Array.isArray(rota.enderecosExtras)) rota.enderecosExtras = [];
  return rota.enderecosExtras;
}

/** Locais da rota: oficinas cadastradas + endereços Mapbox avulsos. */
function obterLocaisRota(rota){
  if(!rota) return [];
  const locais = [];
  (rota.oficinaIds || []).forEach(id=>{
    let of = oficinas.find(o=>o.id===id || o.uuid===id);
    if(of && !of.deletada){
      locais.push(of);
      return;
    }
    // Oficina excluída/ausente: usa snapshot histórico da rota
    const snaps = Array.isArray(rota.paradasSnapshot) ? rota.paradasSnapshot : [];
    const snap = snaps.find(s=>s && (s.id===id || s.uuid===id));
    if(snap){
      locais.push(Object.assign({}, snap, { _snapshot: true }));
      return;
    }
    // Ainda assim mantém placeholder mínimo para não quebrar a rota
    if(of && of.deletada){
      locais.push({
        id: of.id,
        uuid: of.uuid,
        nome: of.nome || 'Oficina removida',
        endereco: of.endereco,
        cidade: of.cidade,
        estado: of.estado,
        telefone: of.telefone,
        lat: of.lat,
        lng: of.lng,
        mapsLink: of.mapsLink || '',
        _snapshot: true
      });
    }
  });
  garantirEnderecosExtras(rota).forEach(e=>{
    locais.push({
      id: e.id,
      nome: e.nome || e.endereco || 'Endereço',
      cidade: e.cidade || null,
      endereco: e.endereco || null,
      lat: e.lat,
      lng: e.lng,
      mapsLink: '',
      _extra: true,
      _extraId: e.id,
    });
  });
  return locais;
}

let _sugestoesRotaGeo = [];
let _proximoIdEnderecoExtra = -1;

function limparSugestoesRotaGeo(){
  _sugestoesRotaGeo = [];
  const box = document.getElementById('listaSugestoesRotaGeo');
  if(box) box.innerHTML = '';
}

/** Geocode Mapbox para incluir endereço avulso na rota atual (mesma API das oficinas). */
function buscarGeocodingRota(){
  const endereco = (document.getElementById('rotaGeoBusca') && document.getElementById('rotaGeoBusca').value || '').trim();
  const feedback = document.getElementById('rotaGeoFeedback');
  const btn = document.getElementById('btnLocalizarRotaGeo');
  limparSugestoesRotaGeo();
  if(!endereco){
    if(feedback) feedback.textContent = 'Informe um endereço para localizar.';
    mostrarToast('Digite o endereço antes de localizar.','erro');
    return;
  }
  const token = (MAPBOX_TOKEN || '').trim();
  if(!token){
    if(feedback) feedback.textContent = 'Token Mapbox não configurado.';
    mostrarToast('Token Mapbox ausente.','erro');
    return;
  }
  const urlMapbox =
    'https://api.mapbox.com/geocoding/v5/mapbox.places/' +
    encodeURIComponent(endereco) +
    '.json?access_token=' + encodeURIComponent(token) +
    '&country=BR&proximity=-49.2731,-25.4284&limit=5&language=pt';
  if(feedback) feedback.textContent = 'Buscando endereço no Mapbox...';
  if(btn) btn.classList.add('carregando');
  registrarUsoMapbox();
  fetch(urlMapbox, { method:'GET' })
    .then(async res=>{
      const body = await res.json().catch(()=>({}));
      if(!res.ok) throw new Error(body.message || body.error || ('HTTP '+res.status));
      return body;
    })
    .then(data=>{
      const features = Array.isArray(data.features) ? data.features : [];
      if(!features.length){
        if(feedback) feedback.textContent = 'Nenhum resultado para este endereço.';
        mostrarToast('Nenhum endereço encontrado.','erro');
        return;
      }
      _sugestoesRotaGeo = features.slice(0, 5).map(f=>{
        const coords = f.center || (f.geometry && f.geometry.coordinates) || [null, null];
        const lng = coords[0], lat = coords[1];
        const ctx = Array.isArray(f.context) ? f.context : [];
        const getCtx = (prefix)=>{
          const hit = ctx.find(c => String(c.id||'').startsWith(prefix));
          return hit ? (hit.text || hit.name || '') : '';
        };
        const place = f.text || f.place_name || '';
        const address = f.address ? String(f.address) : '';
        const bairro = getCtx('neighborhood') || getCtx('locality') || '';
        const cidade = getCtx('place') || '';
        const titulo = [place, address].filter(Boolean).join(', ');
        const sub = [bairro, cidade].filter(Boolean).join(' — ') || (f.place_name || '');
        return {
          lat: lat != null ? Number(lat) : null,
          lng: lng != null ? Number(lng) : null,
          nome: titulo || (f.place_name || 'Endereço'),
          endereco: titulo || f.place_name || '',
          cidade: cidade || null,
          sub,
          place_name: f.place_name || titulo,
        };
      }).filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lng));
      if(!_sugestoesRotaGeo.length){
        if(feedback) feedback.textContent = 'Resultados sem coordenadas válidas.';
        return;
      }
      renderSugestoesRotaGeo();
      if(feedback) feedback.textContent = _sugestoesRotaGeo.length + ' resultado(s) — toque no card para incluir na rota.';
    })
    .catch(err=>{
      console.error('Geocode rota:', err);
      if(feedback) feedback.textContent = 'Falha na geocodificação: ' + (err.message || err);
      mostrarToast('Falha ao localizar endereço.','erro');
    })
    .finally(()=>{ if(btn) btn.classList.remove('carregando'); });
}

function renderSugestoesRotaGeo(){
  const box = document.getElementById('listaSugestoesRotaGeo');
  if(!box) return;
  box.innerHTML = '';
  _sugestoesRotaGeo.forEach((s, i)=>{
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'card-sugestao-geo';
    btn.innerHTML =
      '<div class="sg-titulo">' + escapeHtml(s.nome) + '</div>' +
      '<div class="sg-sub">' + escapeHtml(s.sub || s.place_name || '') + '</div>' +
      '<div class="sg-coords">' + s.lat.toFixed(6) + ', ' + s.lng.toFixed(6) + '</div>';
    btn.onclick = function(){ selecionarSugestaoRotaGeo(i); };
    box.appendChild(btn);
  });
}

/** Inclui endereço Mapbox na rota sem apagar oficinas já selecionadas. */
function selecionarSugestaoRotaGeo(idx){
  const s = _sugestoesRotaGeo[idx];
  const rota = rotas.find(r=>r.id===rotaAtualId);
  if(!s || !rota) return;
  const extras = garantirEnderecosExtras(rota);
  const item = {
    id: _proximoIdEnderecoExtra--,
    nome: s.nome,
    endereco: s.endereco || s.nome,
    cidade: s.cidade || null,
    lat: s.lat,
    lng: s.lng,
  };
  extras.push(item);
  rota.otimizada = false;
  salvarEstado();
  limparSugestoesRotaGeo();
  const input = document.getElementById('rotaGeoBusca');
  if(input) input.value = '';
  const feedback = document.getElementById('rotaGeoFeedback');
  if(feedback) feedback.textContent = 'Endereço incluído na rota: ' + item.nome;
  renderListaSelecionadas();
  mostrarToast('Endereço adicionado à rota.','sucesso');
}

function removerEnderecoExtraRota(extraId){
  const rota = rotas.find(r=>r.id===rotaAtualId);
  if(!rota) return;
  rota.enderecosExtras = garantirEnderecosExtras(rota).filter(e=>e.id !== extraId);
  rota.otimizada = false;
  salvarEstado();
  renderListaSelecionadas();
  mostrarToast('Endereço removido da rota.','sucesso');
}

function renderListaSelecionadas(){
  const rota = rotas.find(r=>r.id===rotaAtualId);
  const box = document.getElementById('listaSelecionadas');
  box.innerHTML='';
  const extras = garantirEnderecosExtras(rota);
  const total = (rota.oficinaIds||[]).length + extras.length;
  document.getElementById('labelSelecionadas').textContent = `Locais na rota (${total})`;
  if(total===0){
    box.innerHTML = '<div class="item-lista" style="color:var(--texto-sec);">Nenhum local nesta rota ainda. Busque um endereço ou oficina acima para adicionar.</div>';
    return;
  }
  rota.oficinaIds.forEach(id=>{
    const of = oficinas.find(o=>o.id===id);
    if(!of) return;
    const linha = document.createElement('div');
    linha.className='item-lista';
    // Fotos + Mapa por oficina (não alteram a seleção da rota)
    linha.innerHTML = `<span class="txt">${escapeHtml(of.nome)}${of.cidade? ' — '+escapeHtml(of.cidade):''}</span>
      <div class="acoes-rota">
        <button type="button" class="chip-acao" title="Fotos" onclick="event.stopPropagation(); verFotoNaRota(${idLit(of.id)})">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>
          Fotos
        </button>
        <button type="button" class="chip-acao" title="Abrir no mapa" onclick="event.stopPropagation(); abrirMapaOficina(${idLit(of.id)})">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/></svg>
          Mapa
        </button>
        <button class="chip-remover" title="Remover desta rota" onclick="event.stopPropagation(); removerDaRota(${idLit(of.id)}, '${escapeAttr(of.nome)}')"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
      </div>`;
    box.appendChild(linha);
  });
  extras.forEach(e=>{
    const linha = document.createElement('div');
    linha.className='item-lista';
    const rotulo = e.nome || e.endereco || 'Endereço';
    const sub = e.cidade ? (' — ' + e.cidade) : '';
    linha.innerHTML = `<span class="txt">📍 ${escapeHtml(rotulo)}${escapeHtml(sub)}</span>
      <div class="acoes-rota">
        <button type="button" class="chip-acao" title="Abrir no mapa" onclick="event.stopPropagation(); window.open('https://www.google.com/maps/search/?api=1&query=${e.lat},${e.lng}','_blank')">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
          Mapa
        </button>
        <button type="button" class="chip-acao" title="Remover endereço" onclick="event.stopPropagation(); removerEnderecoExtraRota(${e.id})">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
          Remover
        </button>
      </div>`;
    box.appendChild(linha);
  });
}

/** Abre a foto da oficina na rota; se não houver, informa o usuário. */
function verFotoNaRota(id){
  const of = oficinas.find(o=>o.id===id);
  if(!of) return;
  if(of.fotoDataUrl){
    abrirFotoOficina(id);
  } else {
    mostrarToast('Nenhuma foto cadastrada para esta oficina.','erro');
  }
}

function removerDaRota(oficinaId, nomeOficina){
  if(!confirm(`Remover "${nomeOficina}" desta rota?\n\nA oficina continua no cadastro geral.`)) return;
  const rota = rotas.find(r=>r.id===rotaAtualId);
  rota.oficinaIds = rota.oficinaIds.filter(id=>id!==oficinaId);
  rota.otimizada=false; rota.distancia=null; rota.mapsUrl=null;
  salvarEstado();
  renderListaSelecionadas();
  renderListaTodasRota();
}

function renderListaTodasRota(){
  const rota = rotas.find(r=>r.id===rotaAtualId);
  const box = document.getElementById('listaTodasRota');
  if(!box) return;
  const bruto = (document.getElementById('buscaRota') && document.getElementById('buscaRota').value) || '';
  const busca = normalizarBusca(bruto);
  box.innerHTML='';
  // Lista só aparece enquanto há texto na busca (layout limpo quando vazio)
  if(!busca){
    box.style.display = 'none';
    return;
  }
  box.style.display = '';
  if(!rota) return;
  const filtradas = oficinas.filter(o=>{
    if(o.deletada) return false;
    return normalizarBusca(o.nome||'').includes(busca) ||
           normalizarBusca(o.cidade||'').includes(busca) ||
           normalizarBusca(o.endereco||'').includes(busca);
  });
  if(filtradas.length===0){
    box.innerHTML = '<div class="item-lista" style="color:var(--texto-sec);">Nenhuma oficina com esse nome. Tente outra busca.</div>';
    return;
  }
  filtradas.forEach(of=>{
    const marcado = rota.oficinaIds.includes(of.id);
    const linha = document.createElement('div');
    linha.className='item-lista';
    linha.innerHTML = `<input type="checkbox" ${marcado?'checked':''} onclick="event.stopPropagation(); alternarSelecao(${idLit(of.id)})">
      <span class="txt">${escapeHtml(of.nome)}${of.cidade? '  ·  '+escapeHtml(of.cidade):''}</span>
      ${of.fotoDataUrl? '<span class="badge foto">Foto</span>':''}
      ${of.verificada? '<span class="badge verificada">✓</span>':''}`;
    linha.onclick = ()=>alternarSelecao(of.id);
    box.appendChild(linha);
  });
}

function alternarSelecao(oficinaId){
  const rota = rotas.find(r=>r.id===rotaAtualId);
  if(rota.oficinaIds.includes(oficinaId)){
    rota.oficinaIds = rota.oficinaIds.filter(id=>id!==oficinaId);
  } else {
    rota.oficinaIds.push(oficinaId);
  }
  rota.otimizada=false; rota.distancia=null; rota.mapsUrl=null;
  salvarEstado();
  renderListaSelecionadas();
  renderListaTodasRota();
}

function capturarGPSParaOrigem(){
  return new Promise((resolve)=>{
    if(!('geolocation' in navigator)){
      mostrarToast('Este dispositivo/navegador não suporta geolocalização.','erro');
      resolve(false);
      return;
    }
    if(!isSecureContext()){
      mostrarToast('GPS bloqueado: abra o app em HTTPS ou localhost.','erro');
      resolve(false);
      return;
    }
    document.getElementById('labelOrigemRota').textContent = 'Obtendo localização GPS...';
    navigator.geolocation.getCurrentPosition(
      (pos)=>{
        gpsOrigem = {
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          label: 'Localização atual (GPS)'
        };
        atualizarLabelOrigem();
        resolve(true);
      },
      (erro)=>{
        let msg = 'Não foi possível obter a localização via GPS.';
        if(erro.code === erro.PERMISSION_DENIED)
          msg = 'Permissão de localização negada. Libere o acesso nas configurações do navegador.';
        else if(erro.code === erro.POSITION_UNAVAILABLE)
          msg = 'Localização indisponível. Ative o GPS e tente em local aberto.';
        else if(erro.code === erro.TIMEOUT)
          msg = 'Tempo esgotado ao obter localização. Tente novamente.';
        mostrarToast(msg,'erro');
        atualizarLabelOrigem();
        resolve(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  });
}

async function otimizarRotaAtual(){
  const rota = rotas.find(r=>r.id===rotaAtualId);
  // Oficinas + endereços Mapbox avulsos (não altera algoritmo OSRM/ordenação)
  const todasSelecionadas = obterLocaisRota(rota);
  if(todasSelecionadas.length === 0){
    mostrarToast('Selecione ao menos 1 oficina ou endereço para gerar o mapa.','erro');
    return;
  }

  const transporte = document.getElementById('selTransporte').value;

  /* ---- Caso especial: exatamente 1 oficina (sem exigir segunda) ---- */
  if(todasSelecionadas.length === 1){
    const of = todasSelecionadas[0];
    document.getElementById('btnCopiarLink').disabled=true;
    document.getElementById('btnAbrirMaps').disabled=true;
    document.getElementById('btnWhatsApp').disabled=true;
    const _bc2=document.getElementById('btnCompartilharRota'); if(_bc2) _bc2.disabled=true;

    let urlPreview = null;
    let urlWhatsApp = null;
    let dist = null;

    if(coordsValidas(of.lat, of.lng)){
      const modoOrigem = document.getElementById('selOrigem').value;
      if(modoOrigem === 'gps' && gpsOrigem.lat == null){
        const ok = await capturarGPSParaOrigem();
        if(!ok){
          // ainda assim abre o ponto da oficina
        }
      }
      const origemCalc = resolverOrigemCalculo();
      const ponto = { lat: of.lat, lng: of.lng, id: of.id, label: of.nome };
      urlPreview = gerarLinkRota([ponto], origemCalc, transporte, 'preview');
      urlWhatsApp = gerarLinkRota([ponto], null, transporte, 'whatsapp');
      if(origemCalc && coordsValidas(origemCalc.lat, origemCalc.lon != null ? origemCalc.lon : origemCalc.lng)){
        const olng = origemCalc.lon != null ? origemCalc.lon : origemCalc.lng;
        dist = haversine({lat:+origemCalc.lat, lng:+olng}, ponto);
      }
    } else {
      // Sem coords: tenta mapsLink ou endereço
      const url = gerarLinkMapaOficina(of);
      if(!url){
        mostrarToast('Cadastre a localização desta oficina (coordenadas, link do Maps ou endereço).','erro');
        document.getElementById('statusOtimizacao').textContent = 'Localização insuficiente para abrir o mapa.';
        return;
      }
      urlPreview = url;
      urlWhatsApp = url;
    }

    document.getElementById('statusOtimizacao').textContent =
      dist != null ? `1 oficina — ${dist.toFixed(1)} km até a origem` : `1 oficina — ${of.nome}`;
    const lista = document.getElementById('listaResultado');
    lista.innerHTML = '';
    const l = document.createElement('div');
    l.className = 'item-lista';
    l.innerHTML = `<span class="txt">1. ${escapeHtml(of.nome)}</span>`;
    lista.appendChild(l);

    rota.otimizada = true;
    rota.distancia = dist;
    rota.mapsUrl = urlPreview;
    rota.algoritmo = 'Ponto único';
    rota._mapsUrlAtual = urlPreview;
    rota._mapsUrlWhatsApp = urlWhatsApp;
    document.getElementById('btnCopiarLink').disabled = false;
    document.getElementById('btnAbrirMaps').disabled = false;
    document.getElementById('btnWhatsApp').disabled = false;
    const _bc4=document.getElementById('btnCompartilharRota'); if(_bc4) _bc4.disabled = false;
    salvarEstado();
    return;
  }

  /* ---- 2+ oficinas: algoritmo existente (OSRM + fallback) ---- */
  const selecionadas = todasSelecionadas.filter(o => coordsValidas(o.lat, o.lng));
  if(selecionadas.length < 2){
    mostrarToast('Para otimizar com 2+ locais, cada um precisa de coordenadas válidas.','erro');
    return;
  }

  const modoOrigem = document.getElementById('selOrigem').value;
  if(modoOrigem === 'gps' && gpsOrigem.lat == null){
    const ok = await capturarGPSParaOrigem();
    if(!ok){
      document.getElementById('statusOtimizacao').textContent = 'Não foi possível obter GPS. Escolha outra origem ou tente novamente.';
      return;
    }
  }

  document.getElementById('statusOtimizacao').textContent='Calculando rota otimizada (vias reais)...';
  document.getElementById('btnCopiarLink').disabled=true;
  document.getElementById('btnAbrirMaps').disabled=true;
  document.getElementById('btnWhatsApp').disabled=true;
  const _bc3=document.getElementById('btnCompartilharRota'); if(_bc3) _bc3.disabled=true;

  const pontos = selecionadas.map(o=>({lat:o.lat, lng:o.lng, id:o.id, label:o.nome}));
  const algoritmo = document.getElementById('selAlgoritmo').value;
  const origemCalc = resolverOrigemCalculo();

  try{
    // OSRM (vias) com fallback automático para Haversine (linha reta)
    const resultado = await otimizar(pontos, algoritmo==='auto' ? '2opt' : algoritmo, origemCalc);
    const {ordem, nome, fonte} = resultado;
    const dist = (resultado.distKm != null && Number.isFinite(resultado.distKm))
      ? resultado.distKm
      : custoCaminho(pontos, ordem, origemCalc);

    const pontosOrdenados = ordem.map(i=>pontos[i]);
    const urlPreview = gerarLinkRota(pontosOrdenados, origemCalc, transporte, 'preview');
    const urlWhatsApp = gerarLinkRota(pontosOrdenados, null, transporte, 'whatsapp');

    const sufixoFonte = fonte === 'osrm' ? '' : '';
    document.getElementById('statusOtimizacao').textContent =
      `${nome} — ${dist.toFixed(1)} km total`;
    const lista = document.getElementById('listaResultado');
    lista.innerHTML='';
    if(origemCalc && origemCalc.lat != null){
      const l = document.createElement('div');
      l.className='item-lista';
      l.innerHTML = `<span class="txt">Origem: ${escapeHtml(origemCalc.label || origemCalc.lat.toFixed(5)+', '+origemCalc.lon.toFixed(5))}</span>`;
      lista.appendChild(l);
    }
    ordem.forEach((idx,passo)=>{
      const l = document.createElement('div');
      l.className='item-lista';
      l.innerHTML = `<span class="txt">${passo+1}. ${escapeHtml(pontos[idx].label)}</span>`;
      lista.appendChild(l);
    });

    rota.otimizada=true; rota.distancia=dist; rota.mapsUrl=urlPreview; rota.algoritmo=nome;
    rota._mapsUrlAtual = urlPreview;
    rota._mapsUrlWhatsApp = urlWhatsApp;
    document.getElementById('btnCopiarLink').disabled=false;
    document.getElementById('btnAbrirMaps').disabled=false;
    document.getElementById('btnWhatsApp').disabled=false;
    const _bc5=document.getElementById('btnCompartilharRota'); if(_bc5) _bc5.disabled=false;
    salvarEstado();
  }catch(err){
    console.error('Erro ao otimizar rota:', err);
    document.getElementById('statusOtimizacao').textContent =
      'Falha ao otimizar. Verifique a conexão e tente novamente.';
    mostrarToast('Não foi possível otimizar a rota.','erro');
  }
}

function copiarLinkRota(){
  const rota = rotas.find(r=>r.id===rotaAtualId);
  const url = (rota && (rota._mapsUrlWhatsApp || rota._mapsUrlAtual));
  if(!url) return;
  navigator.clipboard?.writeText(url).then(()=>{
    document.getElementById('statusOtimizacao').textContent = 'Link copiado! Cole no WhatsApp do motorista.';
    mostrarToast('Link copiado.','sucesso');
  }).catch(()=>{
    prompt('Copie o link manualmente:', url);
  });
}
function abrirMapsRota(){
  const rota = rotas.find(r=>r.id===rotaAtualId);
  if(rota && rota._mapsUrlAtual) window.open(rota._mapsUrlAtual, '_blank');
}
function enviarWhatsApp(){
  const rota = rotas.find(r=>r.id===rotaAtualId);
  if(!rota || !rota._mapsUrlWhatsApp) return;
  const texto = encodeURIComponent(
    `*Rota: ${rota.nome}*\n\n` +
    `Abra no Google Maps (parte da sua localização atual):\n${rota._mapsUrlWhatsApp}`
  );
  window.open(`https://wa.me/?text=${texto}`, '_blank');
}

function atualizarLabelOrigemLista(){
  const el = document.getElementById('labelOrigemLista');
  if(!el) return;
  const modo = document.getElementById('selOrigemLista').value;
  if(modo === 'gps'){
    if(gpsOrigem.lat != null){
      el.textContent = `GPS: ${gpsOrigem.lat.toFixed(5)}, ${gpsOrigem.lon.toFixed(5)}`;
    } else {
      el.textContent = 'GPS ainda não capturado — toque para solicitar.';
    }
  } else {
    el.textContent = `Sede Equipeças (${SEDE_EQUIPECAS.lat.toFixed(5)}, ${SEDE_EQUIPECAS.lon.toFixed(5)})`;
  }
}

async function aoMudarOrigemLista(){
  const modo = document.getElementById('selOrigemLista').value;
  if(modo === 'gps' && gpsOrigem.lat == null){
    await capturarGPSParaOrigemLista();
  }
  atualizarLabelOrigemLista();
  recalcularOrdemPorDistancia();
  renderListaOficinas(false);
}

function capturarGPSParaOrigemLista(){
  return new Promise((resolve)=>{
    if(!('geolocation' in navigator)){
      mostrarToast('GPS não disponível neste dispositivo.','erro');
      resolve(false);
      return;
    }
    if(!isSecureContext()){
      mostrarToast('GPS bloqueado: abra o app em HTTPS ou localhost.','erro');
      resolve(false);
      return;
    }
    document.getElementById('labelOrigemLista').textContent = 'Obtendo GPS...';
    navigator.geolocation.getCurrentPosition(
      (pos)=>{
        gpsOrigem = {
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          label: 'Localização atual (GPS)'
        };
        resolve(true);
      },
      (erro)=>{
        let msg = 'Não foi possível obter a localização.';
        if(erro.code === erro.PERMISSION_DENIED)
          msg = 'Permissão de localização negada. Libere nas configurações do navegador.';
        else if(erro.code === erro.POSITION_UNAVAILABLE)
          msg = 'Localização indisponível. Ative o GPS.';
        else if(erro.code === erro.TIMEOUT)
          msg = 'Tempo esgotado. Tente novamente.';
        mostrarToast(msg,'erro');
        resolve(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  });
}

function renderListaOficinas(reordenar){
  if(reordenar) recalcularOrdemPorDistancia();

  const busca = normalizarBusca(document.getElementById('buscaOficinas').value||'');
  const box = document.getElementById('listaOficinas');
  box.innerHTML='';

  let ordenadas = idsOrdenadosPorDistancia
    .map(id => oficinas.find(o => o.id === id))
    .filter(o => o && !o.deletada);

  const idsNoCache = new Set(idsOrdenadosPorDistancia);
  oficinas.forEach(o=>{
    if(!o.deletada && !idsNoCache.has(o.id)) ordenadas.push(o);
  });

  if(busca){
    ordenadas = ordenadas.filter(o=>{
      return normalizarBusca(o.nome).includes(busca) ||
             normalizarBusca(o.cidade).includes(busca) ||
             normalizarBusca(o.endereco).includes(busca);
    });
  }

  if(ordenadas.length===0){
    box.innerHTML='<div class="vazio"><span class="vazio-forte">Nenhuma oficina aqui</span>\nCadastre a primeira para usar nas rotas.\nToque em “Nova oficina”.</div>';
    return;
  }

  ordenadas.forEach(of=>{
    const dist = distanciaOficina(of);
    const distTxt = dist != null ? ((dist < 10 ? dist.toFixed(1) : Math.round(dist)) + ' km') : '-- km';
    const aberto = oficinaExpandidaId === of.id;
    const card = document.createElement('div');
    card.className = 'card-oficina' + (aberto ? ' aberto' : '');
    const temFoto = !!of.fotoDataUrl;
    const temLocal = !!(coordsValidas(of.lat, of.lng) || (of.mapsLink && String(of.mapsLink).trim()) || of.endereco || of.cidade);
    card.innerHTML = `
      <div class="cabecalho" onclick="alternarExpandirOficina(${idLit(of.id)})">
        <div class="info">
          <div class="nome">${escapeHtml(of.nome)}
            ${of.verificada? '<span class="badge verificada">✓</span>':''}
            ${temFoto? '<span class="badge foto">Foto</span>':''}
            <span class="seta"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></span>
          </div>
          <div class="meta">${of.cidade? escapeHtml(of.cidade)+(of.estado? ' — '+escapeHtml(of.estado):'') : (of.endereco? escapeHtml(of.endereco):'Sem cidade')}</div>
        </div>
        <div class="acoes-icones">
          <button type="button" class="btn-mapa-rapida${temLocal?' tem-local':''}" title="Abrir no Google Maps"
            onclick="event.stopPropagation(); abrirMapaOficina(${idLit(of.id)})">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
          </button>
          <button type="button" class="btn-foto-rapida${temFoto?' tem-foto':''}" title="${temFoto?'Ver / gerenciar foto':'Adicionar foto'}"
            onclick="event.stopPropagation(); acaoFotoRapida(${idLit(of.id)})">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>
          </button>
        </div>
        <div class="distancia">${distTxt}</div>
      </div>
      <div class="detalhes">
        <div class="acoes">
          <button class="btn pequeno" onclick="event.stopPropagation(); editarOficina(${idLit(of.id)})"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg> Editar</button>
          <button class="btn perigo pequeno" onclick="event.stopPropagation(); excluirOficinaDireto(${idLit(of.id)}, '${escapeAttr(of.nome)}')"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg> Excluir</button>
        </div>
        ${temFoto ? `<div class="acoes-extra">
          <button class="btn pequeno" onclick="event.stopPropagation(); abrirFotoOficina(${idLit(of.id)})">Ver foto</button>
          <button class="btn pequeno" onclick="event.stopPropagation(); abrirModalFotoRapida(${idLit(of.id)}, true)">Trocar foto</button>
          <button class="btn perigo pequeno" onclick="event.stopPropagation(); excluirFotoOficina(${idLit(of.id)})">Excluir foto</button>
        </div>` : `<div class="acoes-extra">
          <button class="btn pequeno" onclick="event.stopPropagation(); abrirModalFotoRapida(${idLit(of.id)}, false)">Adicionar foto</button>
        </div>`}
      </div>`;
    box.appendChild(card);
  });
}

/** Controla o accordion: expande a oficina tocada e fecha qualquer outra que estivesse aberta. */
function alternarExpandirOficina(id){
  oficinaExpandidaId = (oficinaExpandidaId === id) ? null : id;
  renderListaOficinas(false);
}

function editarOficina(id){
  preencherFormOficina(id);
  abrirSubpagina('editar-oficina');
}

/**
 * Exclusão a partir da lista de oficinas.
 * - Local / pendente: exclusão local (lixeira) SEM senha; não mexe no Firebase.
 * - Oficial: oferece exclusão local (só neste aparelho) ou exclusão oficial (senha + servidor).
 * Rotas NUNCA perdem o snapshot da parada.
 */
function preservarSnapshotNasRotas(of){
  if(!of) return;
  rotas = EquipecasCore.preservarSnapshotNasRotas(rotas, of);
}

function excluirOficinaDireto(id, nome){
  const of = oficinas.find(function(o){ return o.id === id || o.uuid === id; });
  if(!of) return;
  const isOficial = !!of.uuid;

  if(isOficial){
    const escolha = confirm(
      'Oficina do catálogo oficial: "' + (nome || of.nome || '') + '"\n\n' +
      'OK = excluir só neste aparelho (não afeta outros motoristas)\n' +
      'Cancelar = abrir exclusão OFICIAL definitiva (exige senha administrativa)'
    );
    if(escolha){
      /* Exclusão LOCAL persistente: gravada por UUID e reaplicada em toda sincronização.
         Não envia nada ao Firebase. */
      const aux = _auxLocal();
      const r = EquipecasCore.excluirLocalmente(_estadoAtual(), aux.exclusoesLocais, of.uuid);
      if(!r.ok){ mostrarToast('Não foi possível ocultar a oficina.','erro'); return; }
      LocalStorageService.salvarExclusoes(r.exclusoesLocais);
      _aplicarEstado(r.estado);
      salvarEstado();
      recalcularOrdemPorDistancia();
      renderListaOficinas(false);
      atualizarLauncher();
      mostrarToast('Oficina ocultada neste aparelho. Rotas antigas preservadas.','sucesso');
      return;
    }
    if(typeof excluirOficinaOficialmente === 'function'){
      excluirOficinaOficialmente(of.uuid);
    } else {
      alert('Função de exclusão oficial indisponível.');
    }
    return;
  }

  // Oficina local → lixeira
  if(!confirm('Mover "' + (nome || of.nome || '') + '" para a lixeira?\n\nRotas que usam esta oficina manterão os dados da parada.')) return;
  const r = EquipecasCore.excluirLocalmente(_estadoAtual(), {}, of.id);
  if(!r.ok) return;
  _aplicarEstado(r.estado);
  salvarEstado();
  recalcularOrdemPorDistancia();
  renderListaOficinas(false);
  atualizarLauncher();
  mostrarToast('Oficina movida para a lixeira. Rotas preservadas.','sucesso');
}

function novaOficinaForm(){
  oficinaFormAtualId = null;
  fotoFormPendente = null;
  document.getElementById('tituloFormOficina').textContent='Nova oficina';
  ['ofNome','ofEndereco','ofCidade','ofMapsLink','ofGeoBusca'].forEach(id=>{ const el=document.getElementById(id); if(el) el.value=''; });
  const _ln=document.getElementById('linhaCoordsOficina'); if(_ln) _ln.classList.add('oculto');
  const _cl=document.getElementById('ofCoordsLabel'); if(_cl) _cl.textContent='';
  document.getElementById('ofFotoPreview').innerHTML='Nenhuma<br>foto';
  document.getElementById('btnVerFoto').disabled=true;
  document.getElementById('ofVerificada').checked=false;
  document.getElementById('ofFeedback').textContent='';
  document.getElementById('ofGpsStatus').textContent='';
  limparSugestoesGeo();
  window._ofLat=null; window._ofLon=null;
  limparSugestoesGeo();
  abrirSubpagina('editar-oficina');
  document.getElementById('tituloTopo').textContent = 'Nova oficina';
}

function preencherFormOficina(id){
  const of = oficinas.find(o=>o.id===id);
  if(!of) return;
  oficinaFormAtualId = id;
  fotoFormPendente = null;
  document.getElementById('tituloFormOficina').textContent='Editar oficina';
  document.getElementById('ofNome').value = of.nome||'';
  document.getElementById('ofEndereco').value = of.endereco||'';
  document.getElementById('ofCidade').value = of.cidade||'';
  document.getElementById('ofMapsLink').value = of.mapsLink||'';
  document.getElementById('ofGeoBusca').value='';
  window._ofLat = of.lat; window._ofLon = of.lng;
  atualizarLabelCoordsOficina();

  const preview = document.getElementById('ofFotoPreview');
  if(of.fotoDataUrl){
    preview.innerHTML = `<img src="${of.fotoDataUrl}">`;
    document.getElementById('btnVerFoto').disabled=false;
  } else {
    preview.innerHTML='Nenhuma<br>foto';
    document.getElementById('btnVerFoto').disabled=true;
  }
  document.getElementById('ofVerificada').checked = !!of.verificada;
  document.getElementById('ofFeedback').textContent='';
  document.getElementById('ofGpsStatus').textContent='';
  document.getElementById('tituloTopo').textContent = of.nome;
}

function atualizarLabelCoordsOficina(){
  const linha = document.getElementById('linhaCoordsOficina');
  const el = document.getElementById('ofCoordsLabel');
  const tem = window._ofLat!=null && window._ofLon!=null;
  if(el && tem){
    el.textContent = (+window._ofLat).toFixed(6) + ', ' + (+window._ofLon).toFixed(6);
  }
  if(linha) linha.classList.toggle('oculto', !tem);
  // limpa mensagens longas de status quando há coordenada
  if(tem){
    const gps = document.getElementById('ofGpsStatus');
    if(gps) gps.textContent = '';
  }
}
/** Compat: mantido caso algum trecho antigo chame ao colar. Preferir extrairCoordsDoLinkOficina(). */
function aoColarLinkOficina(texto){
  const c = extrairCoordsTexto(texto);
  if(c){ window._ofLat=c.lat; window._ofLon=c.lng; atualizarLabelCoordsOficina(); }
}

/**
 * Lê o campo "Link do Google Maps" e aplica as coordenadas na oficina em edição.
 * Exige link expandido (com @lat,lng ou !3d/!4d). Links curtos não contêm coords.
 */
function extrairCoordsDoLinkOficina(){
  const input = document.getElementById('ofMapsLink');
  const texto = (input && input.value || '').trim();
  const feedback = document.getElementById('ofFeedback');

  if(!texto){
    if(feedback) feedback.textContent = '⚠ Cole um link do Google Maps no campo acima.';
    mostrarToast('Cole o link expandido do Google Maps.','erro');
    return;
  }

  // Links encurtados não trazem lat/lng na URL
  if(/maps\.app\.goo\.gl|goo\.gl\/maps|bit\.ly|tinyurl\.com|maps\.google\.com\/\?q=https/i.test(texto)
      && !extrairCoordsTexto(texto)){
    if(feedback) feedback.textContent = '⚠ Link curto detectado. Abra no Maps e copie o endereço completo da barra do navegador.';
    mostrarToast('Use o link expandido (não o link curto).','erro');
    return;
  }

  const c = extrairCoordsTexto(texto);
  if(!c || !coordsValidas(c.lat, c.lng)){
    if(feedback) feedback.textContent = '⚠ Não foi possível extrair coordenadas deste link. Confira se é o link expandido.';
    mostrarToast('Coordenadas não encontradas no link.','erro');
    return;
  }

  window._ofLat = c.lat;
  window._ofLon = c.lng;
  atualizarLabelCoordsOficina();
  if(feedback) feedback.textContent = `✓ Coordenadas extraídas: ${c.lat.toFixed(6)}, ${c.lng.toFixed(6)}`;
  mostrarToast('Coordenadas extraídas do link.','sucesso');
}

/** Zera lat/lng temporários do formulário (não apaga o link colado). */
function limparCoordsOficina(){
  limparSugestoesGeo();
  window._ofLat = null;
  window._ofLon = null;
  atualizarLabelCoordsOficina();
  const gps = document.getElementById('ofGpsStatus');
  if(gps) gps.textContent = '';
  const feedback = document.getElementById('ofFeedback');
  if(feedback) feedback.textContent = 'Coordenadas limpas.';
  mostrarToast('Coordenadas limpas.','sucesso');
}
/** Limpa cards de sugestão Mapbox. */
function limparSugestoesGeo(){
  _sugestoesGeo = [];
  const box = document.getElementById('listaSugestoesGeo');
  if(box) box.innerHTML = '';
}

/**
 * Geocodificação real via proxy Cloudflare → Mapbox.
 * NÃO aplica coordenadas automaticamente: sempre exige clique no card.
 */
function buscarGeocodingOficina(){
  const endereco = (document.getElementById('ofGeoBusca').value || '').trim();
  const feedback = document.getElementById('ofFeedback');
  const btn = document.getElementById('btnLocalizarGeo');
  limparSugestoesGeo();
  if(!endereco){
    if(feedback) feedback.textContent = 'Informe um endereço para localizar.';
    mostrarToast('Digite o endereço antes de localizar.','erro');
    return;
  }

  const token = (MAPBOX_TOKEN || '').trim();
  if(!token || token === 'SEU_TOKEN_MAPBOX_AQUI'){
    if(feedback) feedback.textContent = 'Configure MAPBOX_TOKEN no início do script deste HTML.';
    mostrarToast('Cole seu token Mapbox em MAPBOX_TOKEN.','erro');
    return;
  }

  // Mapbox Geocoding direto (arquivo único): BR + viés Curitiba + até 5 resultados
  const urlMapbox =
    'https://api.mapbox.com/geocoding/v5/mapbox.places/' +
    encodeURIComponent(endereco) +
    '.json?access_token=' + encodeURIComponent(token) +
    '&country=BR&proximity=-49.2731,-25.4284&limit=5&language=pt';

  if(feedback) feedback.textContent = 'Buscando endereço no Mapbox...';
  if(btn) btn.classList.add('carregando');

  // Conta 1 uso do token (cada consulta à API)
  registrarUsoMapbox();

  fetch(urlMapbox, { method:'GET' })
    .then(async res=>{
      const body = await res.json().catch(()=>({}));
      if(!res.ok) throw new Error(body.error || body.message || ('HTTP '+res.status));
      return body;
    })
    .then(data=>{
      const features = Array.isArray(data.features) ? data.features : (Array.isArray(data) ? data : []);
      if(!features.length){
        if(feedback) feedback.textContent = 'Nenhum resultado para este endereço.';
        mostrarToast('Nenhum endereço encontrado.','erro');
        return;
      }
      _sugestoesGeo = features.slice(0, 5).map((f)=>{
        const coords = f.center || (f.geometry && f.geometry.coordinates) || [null, null];
        const lng = coords[0], lat = coords[1];
        const ctx = Array.isArray(f.context) ? f.context : [];
        const getCtx = (prefix)=>{
          const hit = ctx.find(c => String(c.id||'').startsWith(prefix));
          return hit ? (hit.text || hit.name || '') : '';
        };
        const place = f.text || f.place_name || '';
        const address = f.address ? String(f.address) : '';
        const bairro = getCtx('neighborhood') || getCtx('locality') || '';
        const cidade = getCtx('place') || '';
        const uf = getCtx('region') || '';
        const titulo = [place, address].filter(Boolean).join(', ');
        const sub = [bairro, cidade, uf].filter(Boolean).join(' — ') || (f.place_name || '');
        return {
          lat: lat != null ? Number(lat) : null,
          lng: lng != null ? Number(lng) : null,
          titulo: titulo || (f.place_name || 'Resultado'),
          sub,
          place_name: f.place_name || titulo,
          cidade: cidade || null,
          estado: uf ? String(uf).slice(0, 2).toUpperCase() : null,
          endereco: titulo || null,
        };
      }).filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lng));

      if(!_sugestoesGeo.length){
        if(feedback) feedback.textContent = 'Resultados sem coordenadas válidas.';
        return;
      }
      renderSugestoesGeo();
      if(feedback) feedback.textContent = _sugestoesGeo.length + ' resultado(s) — toque no card correto para confirmar.';
    })
    .catch(err=>{
      console.error('Geocode Mapbox:', err);
      const msg = String(err.message || err);
      let dica = msg;
      if(/forbidden/i.test(msg)){
        dica = 'Forbidden: token/URL. Confira se o app está em jeanjs250sipriano-blip.github.io e se o token no HTML é o atual.';
      }
      if(feedback) feedback.textContent = 'Falha na geocodificação: ' + dica;
      mostrarToast('Falha ao localizar endereço.','erro');
    })
    .finally(()=>{
      if(btn) btn.classList.remove('carregando');
    });
}

/** Renderiza cards de confirmação (sempre, mesmo com 1 resultado). */
function renderSugestoesGeo(){
  const box = document.getElementById('listaSugestoesGeo');
  if(!box) return;
  box.innerHTML = '';
  _sugestoesGeo.forEach((s, i)=>{
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'card-sugestao-geo';
    btn.innerHTML =
      '<div class="sg-titulo">' + escapeHtml(s.titulo) + '</div>' +
      '<div class="sg-sub">' + escapeHtml(s.sub || s.place_name || '') + '</div>' +
      '<div class="sg-coords">' + s.lat.toFixed(6) + ', ' + s.lng.toFixed(6) + '</div>';
    btn.onclick = function(){ selecionarSugestaoGeo(i); };
    box.appendChild(btn);
  });
}

/** Só após clique do usuário as coordenadas são aplicadas. */
function selecionarSugestaoGeo(idx){
  const s = _sugestoesGeo[idx];
  if(!s) return;
  window._ofLat = s.lat;
  window._ofLon = s.lng;
  atualizarLabelCoordsOficina();

  const elEnd = document.getElementById('ofEndereco');
  const elCid = document.getElementById('ofCidade');
  const elEst = document.getElementById('ofEstado');
  if(elEnd && !elEnd.value.trim() && s.endereco) elEnd.value = s.endereco;
  if(elCid && !elCid.value.trim() && s.cidade) elCid.value = s.cidade;
  if(elEst && !elEst.value.trim() && s.estado) elEst.value = s.estado;

  document.querySelectorAll('.card-sugestao-geo').forEach((el, i)=>{
    el.classList.toggle('selecionado', i === idx);
  });
  const feedback = document.getElementById('ofFeedback');
  if(feedback) feedback.textContent = 'Coordenadas confirmadas: ' + s.lat.toFixed(6) + ', ' + s.lng.toFixed(6);
  mostrarToast('Localização confirmada.','sucesso');
}


function capturarLocalizacaoGPS(){
  const statusEl = document.getElementById('ofGpsStatus');

  if(!('geolocation' in navigator)){
    statusEl.textContent = '⚠ Este dispositivo/navegador não suporta captura de GPS.';
    mostrarToast('GPS não disponível neste dispositivo.','erro');
    return;
  }

  if(!isSecureContext()){
    statusEl.textContent = '⚠ Geolocalização bloqueada: a página precisa ser servida em HTTPS (ou localhost).';
    mostrarToast('Abra o app em HTTPS ou localhost para usar o GPS.','erro');
    return;
  }

  statusEl.textContent = 'Obtendo localização atual via GPS...';
  navigator.geolocation.getCurrentPosition(
    (pos)=>{
      window._ofLat = pos.coords.latitude;
      window._ofLon = pos.coords.longitude;
      if(statusEl) statusEl.textContent = '';
      atualizarLabelCoordsOficina();
      mostrarToast('Coordenadas definidas via GPS.','sucesso');
    },
    (erro)=>{
      let msg = 'Não foi possível obter a localização via GPS.';
      if(erro.code === erro.PERMISSION_DENIED){
        msg = 'Permissão de localização negada. Habilite o acesso à localização nas configurações do navegador.';
      } else if(erro.code === erro.POSITION_UNAVAILABLE){
        msg = 'Localização indisponível. Verifique se o GPS está ativado.';
      } else if(erro.code === erro.TIMEOUT){
        msg = 'Tempo esgotado ao obter a localização. Tente novamente.';
      }
      statusEl.textContent = '⚠ ' + msg;
      mostrarToast(msg,'erro');
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
  );
}

/* =========================================================================
   FOTOS RÁPIDAS (lista de oficinas) — reutiliza fotoDataUrl + salvarEstado
========================================================================= */
let _fotoRapidaOficinaId = null;

/** Abre a foto em nova aba/janela a partir do id da oficina. */
function abrirFotoOficina(id){
  const of = oficinas.find(o=>o.id===id);
  if(!of || !of.fotoDataUrl){
    mostrarToast('Nenhuma foto cadastrada.','erro');
    return;
  }
  const w = window.open('', '_blank');
  if(!w){ mostrarToast('Permita pop-ups para visualizar a foto.','erro'); return; }
  w.document.write(`<title>Foto — ${escapeHtml(of.nome||'')}</title><body style="margin:0;background:#111;display:flex;align-items:center;justify-content:center;min-height:100vh;"><img src="${of.fotoDataUrl}" style="max-width:100%;max-height:100vh;"></body>`);
}

/**
 * Toque no ícone de câmera na lista:
 * - com foto → abre a foto;
 * - sem foto → modal Tirar / Procurar.
 */
function acaoFotoRapida(id){
  const of = oficinas.find(o=>o.id===id);
  if(!of) return;
  if(of.fotoDataUrl){
    abrirFotoOficina(id);
  } else {
    abrirModalFotoRapida(id, false);
  }
}

function abrirModalFotoRapida(id, gerenciar){
  _fotoRapidaOficinaId = id;
  const of = oficinas.find(o=>o.id===id);
  const tem = !!(of && of.fotoDataUrl);
  document.getElementById('legendaFotoRapida').textContent = tem
    ? `Gerenciar foto de "${of.nome||'oficina'}".`
    : `Adicionar foto em "${(of&&of.nome)||'oficina'}".`;
  document.getElementById('btnFotoTirar').style.display = '';
  document.getElementById('btnFotoProcurar').style.display = '';
  document.getElementById('btnFotoVer').style.display = tem ? '' : 'none';
  document.getElementById('btnFotoTrocar').style.display = tem ? '' : 'none';
  document.getElementById('btnFotoExcluir').style.display = tem ? '' : 'none';
  document.getElementById('modalFotoRapida').classList.remove('oculto');
}

function fecharModalFotoRapida(){
  document.getElementById('modalFotoRapida').classList.add('oculto');
  _fotoRapidaOficinaId = null;
}

function verFotoDoModalRapida(){
  if(_fotoRapidaOficinaId != null) abrirFotoOficina(_fotoRapidaOficinaId);
}

function iniciarCapturaFoto(origem){
  // origem: 'camera' | 'galeria'
  const input = document.getElementById(origem === 'camera' ? 'inputFotoCamera' : 'inputFotoGaleria');
  if(!input) return;
  input.value = '';
  input.click();
}

/** Lê o arquivo e grava imediatamente em fotoDataUrl da oficina. */
function aoEscolherFotoRapida(ev){
  const arquivo = ev.target.files && ev.target.files[0];
  if(!arquivo || _fotoRapidaOficinaId == null) return;
  const idAlvo = _fotoRapidaOficinaId;
  const leitor = new FileReader();
  leitor.onload = ()=>{
    const of = oficinas.find(o=>o.id===idAlvo);
    if(!of) return;
    of.fotoDataUrl = leitor.result;
    salvarEstado();
    fecharModalFotoRapida();
    renderListaOficinas(false);
    mostrarToast('Foto salva.','sucesso');
  };
  leitor.onerror = ()=> mostrarToast('Não foi possível ler a imagem.','erro');
  leitor.readAsDataURL(arquivo);
}

function excluirFotoOficina(id){
  const of = oficinas.find(o=>o.id===id);
  if(!of || !of.fotoDataUrl) return;
  if(!confirm(`Excluir a foto de "${of.nome}"?`)) return;
  of.fotoDataUrl = null;
  salvarEstado();
  renderListaOficinas(false);
  mostrarToast('Foto excluída.','sucesso');
}

function excluirFotoRapida(){
  if(_fotoRapidaOficinaId == null) return;
  const id = _fotoRapidaOficinaId;
  fecharModalFotoRapida();
  excluirFotoOficina(id);
}

function aoEscolherFotoOficina(ev){
  const arquivo = ev.target.files[0];
  if(!arquivo) return;
  const leitor = new FileReader();
  leitor.onload = ()=>{
    fotoFormPendente = leitor.result;
    document.getElementById('ofFotoPreview').innerHTML = `<img src="${fotoFormPendente}">`;
    document.getElementById('btnVerFoto').disabled=false;
    document.getElementById('ofFeedback').textContent='Foto pronta — toque em Salvar para confirmar.';
  };
  leitor.readAsDataURL(arquivo);
}
function verFotoOficina(){
  const url = fotoFormPendente || (oficinaFormAtualId && (oficinas.find(o=>o.id===oficinaFormAtualId)||{}).fotoDataUrl);
  if(!url) return;
  const w = window.open('', '_blank');
  w.document.write(`<title>Foto</title><body style="margin:0;background:#111;display:flex;align-items:center;justify-content:center;min-height:100vh;"><img src="${url}" style="max-width:100%;max-height:100vh;"></body>`);
}

function salvarOficina(){
  const nome = document.getElementById('ofNome').value.trim();
  if(!nome){ document.getElementById('ofFeedback').textContent='⚠ O nome da oficina é obrigatório.'; return; }
  const dados = {
    nome,
    endereco: document.getElementById('ofEndereco').value.trim() || null,
    cidade: document.getElementById('ofCidade').value.trim() || null,
    mapsLink: document.getElementById('ofMapsLink').value.trim(),
    lat: window._ofLat!=null? +window._ofLat : null,
    lng: window._ofLon!=null? +window._ofLon : null,
    verificada: document.getElementById('ofVerificada').checked,
  };
  if(fotoFormPendente) dados.fotoDataUrl = fotoFormPendente;

  // Salvamento local SEMPRE permitido sem senha.
  // Publicação no catálogo oficial exige fluxo administrativo separado.
  const existente = oficinaFormAtualId
    ? oficinas.find(function(o){ return o.id === oficinaFormAtualId; })
    : null;

  if (existente && existente.uuid) {
    // Edição de oficina oficial → alteração pendente LOCAL com versão-base (controle de concorrência).
    // registrarPendente usa a oficina ANTES da edição para gravar versaoBase/base (1ª edição);
    // edições seguintes preservam a versão-base original.
    const mapaPend = EquipecasCore.registrarPendente(LocalStorageService.carregarPendentes(), existente, dados);
    LocalStorageService.salvarPendentes(mapaPend);
    Object.assign(existente, dados);
    existente.origem = 'pendente';
    existente.oficialId = existente.uuid;
    fotoFormPendente = null;
    document.getElementById('ofFeedback').textContent = 'Alteração salva localmente (pendente de publicação).';
    salvarEstado();
    recalcularOrdemPorDistancia();
    mostrarToast('Alteração pendente salva neste aparelho.','sucesso');
    voltar();
    return;
  }

  if (oficinaFormAtualId && existente) {
    Object.assign(existente, dados);
    existente.origem = existente.origem || 'local';
  } else {
    oficinaFormAtualId = proximoIdOficina++;
    oficinas.push({
      id: oficinaFormAtualId,
      idUnico: EquipecasCore.gerarId(),        // identificação única (vira o ID oficial se for aprovada/publicada)
      aguardaEnvioVerificacao: true,           // vai para a fila de verificação do administrador (sem senha)
      fotoDataUrl: null,
      deletada: false,
      telefone: null,
      estado: null,
      origem: 'local',
      ...dados
    });
  }
  fotoFormPendente = null;
  document.getElementById('ofFeedback').textContent = 'Oficina salva localmente.';
  salvarEstado();
  recalcularOrdemPorDistancia();
  mostrarToast('Oficina salva neste aparelho (enviada ao administrador para verificação).','sucesso');
  voltar();
  enviarFilaVerificacao();
}

/* =========================================================================
   PAINEL DE CONFIGURAÇÕES ADMINISTRATIVAS (protegido por senha)
========================================================================= */
/* =========================================================================
   ALTERNADOR DE MODO DESKTOP / MOBILE (protegido por senha)
   - Senha: 2525
   - Preferência persistida em localStorage (CHAVE_MODO_UI)
   - body.modo-desktop controla o layout via CSS
========================================================================= */
const SENHA_MODO_UI = '2525';
const CHAVE_MODO_UI = 'equipecas-ui-modo'; // 'desktop' | 'mobile'
let modoUIAtual = 'mobile'; // padrão: mobile (layout original)

/** Ícones SVG reutilizados no botão de modo */
const ICONE_MODO_PC = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/></svg>`;
const ICONE_MODO_CELULAR = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/></svg>`;

/** Lê preferência salva e aplica na interface (chamado no boot). */
function carregarModoUI(){
  try{
    const salvo = localStorage.getItem(CHAVE_MODO_UI);
    if(salvo === 'desktop' || salvo === 'mobile'){
      modoUIAtual = salvo;
    }
  }catch(e){
    console.warn('Não foi possível ler o modo de UI do localStorage:', e);
  }
  aplicarModoUI(modoUIAtual, false);
}

/**
 * Aplica o modo visual e atualiza o ícone do botão.
 * @param {'desktop'|'mobile'} modo
 * @param {boolean} persistir - se true, grava no localStorage
 */
function aplicarModoUI(modo, persistir){
  modoUIAtual = (modo === 'desktop') ? 'desktop' : 'mobile';
  document.body.classList.toggle('modo-desktop', modoUIAtual === 'desktop');

  // Atualiza card em Ajustes (ícone + textos)
  const ic = document.getElementById('iconeAjusteModoUI');
  const nome = document.getElementById('nomeAjusteModoUI');
  const desc = document.getElementById('descAjusteModoUI');
  if(ic){
    ic.innerHTML = (modoUIAtual === 'desktop') ? ICONE_MODO_CELULAR : ICONE_MODO_PC;
  }
  if(nome){
    nome.textContent = (modoUIAtual === 'desktop') ? 'Modo mobile' : 'Modo desktop';
  }
  if(desc){
    desc.textContent = (modoUIAtual === 'desktop')
      ? 'Toque para voltar ao layout compacto'
      : 'Layout para telas grandes';
  }

  if(persistir){
    try{
      localStorage.setItem(CHAVE_MODO_UI, modoUIAtual);
    }catch(e){
      console.warn('Não foi possível salvar o modo de UI:', e);
    }
  }
}

/** Alterna desktop/mobile sem senha (acesso pela página Ajustes). */
function abrirModalModoUI(){
  const novo = modoUIAtual === 'desktop' ? 'mobile' : 'desktop';
  aplicarModoUI(novo, true);
  mostrarToast(
    novo === 'desktop'
      ? 'Modo Desktop ativado. Layout adaptado para telas grandes.'
      : 'Modo Mobile ativado. Layout compacto restaurado.',
    'sucesso'
  );
}

function fecharModalModoUI(){
  document.getElementById('modalModoUI').classList.add('oculto');
}

function validarSenhaModoUI(){
  const valor = document.getElementById('inputSenhaModoUI').value;
  if(valor !== SENHA_MODO_UI){
    alert('Senha incorreta.');
    return;
  }
  fecharModalModoUI();
  const novo = modoUIAtual === 'desktop' ? 'mobile' : 'desktop';
  aplicarModoUI(novo, true);
  mostrarToast(
    novo === 'desktop'
      ? 'Modo Desktop ativado. Layout adaptado para telas grandes.'
      : 'Modo Mobile ativado. Layout compacto restaurado.',
    'sucesso'
  );
}

/* SENHA_ADMIN removida do frontend.
   A senha operacional (3003) é só uma trava de interface; quem autoriza as gravações é o Firestore (regras + login do admin).
   O modal ainda coleta a senha digitada e a envia apenas na chamada administrativa. */
const SENHA_ADMIN = null; // não usar no cliente
let _arquivoRestaurarDados = null;
/** Callback após senha correta; null = abrir painel admin. */
let _posSenhaAdminCb = null;

/* ATENÇÃO: a senha tem UM único fluxo (AdminService). Antes existiam dois (este e o do AdminService):
   o callback era guardado aqui, mas a confirmação lia o do AdminService (vazio) → a senha era aceita
   e a ação (ex.: publicar) era descartada. Agora tudo delega ao AdminService. */
function abrirModalSenha(callback){
  if (window.AdminService && typeof AdminService.abrirModalSenha === 'function') {
    return AdminService.abrirModalSenha(callback);
  }
  _posSenhaAdminCb = (typeof callback === 'function') ? callback : null;
  document.getElementById('inputSenhaAdmin').value = '';
  document.getElementById('modalSenha').classList.remove('oculto');
  setTimeout(()=>{ document.getElementById('inputSenhaAdmin').focus(); }, 50);
}
function fecharModalSenha(){
  if (window.AdminService && typeof AdminService.fecharModalSenha === 'function') {
    return AdminService.fecharModalSenha();
  }
  document.getElementById('modalSenha').classList.add('oculto');
  _posSenhaAdminCb = null;
}
function validarSenhaAdmin(){
  // Delega ao AdminService: a senha digitada é passada ao callback
  // e a autorização real é do Firestore (regras + Firebase Authentication).
  if (window.AdminService && typeof AdminService.validarSenhaAdmin === 'function') {
    return AdminService.validarSenhaAdmin();
  }
  const valor = document.getElementById('inputSenhaAdmin').value;
  if(!valor || !valor.trim()){
    alert('Informe a senha administrativa.');
    return;
  }
  const cb = _posSenhaAdminCb;
  _posSenhaAdminCb = null;
  document.getElementById('modalSenha').classList.add('oculto');
  if(cb) cb(valor);
  else abrirModalAdmin();
}

/** Exige senha administrativa e executa a ação. */
function exigirSenhaAdmin(acao){
  abrirModalSenha(acao);
}

/** Resumo visível do estado do catálogo: oficiais recebidas × oficinas ainda só deste aparelho. */
function atualizarResumoCatalogo(){
  const el = document.getElementById('resumoCatalogo'); if(!el) return;
  const ativas = (oficinas||[]).filter(function(o){ return !o.deletada; });
  const oficiais = ativas.filter(function(o){ return !!o.uuid; }).length;
  const soAqui = ativas.filter(function(o){ return !o.uuid; }).length;
  const pend = Object.keys(_auxLocal().pendentes || {}).length;
  let st = '';
  try{ const x = window.FirebaseService && FirebaseService.getStatus && FirebaseService.getStatus(); st = x && x.status ? x.status : ''; }catch(_){}
  el.innerHTML = '<b>Catálogo oficial neste aparelho:</b> ' + oficiais + ' oficina(s)<br>' +
    '<b>Só neste aparelho (não publicadas):</b> ' + soAqui + '<br>' +
    '<b>Alterações pendentes:</b> ' + pend + (st ? '<br><b>Conexão com a nuvem:</b> ' + escapeHtml(String(st)) : '') +
    (function(){ try{ const u = JSON.parse(localStorage.getItem('equipecas_ultima_publicacao_v1')||'null'); return u ? '<br><b>Última publicação:</b> ' + escapeHtml(new Date(u.em).toLocaleString('pt-BR')) + ' — ' + escapeHtml(String(u.texto).slice(0,220)) : ''; }catch(_){ return ''; } })() +
    (soAqui ? '<br><span style="color:var(--primaria);font-weight:600;">Para os outros motoristas receberem, use “Publicar oficinas deste aparelho no catálogo oficial”.</span>' : '');
}

function abrirModalAdmin(){
  atualizarResumoCatalogo();
  document.getElementById('modalAdmin').classList.remove('oculto');
  atualizarPainelUsosMapbox();
}
function fecharModalAdmin(){
  document.getElementById('modalAdmin').classList.add('oculto');
}

function acionarSelecaoArquivoBackup(){
  document.getElementById('inputArquivoBackup').click();
}

/** Converte oficinas de um backup externo (ex.: exportação do app MOTORISTA)
 *  para o formato interno usado por este app. */
/**
 * Interpreta backup antigo ou novo.
 * Retorna { oficinas, rotas, proximoIdOficina, proximoIdRota, pendentes, meta }
 * Preserva IDs, fotos, rotas e metadados sempre que possível.
 */
function interpretarBackupCompleto(json){
  const r = EquipecasCore.interpretarBackup(json);
  if(!r.ok) return { erro: r.erros };
  const p = r.pack;
  return Object.assign({}, p, { meta: r.formato, avisos: r.avisos });
}

/** Compat: retorna só oficinas (legado). Preferir interpretarBackupCompleto. */
function normalizarOficinasBackup(json){
  const pack = interpretarBackupCompleto(json);
  return pack && !pack.erro ? pack.oficinas : [];
}

function aoSelecionarArquivoBackup(ev){
  const arquivo = ev.target.files[0];
  ev.target.value = '';
  if(!arquivo) return;

  const leitor = new FileReader();
  leitor.onload = ()=>{
    try{
      const json = JSON.parse(leitor.result);
      const pack = interpretarBackupCompleto(json);
      if(pack && pack.erro){
        const e = pack.erro[0] || {};
        alert(e.tipo === 'versao_futura'
          ? 'Este backup foi gerado por uma versão mais nova do aplicativo (formato v' + e.versao + '). Atualize o aplicativo antes de restaurar.'
          : 'Arquivo de backup inválido (' + (e.tipo || 'desconhecido') + ').');
        return;
      }
      if(!pack || (!pack.oficinas.length && !pack.rotas.length)){
        alert('Nenhuma oficina ou rota válida foi encontrada no arquivo selecionado.');
        return;
      }
      _arquivoRestaurarDados = pack; // pacote completo
      document.getElementById('modalAdmin').classList.add('oculto');
      const partes = [];
      partes.push(pack.oficinas.length + ' oficina(s)');
      if(pack.rotas.length) partes.push(pack.rotas.length + ' rota(s)');
      if(pack.pendentes) partes.push(Object.keys(pack.pendentes).length + ' alteração(ões) pendente(s)');
      if(pack.exclusoesLocais && Object.keys(pack.exclusoesLocais).length) partes.push(Object.keys(pack.exclusoesLocais).length + ' exclusão(ões) local(is)');
      if(pack.avisos && pack.avisos.length) console.warn('Avisos do backup:', pack.avisos);
      document.getElementById('labelQtdArquivoRestaurar').textContent =
        partes.join(', ') + ' encontradas no arquivo. A importação NÃO publica no Firebase.';
      document.getElementById('modalRestaurarOpcoes').classList.remove('oculto');
    }catch(e){
      console.error('Erro ao interpretar arquivo de backup:', e);
      alert('Não foi possível ler o arquivo selecionado. Verifique se é um .json válido.');
    }
  };
  leitor.onerror = ()=>{
    alert('Erro ao ler o arquivo selecionado.');
  };
  leitor.readAsText(arquivo);
}

function fecharModalRestaurarOpcoes(){
  document.getElementById('modalRestaurarOpcoes').classList.add('oculto');
  _arquivoRestaurarDados = null;
}

function _packDoBackup(){
  if(Array.isArray(_arquivoRestaurarDados)){
    const r = EquipecasCore.interpretarBackup(_arquivoRestaurarDados);
    return r.pack;
  }
  return _arquivoRestaurarDados;
}

function restaurarSubstituirTudo(){
  if(!_arquivoRestaurarDados) return;
  const pack = _packDoBackup();
  const msg =
    'ATENÇÃO: isso SUBSTITUI oficinas' + (pack.temRotas ? ' e rotas' : '') + ' locais pelas do arquivo.\n\n' +
    'Oficinas atuais: ' + (oficinas||[]).length + ' → arquivo: ' + pack.oficinas.length + '\n' +
    'Rotas atuais: ' + (rotas||[]).length + ' → arquivo: ' + (pack.temRotas ? pack.rotas.length : '(mantidas e re-ancoradas)') + '\n' +
    (pack.pendentes ? 'Alterações pendentes: substituídas pelas do arquivo.\n' : 'Alterações pendentes atuais: mantidas.\n') +
    'Nada será publicado automaticamente no Firebase.\n\nContinuar?';
  if(!confirm(msg)) return;
  aplicarRestauracao(EquipecasCore.restaurarSubstituir(_estadoAtual(), _auxLocal(), pack), 'Backup restaurado');
}

function restaurarMesclarNovos(){
  if(!_arquivoRestaurarDados) return;
  const pack = _packDoBackup();
  aplicarRestauracao(EquipecasCore.restaurarMesclar(_estadoAtual(), _auxLocal(), pack), 'Backup mesclado');
}

/**
 * Aplica o resultado de uma restauração. Ordem obrigatória:
 * validar integridade → (sync retida) → atualizar memória → salvar estado + pendentes + exclusões
 * → somente então liberar a sincronização. NUNCA publica nada.
 */
function aplicarRestauracao(r, titulo){
  if(!r.ok){
    console.error('Restauração abortada: integridade inválida', r.erros);
    alert('Restauração CANCELADA: o arquivo geraria referências inconsistentes nas rotas.\n\nNenhum dado foi alterado.\nDetalhes no console (' + r.erros.length + ' erro(s)).');
    return;
  }
  _syncBloqueada = true;
  try{
    _aplicarEstado(r.estado);
    LocalStorageService.gravarAuxiliares({ pendentes: r.pendentes, exclusoesLocais: r.exclusoesLocais, usosMapbox: null });
    salvarEstado();
  } finally {
    _syncBloqueada = false;
  }
  const rel = r.relatorio || {};
  let msg = titulo + ': ' + oficinas.length + ' oficina(s), ' + rotas.length + ' rota(s)';
  if(rel.modo === 'mesclar'){
    msg = titulo + ': ' + (rel.adicionadas||0) + ' oficina(s) adicionada(s)';
    if(rel.mapaIds && rel.mapaIds.length) msg += ', ' + rel.mapaIds.length + ' ID(s) remapeado(s)';
    if(rel.rotasAdicionadas) msg += ', ' + rel.rotasAdicionadas + ' rota(s) adicionada(s)';
    if(rel.rotasDuplicadas) msg += ', ' + rel.rotasDuplicadas + ' rota(s) já existente(s)';
  }
  const rev = (rel.pendencias||[]).length + (rel.ambiguidades||[]).length + (rel.pendentesEmConflito||[]).length;
  if(rev){
    console.warn('Itens para revisão após restauração:', { pendencias: rel.pendencias, ambiguidades: rel.ambiguidades, pendentesEmConflito: rel.pendentesEmConflito });
    msg += '. ⚠ ' + rev + ' item(ns) exigem revisão (ver console).';
    alert('Restauração concluída, mas ' + rev + ' referência(s) ambígua(s)/não resolvida(s) NÃO foram decididas automaticamente.\n' +
      'Paradas afetadas aparecem como "Parada não identificada" nas rotas importadas.');
  }
  msg += '. Nada publicado no Firebase.';
  finalizarRestauracao(msg);
  // Só agora a sincronização pode agir; pendências restauradas permanecem pendentes.
  if(_catalogoAdiado){ const l = _catalogoAdiado; _catalogoAdiado = null; if(aplicarOficinasDaNuvem({oficinas:l})){ salvarEstado(); recalcularOrdemPorDistancia(); rerenderizarAposSincronizarNuvem(); } }
  else restaurarDaNuvem().then(function(m){ if(m){ recalcularOrdemPorDistancia(); rerenderizarAposSincronizarNuvem(); } });
}

function finalizarRestauracao(mensagem){
  fecharModalRestaurarOpcoes();
  recalcularOrdemPorDistancia();
  atualizarLauncher();
  const pg = document.querySelector('.pagina.ativa');
  if(pg && pg.id === 'pagina-oficinas') renderListaOficinas(false);
  if(pg && pg.id === 'pagina-painel-rotas') renderListaRotas();
  mostrarToast(mensagem, 'sucesso');
}

/** Publica a lista mestre no Firebase (nuvem) e baixa um arquivo local de backup. */
/** Lê o corpo de erro de uma resposta da Firebase e monta uma mensagem legível para o usuário. */
async function lerErroJsonBin(res){
  let detalhe = 'HTTP ' + res.status;
  try{
    const corpo = await res.json();
    if(corpo && corpo.message) detalhe += ' — ' + corpo.message;
  }catch(_){ /* corpo não era JSON, mantém só o status */ }

  if(res.status === 401 || res.status === 403){
    detalhe += ' (chave de API inválida ou sem permissão — verifique a configuração do Firebase)';
  } else if(res.status === 404){
    detalhe += ' (Bin não encontrado — verifique a coleção no Firestore)';
  } else if(res.status === 400){
    detalhe += ' (dados rejeitados — talvez o backup esteja maior que o limite do plano gratuito, 100KB)';
  } else if(res.status === 429){
    detalhe += ' (limite de requisições da Firebase atingido — aguarde e tente novamente)';
  }
  return detalhe;
}

/** Testa a conexão com a Firebase (chave + Bin ID) e mostra o resultado direto na tela,
 *  sem precisar abrir o console do navegador. */
/** Traduz erros do Firebase em texto claro, com o que fazer. */
function explicarErroFirebase(err){
  const codigo = String((err && err.code) || '').replace('functions/','').replace('firestore/','').replace('auth/','');
  const msg = (err && err.message) ? String(err.message) : String(err || 'erro desconhecido');
  const dicas = {
    'permission-denied': 'O Firestore RECUSOU a operação. Causas comuns: você não está logado como administrador, a conta não é a do administrador nas regras (confira o UID em regras.txt e publique as regras), ou as regras não foram publicadas.',
    'unauthenticated': 'Faça login como administrador (e-mail e senha do Firebase Authentication).',
    'resource-exhausted': 'A cota gratuita diária do Firebase foi atingida (renova no dia seguinte) ou há requisições demais. O app continua funcionando com os dados locais.',
    'deadline-exceeded': 'A operação demorou demais (tempo esgotado). Tente de novo; oficinas já gravadas não duplicam.',
    'unavailable': 'Sem conexão com o servidor do Firebase agora. Verifique a internet/bloqueadores e tente de novo.',
    'failed-precondition': 'Operação recusada pelo servidor (veja a mensagem; pode faltar um índice).',
    'invalid-argument': 'O servidor recusou os dados enviados (veja a mensagem).',
    'cancelado': 'Login do administrador cancelado.',
    'not-found': 'Registro não encontrado (talvez já processado por outro dispositivo).'
  };
  let extra = '';
  if (codigo === 'permission-denied' && window.FirebaseService && FirebaseService.usuarioAtual) {
    const u = FirebaseService.usuarioAtual();
    extra = u ? '\n\nConta logada neste aparelho:\nE-mail: ' + (u.email || '—') + '\nUID: ' + u.uid + '\n(Esse UID precisa estar escrito, entre aspas, em regras.txt no lugar de COLE_AQUI_O_UID_DO_ADMINISTRADOR — e as regras precisam estar PUBLICADAS.)'
              : '\n\nNenhuma conta de administrador está logada neste aparelho.';
  }
  return (codigo ? '[' + codigo + '] ' : '') + msg + (dicas[codigo] ? '\n\n➜ ' + dicas[codigo] : '') + extra;
}

function registrarUltimaPublicacao(texto){
  try{ localStorage.setItem('equipecas_ultima_publicacao_v1', JSON.stringify({ em: new Date().toISOString(), texto: texto })); }catch(_){}
  try{ atualizarResumoCatalogo(); }catch(_){}
}

function testarConexaoNuvem(){
  if (!window.FirebaseService || !FirebaseService.diagnosticar) {
    alert('⚠ Firebase ainda não carregado.');
    return;
  }
  mostrarToast('Diagnosticando a nuvem...', '');
  FirebaseService.diagnosticar().then(function(r){
    const L = r.leitura || {}, A = r.admin || {};
    let txt = 'DIAGNÓSTICO DA NUVEM\n\n';
    txt += '1) Configuração: ' + (r.configurado ? 'OK' : 'INCOMPLETA (firebase-config.js)') + '\n';
    txt += '2) Leitura do catálogo (servidor): ' + (L.ok ? 'OK — ' + L.quantidade + ' oficina(s) no Firebase' : 'FALHOU — ' + explicarErroFirebase({ code: L.codigo, message: L.mensagem })) + '\n';
    txt += '3) Administrador: ' +
      (A.estado === 'admin_ok' ? 'OK — logado como ' + A.email + ' (UID ' + A.uid + ') e com permissão' :
       A.estado === 'nao_logado' ? 'não logado neste aparelho (o login é pedido ao publicar/aprovar)' :
       A.estado === 'conta_sem_permissao' ? 'PROBLEMA — logado como ' + A.email + ' (UID ' + A.uid + '), mas o Firestore recusa: esse UID não é o que está nas regras. Copie este UID para regras.txt e publique as regras.' :
       A.estado === 'nao_testado' ? 'não testado' :
       'PROBLEMA — ' + explicarErroFirebase({ code: A.codigo, message: A.mensagem })) + '\n';
    if (L.ok && L.quantidade === 0) txt += '\nO Firebase está VAZIO: nenhuma oficina foi publicada ainda.';
    alert(txt);
    const ok = L.ok && (A.estado === 'admin_ok' || A.estado === 'nao_logado');
    mostrarToast(ok ? 'Nuvem OK.' : '⚠ Há problema na nuvem (veja o aviso).', ok ? 'sucesso' : 'erro');
  });
}

function gerarPublicarBackupOficial(){
  /* Gera download local completo + opcionalmente backup oficial (leitura pública do catálogo). */
  /* Backup LOCAL COMPLETO e versionado: oficinas, fotos, rotas, snapshots, contadores,
     alterações pendentes (com versão-base), exclusões locais e metadados. */
  const payload = EquipecasCore.criarBackupCompleto(_estadoAtual(), _auxLocal());

  // Download local sempre
  try{
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type:'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'backup_equipecas_completo_' + new Date().toISOString().slice(0,10) + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function(){ URL.revokeObjectURL(url); }, 4000);
  }catch(e){
    console.error('Erro ao gerar arquivo de download do backup:', e);
    mostrarToast('⚠ Não foi possível gerar o arquivo de download.','erro');
  }

  // Backup oficial (somente oficinas) exige a senha operacional 3003
  exigirSenhaAdmin(function(senha){
    if (!window.AdminService) {
      mostrarToast('AdminService indisponível.','erro');
      return;
    }
    mostrarToast('Gerando backup oficial no Firebase...','');
    AdminService.backupOficialComSenha(senha)
      .then(function(res){
        if (res && res.oficinas) {
          try{
            const blob2 = new Blob([JSON.stringify({
              tipo: 'backup_oficial',
              gerado_em: res.gerado_em || new Date().toISOString(),
              oficinas: res.oficinas
            }, null, 2)], { type:'application/json' });
            const url2 = URL.createObjectURL(blob2);
            const a2 = document.createElement('a');
            a2.href = url2;
            a2.download = 'backup_oficial_firebase.json';
            document.body.appendChild(a2);
            a2.click();
            document.body.removeChild(a2);
            setTimeout(function(){ URL.revokeObjectURL(url2); }, 4000);
          }catch(_){}
        }
        mostrarToast('Backup oficial gerado.','sucesso');
      })
      .catch(function(err){
        const msg = (err && err.message) || String(err);
        mostrarToast('⚠ Backup oficial: ' + msg, 'erro');
      });
  });

  fecharModalAdmin();
}

function abrirLixeira(){
  renderListaLixeira();
  document.getElementById('modalLixeira').classList.remove('oculto');
}
function fecharLixeira(){
  document.getElementById('modalLixeira').classList.add('oculto');
}

function renderListaLixeira(){
  const box = document.getElementById('listaLixeira');
  box.innerHTML = '';
  document.getElementById('checkSelecionarTodasLixeira').checked = false;

  const excluidas = oficinas.filter(o=>o.deletada);
  if(excluidas.length===0){
    box.innerHTML = '<div class="vazio">Nenhuma oficina na lixeira.</div>';
    document.getElementById('btnRestaurarSelecionadas').disabled = true;
    return;
  }
  document.getElementById('btnRestaurarSelecionadas').disabled = false;

  excluidas.forEach(of=>{
    const linha = document.createElement('div');
    linha.className = 'item-lista';
    linha.innerHTML = `
      <input type="checkbox" class="chk-lixeira" data-id="${of.id}">
      <span class="txt">${escapeHtml(of.nome)}${of.cidade? ' — '+escapeHtml(of.cidade):''}</span>
      <button class="btn pequeno" style="flex-shrink:0; width:auto;" onclick="restaurarOficina(${idLit(of.id)})"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/></svg> Restaurar</button>`;
    box.appendChild(linha);
  });
}

function alternarSelecionarTodasLixeira(checkbox){
  document.querySelectorAll('.chk-lixeira').forEach(c=> c.checked = checkbox.checked);
}

function restaurarOficina(id){
  exigirSenhaAdmin(function(){
    _restaurarLocal([id]);
    mostrarToast('Oficina restaurada neste aparelho.','sucesso');
  });
}

/** Restaura oficinas da lixeira/ocultas (remove também a exclusão local persistente). Nada é publicado. */
function _restaurarLocal(ids){
  let est = _estadoAtual(); let ex = _auxLocal().exclusoesLocais;
  ids.forEach(function(id){
    const r = EquipecasCore.restaurarLocalmente(est, ex, id);
    if(r.ok){ est = r.estado; ex = r.exclusoesLocais; }
  });
  _aplicarEstado(est);
  LocalStorageService.salvarExclusoes(ex);
  salvarEstado();
  recalcularOrdemPorDistancia();
  renderListaLixeira();
  renderListaOficinas(false);
  atualizarLauncher();
}

function restaurarSelecionadasLixeira(){
  const marcadas = document.getElementById('checkSelecionarTodasLixeira').checked
    ? oficinas.filter(o=>o.deletada).map(o=>o.id)
    : Array.from(document.querySelectorAll('.chk-lixeira:checked')).map(function(c){
        const of = oficinas.find(function(o){ return String(o.id) === c.dataset.id; });
        return of ? of.id : null;
      }).filter(function(x){ return x !== null; });

  if(marcadas.length===0){
    mostrarToast('Selecione ao menos uma oficina para restaurar.','erro');
    return;
  }
  exigirSenhaAdmin(function(){
    _restaurarLocal(marcadas);
    mostrarToast(marcadas.length + ' oficina(s) restaurada(s) neste aparelho.','sucesso');
  });
}

/* =========================================================================
   DITAÇÃO POR VOZ (Web Speech API) — pt-BR
   Botão .btn-voz ao lado dos campos de texto
========================================================================= */
let _reconhecimentoVoz = null;
let _vozCampoAtivo = null;

function _SpeechRecognitionCtor(){
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

/** Inicia (ou para, se já estiver ativo no mesmo campo) a ditação para o input indicado. */
function iniciarDitacao(campoId){
  const Ctor = _SpeechRecognitionCtor();
  if(!Ctor){
    mostrarToast('Ditação por voz não é suportada neste navegador. Use Chrome ou Edge.','erro');
    return;
  }
  if(!window.isSecureContext && location.protocol !== 'https:' && location.hostname !== 'localhost'){
    mostrarToast('Microfone exige HTTPS (ou localhost).','erro');
    return;
  }

  const input = document.getElementById(campoId);
  if(!input) return;

  // Toggle: segundo toque no mesmo campo encerra
  if(_vozCampoAtivo === campoId && _reconhecimentoVoz){
    try{ _reconhecimentoVoz.stop(); }catch(_){}
    return;
  }

  // Encerra sessão anterior, se houver
  if(_reconhecimentoVoz){
    try{ _reconhecimentoVoz.onend = null; _reconhecimentoVoz.stop(); }catch(_){}
    _reconhecimentoVoz = null;
    document.querySelectorAll('.btn-voz.escutando').forEach(b=>b.classList.remove('escutando'));
  }

  const btn = document.querySelector('.btn-voz[data-campo="'+campoId+'"]');
  const rec = new Ctor();
  rec.lang = 'pt-BR';
  rec.interimResults = false;
  rec.continuous = false;
  rec.maxAlternatives = 1;

  _reconhecimentoVoz = rec;
  _vozCampoAtivo = campoId;
  if(btn) btn.classList.add('escutando');

  rec.onresult = function(ev){
    let texto = '';
    for(let i = ev.resultIndex; i < ev.results.length; i++){
      if(ev.results[i].isFinal) texto += ev.results[i][0].transcript;
    }
    texto = (texto || '').trim();
    if(!texto) return;
    // Na busca (e em geral no microfone): grava sem acento para achar
    // "Timoteo" mesmo se a fala vier como "Timóteo".
    const camposBusca = { buscaRota:1, buscaOficinas:1 };
    if(camposBusca[campoId]) texto = removerAcentos(texto);
    const atual = input.value || '';
    if(atual && !/\s$/.test(atual)) input.value = atual + ' ' + texto;
    else input.value = atual + texto;
    // Dispara listeners existentes (busca, etc.)
    try{ input.dispatchEvent(new Event('input', { bubbles:true })); }catch(_){}
    try{ input.dispatchEvent(new Event('change', { bubbles:true })); }catch(_){}
  };

  rec.onerror = function(ev){
    if(btn) btn.classList.remove('escutando');
    _reconhecimentoVoz = null;
    _vozCampoAtivo = null;
    const err = ev && ev.error;
    if(err === 'not-allowed' || err === 'service-not-allowed'){
      mostrarToast('Permissão de microfone negada. Libere nas configurações do navegador.','erro');
    } else if(err === 'no-speech'){
      mostrarToast('Nenhuma fala detectada. Tente novamente.','erro');
    } else if(err && err !== 'aborted'){
      mostrarToast('Erro na ditação ('+err+').','erro');
    }
  };

  rec.onend = function(){
    if(btn) btn.classList.remove('escutando');
    _reconhecimentoVoz = null;
    _vozCampoAtivo = null;
  };

  try{
    rec.start();
  }catch(e){
    if(btn) btn.classList.remove('escutando');
    _reconhecimentoVoz = null;
    _vozCampoAtivo = null;
    mostrarToast('Não foi possível iniciar o microfone.','erro');
  }
}

/* Service Worker via blob foi DESATIVADO: em vários celulares Android
   (Chrome/WebView) o registro a partir de blob: travava a aba ou o PWA
   na instalação. O app continua funcionando online normalmente.
   Se quiser PWA offline no futuro, use um arquivo sw.js real no mesmo domínio. */
/* Nunca registra Service Worker (causava freeze na instalação em Android).
   Só tenta limpar SW antigo em segundo plano, com timeout curto. */
if('serviceWorker' in navigator){
  try{
    const limpar = navigator.serviceWorker.getRegistrations?.().then(regs=>{
      return Promise.all((regs||[]).map(r=>r.unregister().catch(()=>{})));
    }).catch(()=>{});
    // Não deixa pendência eterna
    Promise.race([limpar, new Promise(r=>setTimeout(r, 1500))]);
  }catch(_){}
}

(function initOrigemLista(){
  const sel = document.getElementById('selOrigemLista');
  if(sel) sel.value = isMobileDevice() ? 'gps' : 'sede';
})();

/* Boot leve: primeiro pinta a UI, depois tarefas secundárias */
try{ carregarModoUI(); }catch(e){ console.warn('modo UI:', e); }
try{ mostrarPagina('inicio'); }catch(e){ console.error('mostrarPagina:', e); }

// Recálculo de distâncias pode ser adiado para não bloquear o 1º frame no celular
setTimeout(()=>{
  try{ recalcularOrdemPorDistancia(); }catch(e){ console.warn(e); }
}, 0);

/* Botão físico/gesto Voltar — registra DEPOIS do primeiro paint */
setTimeout(()=>{
  try{
    history.pushState({ app:'equipecas', pilha:['inicio'] }, '');
    _histBootOk = true;
    window.addEventListener('popstate', aoPressionarVoltarDispositivo);
  }catch(e){
    console.warn('History API indisponível para botão Voltar:', e);
  }
}, 100);


/* ===== Integração Firebase (pós-boot) ===== */
(function bootFirebase(){
  function aplicarStatusUI(status, erro){
    try {
      const el = document.getElementById('statusNuvem');
      if (!el) return;
      if (status === 'online') el.textContent = 'Nuvem: online';
      else if (status === 'offline') el.textContent = 'Nuvem: offline (cache)';
      else if (status === 'erro') el.textContent = 'Nuvem: erro';
      else el.textContent = 'Nuvem: ' + (status || 'desconectado');
    } catch(_){}
  }
  if (window.FirebaseService) {
    FirebaseService.onStatusChange(aplicarStatusUI);
    FirebaseService.init();
    // Listener em tempo real (opcional; se falhar, restauraDaNuvem já cobre)
    try {
      FirebaseService.observarOficinasOficiais(function(lista, excluidas){
        const mudou = aplicarOficinasDaNuvem({ oficinas: lista, excluidas: excluidas });
        if (mudou) {
          salvarEstado();
          recalcularOrdemPorDistancia();
          rerenderizarAposSincronizarNuvem();
        }
      });
    } catch(e) {
      console.warn('Listener Firebase:', e);
    }
    setTimeout(enviarFilaVerificacao, 2000);
    window.addEventListener('online', function(){ setTimeout(enviarFilaVerificacao, 1000); });
  }
})();

/* ---------- Fila de verificação: oficinas cadastradas aqui → coleção `oficinas_pendentes` ---------- */
let _filaVerificacaoEmAndamento = false;

function _idDispositivo(){
  try{
    let id = localStorage.getItem('equipecas_dispositivo_id_v1');
    if(!id){ id = EquipecasCore.gerarId(); localStorage.setItem('equipecas_dispositivo_id_v1', id); }
    return id;
  }catch(_){ return null; }
}

/**
 * Envia (sem senha, sem login) as oficinas criadas neste aparelho que ainda não chegaram à fila do
 * administrador. NÃO envia oficinas antigas/importadas (só as marcadas ao cadastrar) e NUNCA publica
 * no catálogo oficial. Se estiver offline, tenta de novo na próxima abertura/quando voltar a conexão.
 */
function enviarFilaVerificacao(){
  if(_filaVerificacaoEmAndamento || !window.FirebaseService || !FirebaseService.enviarPendente) return Promise.resolve();
  if(FirebaseService.ehAdminLogado && FirebaseService.ehAdminLogado()) return Promise.resolve();   // admin publica direto
  const itens = EquipecasCore.oficinasParaVerificacao(oficinas);
  if(!itens.length) return Promise.resolve();
  _filaVerificacaoEmAndamento = true;
  const dev = _idDispositivo();
  return itens.reduce(function(p, of){
    return p.then(function(){
      return FirebaseService.enviarPendente(EquipecasCore.montarPendenteEnvio(of, { dispositivo: dev }))
        .then(function(r){
          if(r.estado === 'timeout') return;                       // offline/lento: tenta depois, sem gastar tentativa
          oficinas = EquipecasCore.registrarEnvioVerificacao(oficinas, of.idUnico, 'enviada');
        })
        .catch(function(err){
          console.warn('[Verificação] envio falhou:', err && err.message);
          oficinas = EquipecasCore.registrarEnvioVerificacao(oficinas, of.idUnico, 'falhou');
        });
    });
  }, Promise.resolve()).then(function(){ salvarEstado(); _filaVerificacaoEmAndamento = false; },
                             function(){ _filaVerificacaoEmAndamento = false; });
}

/** Publica oficinas locais/pendentes no catálogo oficial (admin). */
function publicarSelecionadasNoFirebase(){
  if(!window.AdminService){ mostrarToast('AdminService indisponível.','erro'); return; }
  const aux0 = _auxLocal();
  const prep0 = EquipecasCore.prepararPublicacao(oficinas, aux0.pendentes);
  if(!prep0.ops.length){
    mostrarToast('Nenhuma oficina local/pendente para publicar.','erro');
    return;
  }
  const nUp = prep0.ops.filter(function(o){ return o._operacao === 'atualizar'; }).length;
  if(!confirm('Publicar no catálogo OFICIAL (visível a todos os motoristas)?\n\n' +
    (prep0.ops.length - nUp) + ' oficina(s) nova(s) e ' + nUp + ' alteração(ões) de oficina oficial.\n\n' +
    'Mesclagem: oficinas que JÁ EXISTEM no Firebase são ignoradas (sem duplicar, sem sobrescrever) e nada é apagado.')) return;
  exigirSenhaAdmin(function(){
    // opIds de pendências legadas são gravados ANTES do envio
    const prep = EquipecasCore.prepararPublicacao(oficinas, _auxLocal().pendentes);
    LocalStorageService.salvarPendentes(prep.pendentes);
    mostrarToast('Publicando no Firebase...','');
    let ultimoPct = -1;
    AdminService.publicarComSenha(null, prep.ops, { onProgress: function(feitas, total){
      const pct = Math.floor(feitas * 100 / total);
      if(pct >= ultimoPct + 25){ ultimoPct = pct; mostrarToast('Publicando... ' + pct + '%',''); }
    }})
      .then(function(res){
        const r = EquipecasCore.aplicarResultadoPublicacao(_estadoAtual(), _auxLocal().pendentes, res);
        _aplicarEstado(r.estado);
        LocalStorageService.salvarPendentes(r.pendentes);   // só remove pendências cujo opId foi aceito
        salvarEstado();
        _resumoPub = { res: res };
        if(r.conflitos.length) abrirModalConflitos(r.conflitos);
        // VERIFICAÇÃO: relê o catálogo direto do servidor para provar o que foi gravado
        return FirebaseService.carregarCatalogo().then(function(cat){
          aplicarOficinasDaNuvem({ oficinas: cat.oficinas, excluidas: cat.excluidas }); salvarEstado();
          let fim = (res.erros ? '⚠ Publicação concluída COM ERROS.' : '✓ Publicação concluída.') + '\n\n' +
            'Adicionadas: ' + (res.adicionadas || 0) + '\n' +
            'Ignoradas (já existiam / parecidas): ' + (res.ignoradas || 0) + '\n' +
            (res.atualizadas ? 'Atualizadas: ' + res.atualizadas + '\n' : '') +
            (res.conflitos ? 'Conflitos de edição (nada sobrescrito): ' + res.conflitos + '\n' : '') +
            'Erros: ' + (res.erros || 0) + '\n\n' +
            'Verificação: o catálogo oficial agora tem ' + cat.oficinas.length + ' oficina(s).';
          if(res.erros && res.detalheErros && res.detalheErros[0]){
            fim += '\n\nPrimeiro erro: ' + explicarErroFirebase({ code: res.detalheErros[0].codigo, message: res.detalheErros[0].mensagem });
          }
          registrarUltimaPublicacao(fim.replace(/\n+/g,' '));
          alert(fim);
          mostrarToast(res.erros ? '⚠ Publicação com erros' : 'Publicação concluída', res.erros ? 'erro' : 'sucesso');
        });
      })
      .then(function(){
        recalcularOrdemPorDistancia();
        rerenderizarAposSincronizarNuvem();
      })
      .catch(function(err){
        if(err && err.code === 'cancelado'){ mostrarToast('Publicação cancelada (sem login do administrador).','erro'); return; }
        console.error('Publicação falhou:', err);
        const t = explicarErroFirebase(err);
        registrarUltimaPublicacao('FALHOU: ' + t.replace(/\n+/g,' '));
        alert('✗ A publicação NÃO foi concluída.\n\n' + t + '\n\nNada foi apagado deste aparelho. Use “Testar conexão” para diagnosticar.');
      });
  });
}


/* ---------- Oficinas salvas em outros dispositivos para verificação (admin) ---------- */
let _pendentesVerificacao = [];

function abrirPendentesVerificacao(){
  exigirSenhaAdmin(function(){
    document.getElementById('modalPendentes').classList.remove('oculto');
    carregarPendentesVerificacao();
  });
}
function fecharPendentesVerificacao(){
  document.getElementById('modalPendentes').classList.add('oculto');
}

function carregarPendentesVerificacao(){
  const box = document.getElementById('listaPendentes');
  box.innerHTML = '<div class="legenda">Carregando...</div>';
  AdminService.listarPendentesAdmin()
    .then(function(lista){ _pendentesVerificacao = lista; renderPendentesVerificacao(); })
    .catch(function(err){
      if(err && err.code === 'cancelado'){ fecharPendentesVerificacao(); return; }
      box.innerHTML = '<div class="legenda" style="color:var(--perigo);">Não foi possível carregar a fila.</div>';
      alert('✗ Não foi possível carregar as oficinas para verificação.\n\n' + explicarErroFirebase(err));
    });
}

function renderPendentesVerificacao(){
  const box = document.getElementById('listaPendentes');
  const cnt = document.getElementById('contadorPendentes');
  if(cnt) cnt.textContent = _pendentesVerificacao.length ? _pendentesVerificacao.length + ' aguardando verificação' : '';
  if(!_pendentesVerificacao.length){
    box.innerHTML = '<div class="legenda">Nenhuma oficina aguardando verificação.</div>';
    return;
  }
  box.innerHTML = '';
  _pendentesVerificacao.forEach(function(p, i){
    const quando = p.enviadoEm && p.enviadoEm.toDate ? p.enviadoEm.toDate().toLocaleString('pt-BR') : '';
    const coords = (p.lat != null && p.lng != null) ? (Number(p.lat).toFixed(5) + ', ' + Number(p.lng).toFixed(5)) : 'sem coordenadas';
    const linhas = [
      ['Endereço', [p.endereco, p.cidade, p.estado].filter(Boolean).join(' — ')],
      ['Telefone', p.telefone], ['Coordenadas', coords],
      ['Link do mapa', p.mapsLink], ['Marcada como verificada', p.verificada ? 'Sim' : 'Não'],
      ['Dispositivo', p.dispositivo ? String(p.dispositivo).slice(0,8) : ''], ['Enviada em', quando]
    ].filter(function(l){ return l[1]; }).map(function(l){
      return '<div class="linha-pend"><span>' + escapeHtml(l[0]) + '</span><b>' + escapeHtml(String(l[1])) + '</b></div>';
    }).join('');
    const card = document.createElement('div');
    card.className = 'card-conflito';
    card.innerHTML =
      '<div style="font-weight:700;font-size:16px;margin-bottom:6px;">' + escapeHtml(p.nome || '(sem nome)') + '</div>' + linhas +
      '<div class="linha-btns" style="margin-top:10px;">' +
        '<button class="btn pequeno" onclick="verPendenteNoMapa(' + i + ')">Ver no mapa</button>' +
        '<button class="btn pequeno sucesso" onclick="aprovarPendenteUI(' + i + ')">Adicionar esta oficina</button>' +
        '<button class="btn pequeno perigo" onclick="descartarPendenteUI(' + i + ')">Descartar</button>' +
      '</div>';
    box.appendChild(card);
  });
}

function verPendenteNoMapa(i){
  const p = _pendentesVerificacao[i]; if(!p) return;
  const url = gerarLinkMapaOficina(p);          // mesmo gerador do botão de mapa das oficinas
  if(!url){ mostrarToast('Esta oficina não tem localização (coordenadas, link ou endereço).','erro'); return; }
  window.open(url, '_blank');
}

/** Aprovação INDIVIDUAL. Falha na publicação nunca tira a oficina da fila. */
function aprovarPendenteUI(i, marcarSimilar){
  const p = _pendentesVerificacao[i]; if(!p) return;
  if(!marcarSimilar && !confirm('Adicionar "' + (p.nome || '') + '" ao catálogo OFICIAL (todos os motoristas)?\n\nConfira antes a localização no mapa.')) return;
  AdminService.aprovarPendenteAdmin(p.id, { marcarSimilarComoCadastrada: !!marcarSimilar })
    .then(function(r){
      if(r.resultado === 'adicionada'){
        mostrarToast('Oficina adicionada ao catálogo oficial.','sucesso');
        _pendentesVerificacao.splice(i,1); renderPendentesVerificacao();
        return restaurarDaNuvem().then(function(){ recalcularOrdemPorDistancia(); rerenderizarAposSincronizarNuvem(); });
      }
      if(r.resultado === 'ja_cadastrada' || r.resultado === 'ja_processada'){
        alert('Esta oficina já está cadastrada no banco oficial. Nada foi duplicado; a pendência foi tirada da fila.');
        _pendentesVerificacao.splice(i,1); renderPendentesVerificacao(); return;
      }
      if(r.resultado === 'similar'){
        if(confirm('Já existe uma oficina PARECIDA no catálogo oficial (' + (r.tipo === 'telefone_similar' ? 'mesmo telefone' : 'mesmo nome/endereço') + ').\n\nNão foi adicionada para evitar duplicação.\n\nMarcar esta pendência como "já cadastrada" e tirá-la da fila?')){
          aprovarPendenteUI(i, true);
        }
        return;
      }
      if(r.resultado === 'conflito'){
        alert('Não foi possível adicionar: ' + (r.detalhe && r.detalhe.tipo === 'oficialmente_excluida' ? 'esta oficina foi EXCLUÍDA oficialmente antes.' : 'conflito no catálogo.') + '\n\nA oficina continua na fila.');
        return;
      }
      alert('✗ A oficina NÃO foi adicionada e continua na fila.\n\n' + explicarErroFirebase({ code: r.erro && r.erro.codigo, message: r.erro && r.erro.mensagem }));
    })
    .catch(function(err){
      if(err && err.code === 'cancelado') return;
      alert('✗ A oficina NÃO foi adicionada e continua na fila.\n\n' + explicarErroFirebase(err));
    });
}

function descartarPendenteUI(i){
  const p = _pendentesVerificacao[i]; if(!p) return;
  if(!confirm('Descartar "' + (p.nome || '') + '"? Ela sai da fila e NÃO entra no catálogo oficial.')) return;
  AdminService.descartarPendenteAdmin(p.id)
    .then(function(){ _pendentesVerificacao.splice(i,1); renderPendentesVerificacao(); mostrarToast('Pendência descartada.','sucesso'); })
    .catch(function(err){ if(err && err.code === 'cancelado') return; alert('✗ Não foi possível descartar.\n\n' + explicarErroFirebase(err)); });
}

function sairDoAdminFirebase(){
  AdminService.sairAdmin().then(function(){ mostrarToast('Você saiu da conta de administrador neste aparelho.','sucesso'); });
}

/* ---------- Conflitos de edição concorrente (revisão consciente) ---------- */
let _conflitosAbertos = [];
let _resumoPub = null;

/** Conflitos locais detectáveis sem publicar: pendência cuja versão-base ≠ versão atual do servidor. */
function revisarConflitosLocais(){
  const lista = [];
  const pend = _auxLocal().pendentes;
  Object.keys(pend).forEach(function(u){
    const atual = _catalogoNuvem.get(u);
    const p = pend[u];
    if(!atual){ return; }
    const versaoAtual = Number.isFinite(atual.versao) ? atual.versao : 0;
    if(p.versaoBase === versaoAtual) return;
    lista.push({
      tipo: (p.versaoBase === null || p.versaoBase === undefined) ? 'versao_base_ausente' : 'versao_divergente',
      id: u, versaoBase: p.versaoBase === undefined ? null : p.versaoBase, versaoAtual: versaoAtual,
      atual: EquipecasCore.extrairCampos(atual), pendente: EquipecasCore.extrairCampos(Object.assign({}, atual, EquipecasCore.camposDoPendente(p))),
      base: p.base || null
    });
  });
  if(!lista.length){ mostrarToast(_catalogoNuvem.size ? 'Nenhum conflito de edição.' : 'Sincronize com o Firebase primeiro.', ''); return; }
  abrirModalConflitos(lista);
}

function abrirModalConflitos(lista){
  _conflitosAbertos = lista || [];
  const box = document.getElementById('listaConflitos');
  box.innerHTML = '';
  _conflitosAbertos.forEach(function(c, i){
    const of = oficinas.find(function(o){ return o.uuid === c.id; });
    const pend = _auxLocal().pendentes[c.id] || {};
    const atual = c.atual || {}; const meu = c.pendente || EquipecasCore.camposDoPendente(pend);
    const base = c.base || pend.base || null;
    const campos = EquipecasCore.CAMPOS_EDITAVEIS.filter(function(k){
      return JSON.stringify(atual[k] == null ? null : atual[k]) !== JSON.stringify(meu[k] == null ? null : meu[k]) ||
             (base && JSON.stringify(base[k] == null ? null : base[k]) !== JSON.stringify(atual[k] == null ? null : atual[k]));
    });
    const motivo = c.tipo === 'oficial_nao_encontrada' ? 'Esta oficina não existe mais no catálogo oficial.'
      : c.tipo === 'oficialmente_excluida' ? 'Esta oficina foi excluída oficialmente.'
      : c.tipo === 'versao_base_ausente' ? 'Alteração criada antes do controle de versão: confira os dados atuais antes de reaplicar.'
      : 'Esta oficina foi modificada por outro dispositivo (versão ' + c.versaoBase + ' → ' + c.versaoAtual + ').';
    const fmt = function(v){ return v == null || v === '' ? '—' : (typeof v === 'boolean' ? (v ? 'Sim' : 'Não') : escapeHtml(String(v))); };
    const outro = c.camposAlteradosPorOutro || [];
    const linhas = campos.map(function(k){
      return '<tr><td>' + escapeHtml(EquipecasCore.ROTULOS_CAMPOS[k] || k) + (outro.indexOf(k) >= 0 ? ' ⚠' : '') + '</td>' +
        '<td>' + fmt(base ? base[k] : null) + '</td><td>' + fmt(atual[k]) + '</td><td>' + fmt(meu[k]) + '</td></tr>';
    }).join('');
    const card = document.createElement('div');
    card.className = 'card-conflito';
    card.innerHTML =
      '<div style="font-weight:600;">' + escapeHtml((of && of.nome) || meu.nome || c.id) + '</div>' +
      '<div class="legenda" style="margin:4px 0 8px;">' + motivo + '</div>' +
      (linhas ? '<div class="tabela-conflito"><table><thead><tr><th>Campo</th><th>Original</th><th>Atual (servidor)</th><th>Minha alteração</th></tr></thead><tbody>' + linhas + '</tbody></table></div>' : '') +
      '<div class="linha-btns">' +
        (c.tipo === 'versao_divergente' || c.tipo === 'versao_base_ausente'
          ? '<button class="btn pequeno sucesso" onclick="resolverConflitoUI(' + i + ',\'manter_minha\')">Manter minha alteração sobre a versão atual</button>' : '') +
        '<button class="btn pequeno perigo" onclick="resolverConflitoUI(' + i + ',\'descartar_minha\')">Descartar minha alteração</button>' +
      '</div>';
    box.appendChild(card);
  });
  document.getElementById('modalConflitos').classList.remove('oculto');
}

function fecharModalConflitos(){
  document.getElementById('modalConflitos').classList.add('oculto');
}

/** Decisão explícita do administrador. "Manter" só re-baseia a pendência; a publicação continua manual. */
function resolverConflitoUI(i, acao){
  const c = _conflitosAbertos[i]; if(!c) return;
  const atualCloud = _catalogoNuvem.get(c.id) || null;
  const atualRef = c.atual ? Object.assign({}, c.atual, { versao: c.versaoAtual }) : atualCloud;
  if(acao === 'descartar_minha' && !confirm('Descartar definitivamente a alteração pendente desta oficina?')) return;
  const r = EquipecasCore.resolverConflito(_auxLocal().pendentes, c.id, acao, atualRef);
  if(!r.ok){ mostrarToast('Não foi possível resolver: ' + r.erro, 'erro'); return; }
  LocalStorageService.salvarPendentes(r.pendentes);
  if(acao === 'descartar_minha'){
    // volta a exibir a versão oficial atual
    restaurarDaNuvem().then(function(){ rerenderizarAposSincronizarNuvem(); });
  } else {
    aplicarOficinasDaNuvem({ oficinas: Array.from(_catalogoNuvem.values()) }); salvarEstado();
  }
  _conflitosAbertos.splice(i, 1);
  mostrarToast(acao === 'manter_minha' ? 'Alteração mantida: publique novamente para aplicá-la.' : 'Alteração descartada.', 'sucesso');
  if(_conflitosAbertos.length) abrirModalConflitos(_conflitosAbertos); else fecharModalConflitos();
}

/** Exclusão oficial (admin autenticado + regras do Firestore). */
function excluirOficinaOficialmente(id){
  const of = oficinas.find(function(o){ return o.id === id || o.uuid === id || o.oficialId === id; });
  if (!of) return;
  if (!confirm('Excluir DEFINITIVAMENTE "' + (of.nome||'') + '" do catálogo oficial de todos os dispositivos?\n\nRotas já salvas neste aparelho manterão o snapshot da parada.')) return;
  exigirSenhaAdmin(function(senha){
    const alvo = of.uuid || of.oficialId || of.id;
    AdminService.excluirOficialComSenha(senha, alvo)
      .then(function(){
        const aux = _auxLocal();
        const r = EquipecasCore.aplicarExclusaoOficial(_estadoAtual(), aux.pendentes, aux.exclusoesLocais, alvo);
        _aplicarEstado(r.estado);
        LocalStorageService.salvarPendentes(r.pendentes);
        LocalStorageService.salvarExclusoes(r.exclusoesLocais);
        salvarEstado();
        recalcularOrdemPorDistancia();
        renderListaOficinas(false);
        atualizarLauncher();
        mostrarToast('Oficina excluída do catálogo oficial. Rotas preservadas.','sucesso');
      })
      .catch(function(err){
        mostrarToast('⚠ Exclusão oficial falhou: ' + ((err && err.message) || err), 'erro');
      });
  });
}
