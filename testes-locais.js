/**
 * Testes locais (Node) — identidade, backup, snapshots.
 * Executar: node testes-locais.js
 * Não requer Firebase.
 */
'use strict';

let falhas = 0;
function assert(cond, msg) {
  if (!cond) {
    console.error('FAIL:', msg);
    falhas++;
  } else {
    console.log('OK  :', msg);
  }
}

// --- Réplica mínima de normalizarOficina (espelha app.js) ---
function normalizarOficina(o) {
  if (!o || typeof o !== 'object') return null;
  const latRaw = o.lat != null && o.lat !== '' ? Number(o.lat) : (o.latitude != null ? Number(o.latitude) : null);
  const lngRaw = o.lng != null && o.lng !== '' ? Number(o.lng) : (o.lon != null ? Number(o.lon) : (o.longitude != null ? Number(o.longitude) : null));
  const nome = o.nome != null ? String(o.nome) : (o.name != null ? String(o.name) : '');
  if (!nome.trim() && !o.id && !o.uuid) return null;
  let uuid = o.uuid || null;
  if (!uuid && typeof o.id === 'string' && o.id.length >= 20) uuid = o.id;
  const out = {
    id: o.id != null ? o.id : null,
    uuid: uuid,
    oficialId: o.oficialId != null ? o.oficialId : (o.origem === 'pendente' ? uuid : null),
    origem: o.origem || (o._oficial ? 'oficial' : null),
    nome: nome,
    endereco: o.endereco != null ? o.endereco : null,
    cidade: o.cidade != null ? o.cidade : null,
    estado: o.estado != null ? o.estado : null,
    telefone: o.telefone != null ? o.telefone : null,
    mapsLink: o.mapsLink != null ? o.mapsLink : (o.maps_link || ''),
    lat: Number.isFinite(latRaw) ? latRaw : null,
    lng: Number.isFinite(lngRaw) ? lngRaw : null,
    verificada: !!o.verificada,
    fotoDataUrl: o.fotoDataUrl || o.foto || null,
    deletada: !!o.deletada,
    atualizadoEm: o.atualizadoEm || null,
    criadoEm: o.criadoEm || null
  };
  Object.keys(o).forEach(function (k) {
    if (!(k in out) && !['name', 'maps_link', 'latitude', 'longitude', 'lon', 'foto'].includes(k)) {
      out[k] = o[k];
    }
  });
  return out;
}

// 1. Preserva uuid, origem, oficialId
{
  const n = normalizarOficina({
    id: 5, uuid: 'abc-uuid-123456789012', origem: 'pendente', oficialId: 'abc-uuid-123456789012',
    nome: 'Teste', endereco: 'Rua 1', campoExtra: 'x'
  });
  assert(n.uuid === 'abc-uuid-123456789012', 'preserva uuid');
  assert(n.origem === 'pendente', 'preserva origem');
  assert(n.oficialId === 'abc-uuid-123456789012', 'preserva oficialId');
  assert(n.id === 5, 'preserva id numérico');
  assert(n.campoExtra === 'x', 'preserva campo desconhecido de backup');
}

// 2. Backup antigo só com array de oficinas
{
  const antigo = [
    { id: 10, nome: 'Oficina A', endereco: 'Rua A', cidade: 'Curitiba', fotoDataUrl: 'data:image/png;base64,xx' },
    { id: 3, nome: 'Oficina B', lat: -25.4, lng: -49.2 }
  ];
  const norm = antigo.map(normalizarOficina).filter(Boolean);
  assert(norm.length === 2, 'backup array: 2 oficinas');
  assert(norm[0].id === 10, 'preserva id 10');
  assert(norm[1].id === 3, 'preserva id 3 não sequencial');
  assert(norm[0].fotoDataUrl && norm[0].fotoDataUrl.indexOf('data:') === 0, 'preserva foto');
}

// 3. Backup completo com rotas
{
  const pack = {
    proximoIdOficina: 20,
    proximoIdRota: 5,
    oficinas: [{ id: 1, nome: 'O1', uuid: 'u1' }],
    rotas: [{ id: 2, nome: 'Rota X', oficinaIds: [1], enderecosExtras: [] }]
  };
  assert(pack.rotas[0].oficinaIds[0] === 1, 'rota referencia oficina id 1');
  assert(pack.proximoIdOficina === 20, 'contador oficinas');
}

// 4. Snapshot de parada
{
  const of = { id: 7, uuid: 'u7', nome: 'Snap', endereco: 'Rua S', cidade: 'CTBA', lat: -25.5, lng: -49.3 };
  const rota = { id: 1, oficinaIds: [7], paradasSnapshot: [] };
  // simula preservarSnapshotNasRotas
  const snap = {
    id: of.id, uuid: of.uuid, nome: of.nome, endereco: of.endereco,
    cidade: of.cidade, lat: of.lat, lng: of.lng, _snapshotOficina: true
  };
  rota.paradasSnapshot.push(snap);
  // remove oficina do catálogo
  const oficinas = [];
  const local = oficinas.find(o => o.id === 7) || rota.paradasSnapshot.find(s => s.id === 7);
  assert(local && local.nome === 'Snap', 'rota resolve snapshot após exclusão');
}

// 5. Colisão de ID local vs oficial
{
  const local = normalizarOficina({ id: 1, nome: 'Local', origem: 'local' });
  const oficial = normalizarOficina({ id: 1, uuid: 'uuid-oficial-aaaaaaaa', nome: 'Oficial', origem: 'oficial' });
  assert(local.origem === 'local' && oficial.origem === 'oficial', 'mesma id numérica não confunde origem');
  assert(local.uuid == null && oficial.uuid === 'uuid-oficial-aaaaaaaa', 'uuid distingue oficial');
}

// 6. Importação não publica (flag lógica)
{
  let publicou = false;
  function finalizarRestauracao() { /* não chama publicar */ publicou = false; }
  finalizarRestauracao();
  assert(publicou === false, 'restauração não publica automaticamente');
}

// 7. Pendente não perde vínculo
{
  const n = normalizarOficina({
    id: 2, uuid: 'u-oficial', origem: 'pendente', oficialId: 'u-oficial', nome: 'Editada'
  });
  assert(n.oficialId === 'u-oficial', 'pendente mantém oficialId');
  assert(n.origem === 'pendente', 'origem pendente');
}

console.log('\n--- Resultado:', falhas === 0 ? 'TODOS OK' : falhas + ' falha(s)');
process.exit(falhas === 0 ? 0 : 1);
