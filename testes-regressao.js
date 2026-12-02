/** Regressão: funcionalidades existentes continuam funcionando (app.js REAL em vm, DOM/Firebase falsos). */
'use strict';
const { assert, criarSuite, FakeStorage } = require('./test-helpers');
const { criarAmbiente, esperar } = require('./testes-app-integracao');

(async () => {
  const { t, finalizar } = criarSuite('REGRESSÃO (app.js real)');
  const storage = new FakeStorage();
  storage.setItem('motorista_expedicao_dados_v1', JSON.stringify({ proximoIdOficina: 4, proximoIdRota: 1, rotas: [], oficinas: [
    { id: 1, nome: 'A', lat: -25.50, lng: -49.30, origem: 'local' }, { id: 2, nome: 'B', lat: -25.40, lng: -49.20, origem: 'local' }, { id: 3, nome: 'C', lat: -25.45, lng: -49.25, origem: 'local', fotoDataUrl: 'data:f' }] }));
  const A = criarAmbiente(storage, { lista: [] }); await esperar();

  await t('R1 criação de oficina local (sem login, sem Firebase): salva, ID novo, origem local, nunca chama publicação', () => {
    A.ev('oficinaFormAtualId = null'); A.el('ofNome').value = 'Nova Oficina'; A.el('ofEndereco').value = 'Rua N'; A.el('ofCidade').value = 'Curitiba'; A.el('ofMapsLink').value = ''; A.el('ofVerificada').checked = true;
    A.ev('salvarOficina()');
    const o = A.ev('oficinas').find((x) => x.nome === 'Nova Oficina'); assert.strictEqual(o.id, 4); assert.strictEqual(o.origem, 'local'); assert.strictEqual(o.verificada, true);
    assert.strictEqual(A.chamadas.publicar, 0); assert.ok(JSON.parse(storage.getItem('motorista_expedicao_dados_v1')).oficinas.some((x) => x.nome === 'Nova Oficina'));
  });
  await t('R2 edição de oficina local mantém ID e não cria pendência', () => {
    A.ev('oficinaFormAtualId = 4'); A.el('ofNome').value = 'Nova Oficina v2'; A.ev('salvarOficina()');
    assert.strictEqual(A.ev('oficinas').find((x) => x.id === 4).nome, 'Nova Oficina v2'); assert.strictEqual(storage.getItem('equipecas_alteracoes_pendentes_v1'), null);
  });
  await t('R3 múltiplas rotas independentes + seleção/remoção de paradas', () => {
    A.ev('criarRota()'); A.ev('criarRota()');
    assert.strictEqual(A.ev('rotas').length, 2); const [r1, r2] = A.ev('rotas');
    A.ev('rotaAtualId = ' + r1.id); A.ev('alternarSelecao(1)'); A.ev('alternarSelecao(3)'); A.ev('alternarSelecao(1)');
    A.ev('rotaAtualId = ' + r2.id); A.ev('alternarSelecao(2)');
    assert.strictEqual(JSON.stringify(A.ev('rotas').map((r) => r.oficinaIds)), '[[3],[2]]');
  });
  await t('R4 exclusão local de oficina local → lixeira; rota mantém referência e snapshot; obterLocaisRota resolve', () => {
    A.ev('excluirOficinaDireto(3, "C")');
    const r = A.ev('rotas')[0]; assert.deepStrictEqual(r.oficinaIds, [3]);
    const locais = A.ev('obterLocaisRota(rotas[0])'); assert.strictEqual(locais[0].nome, 'C'); assert.strictEqual(locais[0]._snapshot, true);
    A.ev('_restaurarLocal([3])'); assert.strictEqual(A.ev('obterLocaisRota(rotas[0])')[0]._snapshot, undefined);
  });
  await t('R5 ordenação por distância / otimização (NN, 2-opt) e cálculo de distância', () => {
    const pts = [{ lat: -25.5, lng: -49.3 }, { lat: -25.4, lng: -49.2 }, { lat: -25.45, lng: -49.25 }];
    const o = A.ev('otimizarHaversine(' + JSON.stringify(pts) + ', "2opt", {lat:-25.51, lon:-49.31})');
    assert.deepStrictEqual(Array.from(o.ordem), [0, 2, 1]); assert.ok(A.ev('distanciaTotal(' + JSON.stringify(pts) + ', [0,2,1])') > 0);
    assert.ok(Math.abs(A.ev('haversine({lat:0,lng:0},{lat:0,lng:1})') - 111.19) < 0.5);
  });
  await t('R6 links Google Maps / WhatsApp / extração de coordenadas', () => {
    const url = A.ev('gerarLinkRota([{lat:1,lng:2},{lat:3,lng:4}], {lat:9,lon:8}, "driving", "normal")');
    assert.strictEqual(url, 'https://www.google.com/maps/dir/?api=1&destination=3,4&travelmode=driving&origin=9,8&waypoints=1,2');
    assert.ok(A.ev('gerarLinkRota([{lat:1,lng:2},{lat:3,lng:4}], null, "driving", "whatsapp")').includes('origin=Current+Location'));
    let aberto = null; A.ctx.open = (u) => { aberto = u; }; A.ev('rotas[0]._mapsUrlWhatsApp = "https://m/x"; rotaAtualId = rotas[0].id; enviarWhatsApp()');
    assert.ok(aberto.startsWith('https://wa.me/?text=') && decodeURIComponent(aberto).includes('https://m/x'));
    assert.deepStrictEqual(JSON.parse(JSON.stringify(A.ev('extrairCoordsTexto("https://www.google.com/maps/@-25.4284,-49.2733,15z")'))), { lat: -25.4284, lng: -49.2733 });
  });
  await t('R7 fotos locais: sobrevivem a recarga e a sincronização (oficial com foto local)', async () => {
    const st = new FakeStorage(); const U = 'uuid-oficial-0000000009';
    st.setItem('motorista_expedicao_dados_v1', JSON.stringify({ proximoIdOficina: 2, proximoIdRota: 1, rotas: [], oficinas: [{ id: 1, uuid: U, nome: 'Of', origem: 'oficial', fotoDataUrl: 'data:minha-foto' }] }));
    const B = criarAmbiente(st, { lista: [{ id: 1, uuid: U, nome: 'Of', versao: 1 }] }); await esperar();
    assert.strictEqual(B.ev('oficinas')[0].fotoDataUrl, 'data:minha-foto');
  });
  await t('R8 experiência sem login e sem Firebase configurado: app inicia e funciona offline', async () => {
    const st = new FakeStorage(); const B = criarAmbiente(st, { lista: [] });
    B.ctx.FirebaseService.carregarOficinasOficiais = async () => { throw new Error('offline'); }; await esperar();
    B.ev('oficinaFormAtualId = null'); B.el('ofNome').value = 'Offline'; B.ev('salvarOficina()');
    assert.strictEqual(B.ev('oficinas').length, 1);
  });
  await t('R9 modo UI e uso Mapbox continuam persistindo (LocalStorageService)', () => {
    const svc = A.ctx.LocalStorageService; svc.salvarModoUI('desktop'); assert.strictEqual(svc.carregarModoUI(), 'desktop');
    svc.salvarUsosMapbox({ total: 3, porMes: {}, ultimoUso: null }); assert.strictEqual(svc.lerUsosMapbox().total, 3);
  });
  await t('R10 cadastro/sync de oficial: UI não quebra com ID UUID em lista (renderListaOficinas)', async () => {
    const U = 'uuid-oficial-0000000009x';
    const B = criarAmbiente(new FakeStorage(), { lista: [{ id: U, uuid: U, nome: 'Só UUID', versao: 0 }] }); await esperar();
    assert.doesNotThrow(() => B.ev('renderListaOficinas(false)')); assert.strictEqual(B.ev('oficinas')[0].id, U);
  });

  finalizar(); setTimeout(() => process.exit(process.exitCode || 0), 50);
})();
