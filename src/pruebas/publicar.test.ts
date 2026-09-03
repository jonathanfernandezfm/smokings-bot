import './entorno.js';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Client } from 'discord.js';
import { crearActividad, unirse } from '../core/actividad.js';
import { avisarPartyLlena, ofrecerHueco, refrescar } from '../core/publicar.js';

describe('refrescar', () => {
  it('desarchiva el hilo antes de editar su panel', async () => {
    const eventos: string[] = [];
    let archivado = true;
    const actividad = crearActividad({
      tipo: {
        id: 'tipo',
        nombre: 'Prueba',
        titulo: 'Prueba',
        campos: {},
        puestos: [],
      },
      guildId: 'guild',
      canalId: 'canal',
      liderId: 'lider',
    });
    actividad.mensajeId = 'principal';
    actividad.hiloId = 'hilo';
    actividad.mensajePanelId = 'panel';

    const panel = {
      edit: async () => {
        if (archivado) throw new Error('Thread is archived');
        eventos.push('panel-edit');
      },
    };
    const hilo = {
      get archived() {
        return archivado;
      },
      manageable: true,
      isThread: () => true,
      setArchived: async (valor: boolean) => {
        archivado = valor;
        eventos.push('unarchive');
      },
      messages: { fetch: async () => panel },
    };
    const canal = {
      isTextBased: () => true,
      messages: {
        fetch: async () => ({
          edit: async () => {
            eventos.push('main-edit');
          },
        }),
      },
    };
    const client = {
      channels: {
        fetch: async (id: string) => (id === actividad.canalId ? canal : hilo),
      },
    } as unknown as Client;

    await refrescar(client, actividad);

    assert.deepEqual(eventos, ['main-edit', 'unarchive', 'panel-edit']);
  });
});

describe('ofrecerHueco', () => {
  it('no avisa a la COLA cuando FILL reserva la capacidad libre', async () => {
    const actividad = crearActividad({
      tipo: {
        id: 'tipo',
        nombre: 'Prueba',
        titulo: 'Prueba',
        campos: {},
        puestos: [
          { id: 'caller', nombre: 'CALLER', emoji: '👑', cupo: 1 },
          { id: 'dps', nombre: 'DPS', emoji: '🗡️', cupo: 2 },
        ],
      },
      guildId: 'guild',
      canalId: 'canal',
      liderId: 'lider',
    });
    actividad.hiloId = 'hilo';
    actividad.invitadoPingeado = true;
    unirse(actividad, 'u1', 'caller');
    unirse(actividad, 'u2', 'dps');
    unirse(actividad, 'fill1', 'fill');
    unirse(actividad, 'cola1', 'dps');

    const enviados: unknown[] = [];
    const hilo = {
      isTextBased: () => true,
      isThread: () => true,
      archived: false,
      send: async (carga: unknown) => enviados.push(carga),
    };
    const client = {
      channels: { fetch: async () => hilo },
    } as unknown as Client;

    await ofrecerHueco(client, actividad, 'dps');

    assert.deepEqual(enviados, []);
  });
});

describe('avisarPartyLlena', () => {
  it('muestra las plazas reservadas por FILL como capacidad cubierta', async () => {
    const actividad = crearActividad({
      tipo: {
        id: 'tipo',
        nombre: 'Prueba',
        titulo: 'Prueba',
        campos: {},
        puestos: [{ id: 'party', nombre: 'PARTY', emoji: '🔹', cupo: 2 }],
      },
      guildId: 'guild',
      canalId: 'canal',
      liderId: 'lider',
    });
    actividad.hiloId = 'hilo';
    unirse(actividad, 'u1', 'party');
    unirse(actividad, 'fill1', 'fill');

    const enviados: { content: string }[] = [];
    const hilo = {
      isTextBased: () => true,
      isThread: () => true,
      archived: false,
      send: async (carga: { content: string }) => enviados.push(carga),
    };
    const client = {
      channels: { fetch: async () => hilo },
    } as unknown as Client;

    await avisarPartyLlena(client, actividad);

    assert.match(enviados[0]!.content, /2\/2/);
  });
});
