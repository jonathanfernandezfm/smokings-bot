import './entorno.js';
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { GuildMember } from 'discord.js';
import type { Actividad, TipoActividad } from '../tipos.js';
import {
  borrarSplit,
  cederTurno,
  crearActividad,
  esperando,
  estaLlena,
  estaEnCola,
  estaEnFill,
  plazasOcupadas,
  promocionarCola,
  puestoDe,
  registrarSplit,
  refrescarEstado,
  salir,
  siguienteParaHueco,
  titulares,
  totalSplits,
  unirse,
} from '../core/actividad.js';
import { debeEsperarTurno, esInvitadoExterno } from '../core/permisos.js';
import { config } from '../config.js';
import { embedResumen, renderMensajePrincipal, renderPanel } from '../core/render.js';
import { puestosDesdeTexto } from '../tiposActividad.js';

const TIPO: TipoActividad = {
  id: 'prueba',
  nombre: 'Prueba',
  titulo: '//PRUEBA//',
  emoji: '🧪',
  descripcion: 'Actividad de prueba.',
  etiquetas: { hora: 'HORA', lugar: 'LUGAR', build: 'BUILD', montura: 'MONTURA', info: 'Inf' },
  infoAbajo: false,
  pingInvitadoInicial: false,
  campos: { hora: '20:00UTC', lugar: 'BRECILIEN', build: 'T8', montura: 'CABALLO T6', info: '' },
  puestos: [
    { id: 'caller', nombre: 'CALLER', emoji: '👑', cupo: 1 },
    { id: 'dps', nombre: 'DPS', emoji: '🗡️', cupo: 2 },
  ],
};

function nueva(): Actividad {
  const a = crearActividad({ tipo: TIPO, guildId: 'g', canalId: 'c', liderId: 'lider' });
  a.hiloId = 'hilo';
  return a;
}

describe('apuntarse', () => {
  let a: Actividad;
  beforeEach(() => {
    a = nueva();
  });

  it('ocupa un puesto libre', () => {
    const r = unirse(a, 'u1', 'dps');
    assert.equal(r.ok, true);
    assert.equal(plazasOcupadas(a), 1);
    assert.equal(puestoDe(a, 'u1')?.id, 'dps');
  });

  it('cambia de puesto sin duplicarse', () => {
    unirse(a, 'u1', 'dps');
    unirse(a, 'u1', 'caller');
    assert.equal(plazasOcupadas(a), 1);
    assert.equal(puestoDe(a, 'u1')?.id, 'caller');
  });

  it('rechaza apuntarse dos veces al mismo puesto', () => {
    unirse(a, 'u1', 'dps');
    const r = unirse(a, 'u1', 'dps');
    assert.equal(r.ok, false);
  });

  it('un puesto completo manda a la COLA, no a FILL', () => {
    unirse(a, 'u1', 'dps');
    unirse(a, 'u2', 'dps');

    const r = unirse(a, 'u3', 'dps');
    assert.equal(r.ok, true);
    assert.equal(r.ok && r.tipo, 'cola');
    assert.deepEqual(a.fill, []);
    assert.deepEqual(
      a.cola.map((e) => [e.usuarioId, e.puestoId]),
      [['u3', 'dps']],
    );
  });

  it('rechaza repetir la misma cola pero permite cambiar de puesto esperado', () => {
    unirse(a, 'u1', 'caller');
    unirse(a, 'u2', 'dps');
    unirse(a, 'u3', 'dps');

    unirse(a, 'u4', 'dps');
    assert.equal(unirse(a, 'u4', 'dps').ok, false);

    unirse(a, 'u4', 'caller');
    assert.deepEqual(
      a.cola.map((e) => [e.usuarioId, e.puestoId]),
      [['u4', 'caller']],
    );
  });

  it('FILL admite gente aunque queden puestos libres, y sin límite', () => {
    for (const u of ['u1', 'u2', 'u3', 'u4', 'u5']) unirse(a, u, 'fill');
    assert.deepEqual(a.fill, ['u1', 'u2', 'u3', 'u4', 'u5']);
    assert.equal(estaLlena(a), true);
    assert.equal(plazasOcupadas(a), 0);
  });

  it('manda a la COLA si FILL ya reserva la última plaza libre', () => {
    unirse(a, 'u1', 'caller');
    unirse(a, 'u2', 'dps');
    unirse(a, 'u3', 'fill');

    const r = unirse(a, 'u4', 'dps');

    assert.equal(r.ok && r.tipo, 'cola');
    assert.equal(puestoDe(a, 'u4'), undefined);
    assert.deepEqual(a.cola.map((e) => e.usuarioId), ['u4']);
  });

  it('la COLA no tiene límite', () => {
    unirse(a, 'u1', 'caller');
    for (const u of ['u2', 'u3', 'u4', 'u5', 'u6']) unirse(a, u, 'caller');
    assert.equal(a.cola.length, 5);
  });

  it('al pasar de FILL a un puesto, sale de FILL', () => {
    unirse(a, 'u1', 'fill');
    unirse(a, 'u1', 'caller');
    assert.deepEqual(a.fill, []);
    assert.equal(puestoDe(a, 'u1')?.id, 'caller');
  });

  it('salir limpia FILL y COLA además del puesto', () => {
    unirse(a, 'u1', 'caller');
    unirse(a, 'u2', 'caller');
    unirse(a, 'u3', 'fill');

    assert.equal(salir(a, 'u2').origen, 'COLA');
    assert.equal(salir(a, 'u3').origen, 'FILL');
    assert.deepEqual(a.cola, []);
    assert.deepEqual(a.fill, []);
  });
});

describe('FILL y COLA son cosas distintas', () => {
  it('FILL reserva plaza y llena la party sin contar como titular', () => {
    const a = nueva();
    unirse(a, 'u1', 'caller');
    unirse(a, 'u2', 'dps');
    unirse(a, 'u3', 'fill');

    assert.deepEqual(titulares(a), ['u1', 'u2']);
    assert.equal(estaLlena(a), true);
    assert.equal(plazasOcupadas(a), 2);
  });

  it('no ofrece a la COLA un hueco reservado por FILL', () => {
    const a = nueva();
    unirse(a, 'u1', 'caller');
    unirse(a, 'u2', 'dps');
    unirse(a, 'u3', 'dps');
    unirse(a, 'u4', 'caller'); // caller lleno -> COLA de caller
    unirse(a, 'u5', 'fill');

    salir(a, 'u1');
    assert.equal(siguienteParaHueco(a, 'caller'), undefined);
  });

  it('permite convertir la reserva de FILL en un puesto libre', () => {
    const a = nueva();
    unirse(a, 'u1', 'caller');
    unirse(a, 'u2', 'dps');
    unirse(a, 'u3', 'fill');

    const r = unirse(a, 'u3', 'dps');

    assert.equal(r.ok && r.tipo, 'puesto');
    assert.equal(puestoDe(a, 'u3')?.id, 'dps');
    assert.deepEqual(a.fill, []);
  });

  it('el líder puede colocar a mano en una plaza que FILL tenía reservada', () => {
    const a = nueva();
    unirse(a, 'u1', 'caller');
    unirse(a, 'u2', 'dps');
    unirse(a, 'u3', 'dps');
    unirse(a, 'u4', 'fill');
    unirse(a, 'u5', 'caller'); // caller lleno -> COLA de caller
    salir(a, 'u1'); // queda un hueco, pero la reserva de FILL lo cubre

    const r = unirse(a, 'u5', 'caller', { forzar: true });

    assert.equal(r.ok && r.tipo, 'puesto');
    assert.equal(puestoDe(a, 'u5')?.id, 'caller');
    assert.equal(estaEnCola(a, 'u5'), false);
    assert.deepEqual(a.fill, ['u4']);
  });

  it('colocar a mano respeta el cupo del puesto', () => {
    const a = nueva();
    unirse(a, 'u1', 'caller'); // caller es de cupo 1 y queda completo

    const r = unirse(a, 'u2', 'caller', { forzar: true });

    assert.equal(r.ok && r.tipo, 'cola');
    assert.equal(puestoDe(a, 'u2'), undefined);
  });

  it('ceder el turno te manda al final de tu propia lista', () => {
    const a = nueva();
    unirse(a, 'u1', 'fill');
    unirse(a, 'u2', 'fill');
    unirse(a, 'u3', 'caller');
    unirse(a, 'u4', 'caller'); // a la COLA

    assert.equal(cederTurno(a, 'u1'), true);
    assert.deepEqual(a.fill, ['u2', 'u1']);
    assert.deepEqual(a.cola.map((e) => e.usuarioId), ['u4']);

    assert.equal(cederTurno(a, 'desconocido'), false);
  });

  it('esperando() junta FILL y COLA para que el líder los coloque', () => {
    const a = nueva();
    unirse(a, 'u1', 'fill');
    unirse(a, 'u2', 'caller');
    unirse(a, 'u3', 'caller'); // a la COLA

    assert.deepEqual(esperando(a), [
      { usuarioId: 'u1' },
      { usuarioId: 'u3', puestoId: 'caller' },
    ]);
  });
});

describe('estado de la party', () => {
  it('pasa a llena y vuelve a abierta al salir alguien', () => {
    const a = nueva();
    unirse(a, 'u1', 'caller');
    unirse(a, 'u2', 'dps');
    unirse(a, 'u3', 'dps');
    assert.equal(estaLlena(a), true);
    refrescarEstado(a);
    assert.equal(a.estado, 'llena');

    salir(a, 'u2');
    assert.equal(a.estado, 'abierta');
    assert.equal(a.avisoLlenaEnviado, false);
    assert.equal(estaLlena(a), false);
  });

  it('salir de alguien que no está apuntado no hace nada', () => {
    const a = nueva();
    assert.equal(salir(a, 'fantasma').ok, false);
  });

  it('titulares no incluye FILL', () => {
    const a = nueva();
    unirse(a, 'u1', 'caller');
    unirse(a, 'u2', 'fill');
    assert.deepEqual(titulares(a), ['u1']);
  });
});

describe('loot splits', () => {
  it('reparte redondeando hacia abajo y acumula', () => {
    const a = nueva();
    registrarSplit(a, { total: 30_000_000, personas: 7, registradoPor: 'lider' });
    assert.equal(a.splits[0]!.porPersona, 4_285_714);

    registrarSplit(a, { total: 10_000_000, personas: 5, registradoPor: 'lider' });
    const t = totalSplits(a);
    assert.equal(t.total, 40_000_000);
    assert.equal(t.porPersona, 4_285_714 + 2_000_000);
  });

  it('borra un reparto por id y recalcula el acumulado', () => {
    const a = nueva();
    const primero = registrarSplit(a, { total: 30_000_000, personas: 7, registradoPor: 'lider' });
    registrarSplit(a, { total: 10_000_000, personas: 5, registradoPor: 'lider' });

    const borrado = borrarSplit(a, primero.id);
    assert.equal(borrado?.id, primero.id);
    assert.equal(a.splits.length, 1);
    assert.deepEqual(totalSplits(a), { total: 10_000_000, porPersona: 2_000_000 });

    assert.equal(borrarSplit(a, primero.id), undefined);
    assert.equal(a.splits.length, 1);
  });
});

describe('render', () => {
  it('incluye título, puestos, FILL y splits, y cabe en un mensaje', () => {
    const a = nueva();
    unirse(a, 'u1', 'caller');
    unirse(a, 'u9', 'fill');
    registrarSplit(a, { total: 1_000_000, personas: 2, registradoPor: 'lider' });

    const salida = renderMensajePrincipal(a);
    assert.ok(salida.length <= 2000);
    assert.ok(salida.includes('<@u1>'));
    assert.ok(salida.includes('<@u9>'));
    assert.ok(salida.includes('FILL'));
    assert.ok(salida.includes('CALLER'));
    assert.ok(salida.includes('c/u'));
  });

  it('usa markdown de Discord y no negrita Unicode ni barras decorativas', () => {
    const a = nueva();
    const salida = renderMensajePrincipal(a);
    assert.ok(salida.startsWith('## '), 'el título debe ser una cabecera de Discord');
    assert.ok(!/[\u{1d400}-\u{1d7ff}]/u.test(salida), 'no debe quedar negrita Unicode');
    assert.ok(!salida.includes('////'), 'no deben quedar barras decorativas');
  });

  it('no pinta FILL ni COLA vacías', () => {
    const a = nueva();
    unirse(a, 'u9', 'fill');
    const lineasFill = renderMensajePrincipal(a)
      .split('\n')
      // La pista de ayuda del desplegable tambien nombra FILL: aqui solo
      // miramos las lineas de composicion.
      .filter((l) => l.includes('FILL') && !l.startsWith('-#'));
    assert.equal(lineasFill.length, 1);
    assert.ok(lineasFill[0]!.includes('<@u9>'));
  });

  it('recorta si el contenido se pasa del límite de Discord', () => {
    const a = nueva();
    a.descripcion = 'x'.repeat(4000);
    const salida = renderMensajePrincipal(a);
    assert.ok(salida.length <= 2000);
    assert.ok(salida.includes('ABIERTA'));
  });
});

describe('embed de cierre / historial', () => {
  it('etiqueta a quien participó y omite los puestos vacíos', () => {
    const a = nueva();
    unirse(a, 'u1', 'caller');
    unirse(a, 'u2', 'dps');
    a.mensajeId = 'm1';
    a.estado = 'finalizada';
    a.cerradaTs = a.creadaTs + 75 * 60_000;

    const datos = embedResumen(a).toJSON();
    assert.ok(datos.description!.includes('<@u1>'));
    assert.ok(datos.description!.includes('<@u2>'));
    // Queda una plaza de DPS libre: no debe aparecer como hueco vacío.
    assert.ok(!datos.description!.includes('—'));
    assert.equal(datos.url, 'https://discord.com/channels/g/c/m1');
    assert.equal(datos.title, '✅ PRUEBA');

    const campos = Object.fromEntries(datos.fields!.map((f) => [f.name, f.value]));
    assert.equal(campos['👥 Party'], '2/3');
    assert.equal(campos['👤 Líder'], '<@lider>');
    assert.equal(campos['⏱️ Duración'], '1h 15m');
  });

  it('recoge el motivo al cancelar', () => {
    const a = nueva();
    a.estado = 'cancelada';
    const datos = embedResumen(a, 'no llegamos a 5').toJSON();
    assert.ok(datos.description!.startsWith('> no llegamos a 5'));
    assert.ok(datos.description!.includes('Nadie llegó a apuntarse'));
  });
});

describe('panel del hilo', () => {
  it('no repite la composición ni el pie de estado del mensaje principal', () => {
    const a = nueva();
    unirse(a, 'u1', 'caller');
    const panel = renderPanel(a);
    assert.ok(!panel.includes('<@u1>'));
    assert.ok(!panel.includes('ABIERTA'));
    assert.ok(!panel.includes('CALLER'));
  });

  it('avisa cuando la actividad ya está cerrada', () => {
    const a = nueva();
    a.estado = 'finalizada';
    assert.ok(renderPanel(a).includes('no se admiten apuntes'));
  });
});

describe('puestos de la actividad personalizada', () => {
  it('un número suelto son plazas sin rol', () => {
    const puestos = puestosDesdeTexto('20');
    assert.ok(Array.isArray(puestos));
    assert.equal(puestos.length, 1);
    assert.equal(puestos[0]!.cupo, 20);
    assert.equal(puestos[0]!.nombre, 'PARTY');
  });

  it('acepta listas con el número delante o detrás', () => {
    const puestos = puestosDesdeTexto('1 CALLER, 2x healer, DPS 5, SCOUT');
    assert.ok(Array.isArray(puestos));
    assert.deepEqual(
      puestos.map((p) => [p.nombre, p.cupo]),
      [
        ['CALLER', 1],
        ['HEALER', 2],
        ['DPS', 5],
        ['SCOUT', 1],
      ],
    );
    assert.equal(new Set(puestos.map((p) => p.id)).size, 4, 'los ids no se repiten');
  });

  it('no se repiten los ids aunque se repita el nombre', () => {
    const puestos = puestosDesdeTexto('2 DPS, 2 DPS');
    assert.ok(Array.isArray(puestos));
    assert.equal(new Set(puestos.map((p) => p.id)).size, 2);
  });

  it('avisa si no hay nada o si se pasa de plazas', () => {
    assert.ok('error' in puestosDesdeTexto('   '));
    assert.ok('error' in puestosDesdeTexto('999'));
    assert.ok('error' in puestosDesdeTexto('40 DPS, 40 HEALER'));
  });
});

// ---------------------------------------------------------------------------
// Prioridad de la guild sobre los invitados
// ---------------------------------------------------------------------------

/** Miembro de mentira: a `esInvitadoExterno` solo le hace falta el caché de roles. */
function miembroCon(...roles: string[]): GuildMember {
  return { roles: { cache: new Map(roles.map((r) => [r, r])) } } as unknown as GuildMember;
}

describe('quién cuenta como invitado', () => {
  it('lo es quien tiene @INVITADO y no @SMOKINGS', () => {
    assert.equal(esInvitadoExterno(miembroCon(config.rolInvitadoId)), true);
  });

  it('no lo es quien lleva los dos roles', () => {
    assert.equal(esInvitadoExterno(miembroCon(config.rolInvitadoId, config.rolMiembroId)), false);
  });

  it('no lo es quien solo tiene @SMOKINGS ni quien no tiene ninguno', () => {
    assert.equal(esInvitadoExterno(miembroCon(config.rolMiembroId)), false);
    assert.equal(esInvitadoExterno(miembroCon()), false);
  });

  it('deja de esperar en cuanto se pingea a invitados', () => {
    const a = nueva();
    const invitado = miembroCon(config.rolInvitadoId);
    assert.equal(debeEsperarTurno(invitado, a), true);
    a.invitadoPingeado = true;
    assert.equal(debeEsperarTurno(invitado, a), false);
  });

  it('sin miembro no bloquea nada', () => {
    assert.equal(debeEsperarTurno(null, nueva()), false);
  });
});

describe('apuntarse en espera (invitado antes del ping)', () => {
  let a: Actividad;
  beforeEach(() => {
    a = nueva();
  });

  it('va a la COLA aunque el puesto esté libre', () => {
    const r = unirse(a, 'inv', 'dps', { soloEspera: true });
    assert.equal(r.ok, true);
    assert.equal(r.tipo, 'cola');
    assert.equal(r.causa, 'prioridad');
    assert.equal(plazasOcupadas(a), 0, 'no ocupa plaza');
    assert.equal(puestoDe(a, 'inv'), undefined);
  });

  it('FILL sigue abierto: reserva sin asignar un puesto', () => {
    const r = unirse(a, 'inv', 'fill', { soloEspera: true });
    assert.equal(r.ok, true);
    assert.equal(r.tipo, 'fill');
    assert.ok(estaEnFill(a, 'inv'));
  });

  it('la cola por puesto lleno se distingue de la cola por prioridad', () => {
    unirse(a, 'u1', 'caller');
    const r = unirse(a, 'u2', 'caller');
    assert.equal(r.ok, true);
    assert.equal(r.tipo, 'cola');
    assert.equal(r.causa, 'lleno');
  });

  it('un miembro se lleva el puesto que el invitado no puede coger', () => {
    unirse(a, 'inv', 'caller', { soloEspera: true });
    const r = unirse(a, 'u1', 'caller');
    assert.equal(r.ok, true);
    assert.equal(r.tipo, 'puesto');
    assert.equal(puestoDe(a, 'u1')?.id, 'caller');
  });
});

describe('reparto de la cola al abrir a invitados', () => {
  let a: Actividad;
  beforeEach(() => {
    a = nueva();
  });

  it('reparte los huecos por orden de llegada', () => {
    unirse(a, 'inv1', 'dps', { soloEspera: true });
    unirse(a, 'inv2', 'dps', { soloEspera: true });
    unirse(a, 'inv3', 'dps', { soloEspera: true });

    const promocionados = promocionarCola(a);
    assert.deepEqual(
      promocionados.map((x) => x.usuarioId),
      ['inv1', 'inv2'],
      'DPS tiene cupo 2: entran los dos primeros',
    );
    assert.equal(puestoDe(a, 'inv1')?.id, 'dps');
    assert.equal(puestoDe(a, 'inv2')?.id, 'dps');
    assert.equal(puestoDe(a, 'inv3'), undefined, 'el tercero se queda en la cola');
    assert.equal(a.cola.length, 1);
    assert.equal(a.cola[0]!.usuarioId, 'inv3');
  });

  it('respeta el turno cedido', () => {
    unirse(a, 'inv1', 'caller', { soloEspera: true });
    unirse(a, 'inv2', 'caller', { soloEspera: true });
    cederTurno(a, 'inv1');

    assert.deepEqual(
      promocionarCola(a).map((x) => x.usuarioId),
      ['inv2'],
    );
  });

  it('solo reparte capacidad que no esté reservada por FILL', () => {
    unirse(a, 'u1', 'caller');
    unirse(a, 'fill1', 'fill', { soloEspera: true });
    unirse(a, 'inv1', 'dps', { soloEspera: true });
    unirse(a, 'inv2', 'dps', { soloEspera: true });

    assert.deepEqual(
      promocionarCola(a).map((x) => x.usuarioId),
      ['inv1'],
    );
    assert.ok(estaEnFill(a, 'fill1'));
    assert.equal(puestoDe(a, 'inv2'), undefined);
  });

  it('no saca a nadie de un puesto ya ocupado', () => {
    unirse(a, 'u1', 'caller');
    unirse(a, 'inv1', 'caller', { soloEspera: true });

    assert.deepEqual(promocionarCola(a), []);
    assert.equal(puestoDe(a, 'u1')?.id, 'caller');
    assert.equal(a.cola.length, 1, 'el invitado sigue esperando su turno');
  });

  it('deja la party marcada como llena si el reparto la completa', () => {
    unirse(a, 'u1', 'caller');
    unirse(a, 'inv1', 'dps', { soloEspera: true });
    unirse(a, 'inv2', 'dps', { soloEspera: true });

    assert.equal(promocionarCola(a).length, 2);
    assert.ok(estaLlena(a));
    assert.equal(a.estado, 'llena');
  });

  it('no reparte nada en una actividad cerrada', () => {
    unirse(a, 'inv1', 'dps', { soloEspera: true });
    a.estado = 'cancelada';
    assert.deepEqual(promocionarCola(a), []);
    assert.equal(a.cola.length, 1);
  });
});
