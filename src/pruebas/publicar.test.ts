import './entorno.js';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Client } from 'discord.js';
import { crearActividad } from '../core/actividad.js';
import { refrescar } from '../core/publicar.js';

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
