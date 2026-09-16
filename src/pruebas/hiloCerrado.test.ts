import './entorno.js';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SnowflakeUtil, type Client } from 'discord.js';
import { crearActividad } from '../core/actividad.js';
import { cerrarSiHiloCerrado, hiloCerradoAMano } from '../core/publicar.js';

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

describe('cerrarSiHiloCerrado', () => {
  it('no toca una actividad que ya está cerrada', async () => {
    const a = crearActividad({
      tipo: { id: 'tipo', nombre: 'Prueba', titulo: 'Prueba', campos: {}, puestos: [] },
      guildId: 'guild',
      canalId: 'canal',
      liderId: 'lider',
    });
    a.estado = 'finalizada';
    const client = {} as Client;

    const cerrada = await cerrarSiHiloCerrado(client, a, hilo({ locked: true }), hilo());

    assert.equal(cerrada, false);
    assert.equal(a.estado, 'finalizada');
  });
});
