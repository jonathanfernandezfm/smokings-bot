import './entorno.js';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SnowflakeUtil } from 'discord.js';
import { crearActividad } from '../core/actividad.js';
import { hiloCerradoAMano, reabrirSiHiloCerrado } from '../core/publicar.js';
import type { Actividad } from '../tipos.js';

const MIN = 60_000;
const T0 = Date.UTC(2026, 8, 1);

function hilo(cambios: Partial<Parameters<typeof hiloCerradoAMano>[0]> = {}) {
  return {
    archived: false,
    locked: false,
    archiveTimestamp: T0,
    autoArchiveDuration: 60,
    lastMessageId: SnowflakeUtil.generate({ timestamp: T0 }).toString(),
    createdTimestamp: T0,
    ...cambios,
  } as Parameters<typeof hiloCerradoAMano>[0];
}

describe('hiloCerradoAMano', () => {
  it('cuenta como cerrado un hilo archivado antes de su auto-archivado', () => {
    const cerrado = hilo({ archived: true, archiveTimestamp: T0 + 10 * MIN });
    assert.equal(hiloCerradoAMano(cerrado, hilo()), true);
  });

  it('ignora el auto-archivado por inactividad', () => {
    const auto = hilo({ archived: true, archiveTimestamp: T0 + 61 * MIN });
    assert.equal(hiloCerradoAMano(auto, hilo()), false);
  });

  it('mide la inactividad desde la última vez que se reabrió', () => {
    const reabierto = hilo({ archiveTimestamp: T0 + 100 * MIN });
    const cerrado = hilo({ archived: true, archiveTimestamp: T0 + 110 * MIN });
    assert.equal(hiloCerradoAMano(cerrado, reabierto), true);
  });

  it('cuenta como cerrado un hilo bloqueado', () => {
    assert.equal(hiloCerradoAMano(hilo({ locked: true }), hilo()), true);
  });

  it('no reacciona a cambios que no cierran el hilo', () => {
    assert.equal(hiloCerradoAMano(hilo(), hilo({ archived: true })), false);
    const yaCerrado = hilo({ archived: true, locked: true });
    assert.equal(hiloCerradoAMano(yaCerrado, yaCerrado), false);
  });
});

function actividad(estado: Actividad['estado']): Actividad {
  const a = crearActividad({
    tipo: { id: 'tipo', nombre: 'Prueba', titulo: 'Prueba', campos: {}, puestos: [] },
    guildId: 'guild',
    canalId: 'canal',
    liderId: 'lider',
  });
  a.estado = estado;
  return a;
}

/** Hilo falso que apunta las llamadas para reabrirlo. */
function hiloReabrible(cambios: Partial<Parameters<typeof hiloCerradoAMano>[0]> = {}) {
  const llamadas: string[] = [];
  const h = {
    ...hilo(cambios),
    manageable: true,
    setArchived: async (v: boolean) => void llamadas.push(`archived:${v}`),
    setLocked: async (v: boolean) => void llamadas.push(`locked:${v}`),
  };
  return { h: h as unknown as Parameters<typeof reabrirSiHiloCerrado>[1], llamadas };
}

describe('reabrirSiHiloCerrado', () => {
  it('reabre el hilo de una actividad sin empezar que se cerró a mano', async () => {
    const { h, llamadas } = hiloReabrible({ archived: true, locked: true });

    const reabierto = await reabrirSiHiloCerrado(actividad('abierta'), h, hilo());

    assert.equal(reabierto, true);
    assert.deepEqual(llamadas, ['archived:false', 'locked:false']);
  });

  it('al arrancar cuenta como cerrado cualquier hilo archivado', async () => {
    const { h, llamadas } = hiloReabrible({ archived: true, archiveTimestamp: T0 + 61 * MIN });

    const reabierto = await reabrirSiHiloCerrado(actividad('llena'), h);

    assert.equal(reabierto, true);
    assert.deepEqual(llamadas, ['archived:false']);
  });

  it('deja en paz el hilo de una actividad en curso', async () => {
    const { h, llamadas } = hiloReabrible({ locked: true });
    const a = actividad('en_curso');

    const reabierto = await reabrirSiHiloCerrado(a, h, hilo());

    assert.equal(reabierto, false);
    assert.deepEqual(llamadas, []);
    assert.equal(a.estado, 'en_curso');
  });

  it('no toca una actividad que ya está cerrada', async () => {
    const { h, llamadas } = hiloReabrible({ locked: true });
    const a = actividad('finalizada');

    const reabierto = await reabrirSiHiloCerrado(a, h, hilo());

    assert.equal(reabierto, false);
    assert.deepEqual(llamadas, []);
    assert.equal(a.estado, 'finalizada');
  });

  it('ignora el auto-archivado por inactividad', async () => {
    const { h, llamadas } = hiloReabrible({ archived: true, archiveTimestamp: T0 + 61 * MIN });

    const reabierto = await reabrirSiHiloCerrado(actividad('abierta'), h, hilo());

    assert.equal(reabierto, false);
    assert.deepEqual(llamadas, []);
  });
});
