import './entorno.js';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Client } from 'discord.js';
import type { ClienteAlbion, EventoCrudo, JugadorCrudo } from '../albion/api.js';
import { ErrorApiAlbion } from '../albion/api.js';
import {
  abrirTramo,
  aEvento,
  cerrarTramo,
  estabaEnParty,
  eventosNuevos,
  killboardVacio,
  migrarPersonajes,
  nombresEnParty,
  pendientes,
  resumenKillboard,
  sinResolver,
} from '../albion/eventos.js';
import { nombreAlbion } from '../albion/nombres.js';
import { sincronizarRoster } from '../core/killboard.js';
import { camposKillboard, embedEvento, nombreArma } from '../core/renderKillboard.js';
import type { Actividad, Killboard, Ventana } from '../tipos.js';

// ---------------------------------------------------------------------------
// Fixture: la sesión real de BRAWLING del 28/08/2026, 21:23–22:05 UTC.
// Tres kills, ninguna muerte, dos batallas, 393.489 de fama.
// ---------------------------------------------------------------------------

function jugador(
  Name: string,
  AverageItemPower: number,
  extra: Partial<JugadorCrudo> = {},
): JugadorCrudo {
  return { Name, Id: `id-${Name}`, AverageItemPower, ...extra };
}

function participante(Name: string, DamageDone: number, SupportHealingDone = 0): JugadorCrudo {
  return { ...jugador(Name, 1400), DamageDone, SupportHealingDone };
}

const KILL_GROG: EventoCrudo = {
  EventId: 423942479,
  TimeStamp: '2026-08-28T21:44:45.000Z',
  BattleId: 423942479,
  TotalVictimKillFame: 181_602,
  Killer: jugador('Poakk', 1437, { GuildName: 'SmoKings' }),
  Victim: jugador('xxxxGRoGxxxX', 1447, {
    GuildName: 'Mist WolveSs',
    Equipment: { MainHand: { Type: 'T6_2H_DUALCROSSBOW_HELL@1' } },
  }),
  Participants: [
    participante('SrKatangaa', 2794),
    participante('GuincheKing', 375),
    participante('Poakk', 45),
    participante('Mariinho', 0),
  ],
};

const KILL_AWAY: EventoCrudo = {
  EventId: 423945001,
  TimeStamp: '2026-08-28T21:51:49.000Z',
  BattleId: 423945639,
  TotalVictimKillFame: 106_749,
  Killer: jugador('Poakk', 1437, { GuildName: 'SmoKings' }),
  Victim: jugador('Awayterewan', 1311, {
    GuildName: 'Way Of Kings',
    Equipment: { MainHand: { Type: 'T5_2H_BOW_AVALON@2' } },
  }),
  Participants: [participante('Poakk', 1245)],
};

const KILL_MBESSA: EventoCrudo = {
  EventId: 423945002,
  TimeStamp: '2026-08-28T21:51:55.000Z',
  BattleId: 423945639,
  TotalVictimKillFame: 105_138,
  Killer: jugador('Poakk', 1437, { GuildName: 'SmoKings' }),
  Victim: jugador('MBessa', 1320, {
    GuildName: 'Quinto Imperio',
    Equipment: { MainHand: { Type: 'T5_MAIN_CURSEDSTAFF_AVALON@2' } },
  }),
  Participants: [
    participante('Bambinha', 45, 1934),
    participante('GuincheKing', 1348),
    participante('SrKatangaa', 848),
    participante('Poakk', 279),
  ],
};

/** Muerte real de la misma noche, pero anterior a la ventana de la sesión. */
const MUERTE_ANTIGUA: EventoCrudo = {
  EventId: 423900001,
  TimeStamp: '2026-08-28T20:26:13.000Z',
  BattleId: 423900000,
  TotalVictimKillFame: 228_419,
  Killer: jugador('IMBULE4KA', 1502),
  Victim: jugador('Poakk', 1401, { GuildName: 'SmoKings' }),
  Participants: [],
};

const INICIO_SESION = Date.parse('2026-08-28T21:23:00.000Z');

const PARTY = ['Poakk', 'SrKatangaa', 'GuincheKing', 'Bambinha', 'Mariinho'];

function killboardConParty(sinNombre: string[] = []): Killboard {
  const kb = killboardVacio();
  PARTY.forEach((nombre, i) => {
    kb.personajes[`u${i}`] = {
      personaje: { nombre, albionId: `id-${nombre}` },
      tramos: [{ desdeTs: INICIO_SESION }],
    };
  });
  sinNombre.forEach((usuarioId) => {
    kb.personajes[usuarioId] = { personaje: null, tramos: [{ desdeTs: INICIO_SESION }] };
  });
  return kb;
}

/** Ventana abierta desde el inicio de la sesión, que es el caso normal. */
const SESION: Ventana = { desdeTs: INICIO_SESION };

/**
 * La misma party, pero seguida desde siempre. Hace falta para los eventos
 * anteriores al inicio de la sesión (MUERTE_ANTIGUA es de las 20:26): con los
 * tramos normales nadie estaba dentro a esa hora, y con razón.
 */
function killboardDesdeSiempre(): Killboard {
  const kb = killboardConParty();
  for (const m of Object.values(kb.personajes)) m.tramos = [{ desdeTs: 0 }];
  return kb;
}

// ---------------------------------------------------------------------------

describe('nombreAlbion', () => {
  it('quita el emoji de delante y el tag de guild de detrás', () => {
    assert.equal(nombreAlbion('🟡Poakk✭𝐒𝐊✭'), 'Poakk');
    assert.equal(nombreAlbion('⚡KingmanJAB✭𝐒𝐊✭🎺'), 'KingmanJAB');
    assert.equal(nombreAlbion('🔵Mariinho✭INV✭'), 'Mariinho');
    assert.equal(nombreAlbion('💎Rabbypef✭𝐒𝐊✭🐇'), 'Rabbypef');
    assert.equal(nombreAlbion('🟡SrKatangaa✭𝐒𝐊✭'), 'SrKatangaa');
  });

  it('aguanta el espacio suelto entre el emoji y el nombre', () => {
    assert.equal(nombreAlbion('💎 LaTila✭𝐒𝐊✭'), 'LaTila');
  });

  it('deja pasar un apodo que ya es el nombre', () => {
    assert.equal(nombreAlbion('Poakk'), 'Poakk');
  });

  it('se queda con el nombre aunque el tag sea más largo', () => {
    assert.equal(nombreAlbion('🔵Ash✭CLANAZO✭'), 'Ash');
  });

  it('devuelve null cuando no hay nada que parezca un nombre', () => {
    assert.equal(nombreAlbion('🟡✭𝐒𝐊✭'), null);
    assert.equal(nombreAlbion(''), null);
    assert.equal(nombreAlbion('ab'), null); // menos de 3 caracteres
  });
});

describe('aEvento', () => {
  const kb = killboardConParty();

  it('copia los datos del evento tal cual', () => {
    const e = aEvento(KILL_GROG, kb);
    assert.equal(e.id, 423942479);
    assert.equal(e.tipo, 'kill');
    assert.equal(e.matador, 'Poakk');
    assert.equal(e.victima, 'xxxxGRoGxxxX');
    assert.equal(e.guildVictima, 'Mist WolveSs');
    assert.equal(e.ipVictima, 1447);
    assert.equal(e.armaVictima, 'T6_2H_DUALCROSSBOW_HELL@1');
    assert.equal(e.fama, 181_602);
    assert.equal(e.batallaId, 423942479);
    assert.equal(e.ts, Date.parse('2026-08-28T21:44:45.000Z'));
  });

  it('ordena el aporte por daño y solo incluye a los nuestros', () => {
    const conIntruso: EventoCrudo = {
      ...KILL_GROG,
      Participants: [...(KILL_GROG.Participants ?? []), participante('UnRandom', 9999)],
    };
    const e = aEvento(conIntruso, kb);
    assert.deepEqual(
      e.aporte.map((a) => a.nombre),
      ['SrKatangaa', 'GuincheKing', 'Poakk', 'Mariinho'],
    );
    assert.equal(e.aporte[0]?.dano, 2794);
  });

  it('guarda la curación del healer', () => {
    const e = aEvento(KILL_MBESSA, kb);
    const bambinha = e.aporte.find((a) => a.nombre === 'Bambinha');
    assert.equal(bambinha?.curacion, 1934);
    assert.equal(bambinha?.dano, 45);
  });

  it('lo marca como muerte cuando la víctima es de la party', () => {
    const e = aEvento(MUERTE_ANTIGUA, killboardDesdeSiempre());
    assert.equal(e.tipo, 'muerte');
    assert.equal(e.victima, 'Poakk');
  });
});

describe('eventosNuevos', () => {
  const crudos = [KILL_GROG, KILL_AWAY, KILL_MBESSA];

  it('deduplica el mismo kill llegado por varios feeds', () => {
    // Un kill de 4 participantes llega 4 veces, una por cada feed consultado.
    const repetidos = [KILL_GROG, KILL_GROG, KILL_GROG, KILL_GROG];
    const nuevos = eventosNuevos(repetidos, killboardConParty(), SESION);
    assert.equal(nuevos.length, 1);
  });

  it('no vuelve a registrar lo que ya está guardado', () => {
    const kb = killboardConParty();
    kb.eventos = eventosNuevos(crudos, kb, SESION);
    assert.equal(kb.eventos.length, 3);
    assert.equal(eventosNuevos(crudos, kb, SESION).length, 0);
  });

  it('descarta lo anterior al inicio de la sesión', () => {
    const nuevos = eventosNuevos([MUERTE_ANTIGUA, ...crudos], killboardConParty(), SESION);
    assert.equal(nuevos.length, 3);
    assert.ok(!nuevos.some((e) => e.id === MUERTE_ANTIGUA.EventId));
  });

  it('devuelve los eventos en orden cronológico', () => {
    const desordenados = [KILL_MBESSA, KILL_GROG, KILL_AWAY];
    const nuevos = eventosNuevos(desordenados, killboardConParty(), SESION);
    assert.deepEqual(
      nuevos.map((e) => e.victima),
      ['xxxxGRoGxxxX', 'Awayterewan', 'MBessa'],
    );
  });

  it('ignora un TimeStamp que no se puede leer', () => {
    const roto: EventoCrudo = { ...KILL_GROG, EventId: 1, TimeStamp: 'no-es-una-fecha' };
    assert.equal(eventosNuevos([roto], killboardConParty(), SESION).length, 0);
  });
});

describe('resumenKillboard', () => {
  const kb = killboardConParty();
  kb.eventos = eventosNuevos([KILL_GROG, KILL_AWAY, KILL_MBESSA], kb, SESION);
  const r = resumenKillboard(kb);

  it('reproduce los totales de la sesión real', () => {
    assert.equal(r.kills, 3);
    assert.equal(r.muertes, 0);
    assert.equal(r.famaGanada, 393_489);
    assert.equal(r.famaPerdida, 0);
  });

  it('agrupa las batallas por BattleId, no por tiempo', () => {
    // 21:44 es una batalla; los dos kills de 21:51 comparten la otra.
    assert.equal(r.batallas, 2);
  });

  it('atribuye los kills a quien dio el golpe final', () => {
    assert.equal(r.miembros.find((m) => m.nombre === 'Poakk')?.kills, 3);
    assert.equal(r.miembros.find((m) => m.nombre === 'SrKatangaa')?.kills, 0);
  });

  it('suma el daño y la curación de cada miembro', () => {
    const por = (n: string) => r.miembros.find((m) => m.nombre === n);
    assert.equal(por('SrKatangaa')?.dano, 3642);
    assert.equal(por('GuincheKing')?.dano, 1723);
    assert.equal(por('Poakk')?.dano, 1569);
    assert.equal(por('Bambinha')?.curacion, 1934);
  });

  it('lista también a quien no aportó nada medible', () => {
    const mariinho = r.miembros.find((m) => m.nombre === 'Mariinho');
    assert.ok(mariinho, 'Mariinho estaba en la party y debe salir en la tabla');
    assert.equal(mariinho?.dano, 0);
  });

  it('cuenta las muertes de la party y su fama perdida', () => {
    const conMuerte = killboardDesdeSiempre();
    conMuerte.eventos = eventosNuevos([MUERTE_ANTIGUA], conMuerte, { desdeTs: 0 });
    const rm = resumenKillboard(conMuerte);
    assert.equal(rm.muertes, 1);
    assert.equal(rm.kills, 0);
    assert.equal(rm.famaPerdida, 228_419);
    assert.equal(rm.miembros.find((m) => m.nombre === 'Poakk')?.muertes, 1);
  });
});

describe('sinResolver', () => {
  it('devuelve solo a quien no tiene personaje', () => {
    assert.deepEqual(sinResolver(killboardConParty(['u9', 'u8'])).sort(), ['u8', 'u9']);
    assert.deepEqual(sinResolver(killboardConParty()), []);
  });

  it('no cuenta como sin resolver a quien espera reintento', () => {
    const kb = killboardConParty(['u9']);
    kb.personajes.u8 = { personaje: null, pendiente: true, tramos: [] };
    assert.deepEqual(sinResolver(kb), ['u9']);
    assert.deepEqual(pendientes(kb), ['u8']);
  });
});

describe('sincronizarRoster', () => {
  const APODOS: Record<string, string> = {
    u1: '🟡Poakk✭𝐒𝐊✭',
    u2: '💎 LaTila✭𝐒𝐊✭',
    u3: '🔵Xoan16✭INV✭',
  };

  const discord = {
    guilds: {
      fetch: async () => ({
        members: {
          fetch: async (id: string) => ({ displayName: APODOS[id] }),
        },
      }),
    },
  } as unknown as Client;

  const actividadCon = (ocupantes: string[]) =>
    ({
      id: 'act-roster',
      guildId: 'g',
      puestos: [{ ocupantes }],
      killboard: killboardVacio(),
    }) as unknown as Actividad;

  /** API que falla mientras `caida` sea true y solo conoce a Poakk y LaTila. */
  function apiFalsa() {
    const estado = { caida: true, busquedas: 0 };
    const api: ClienteAlbion = {
      async buscarJugador(nombre) {
        estado.busquedas++;
        if (estado.caida) throw new ErrorApiAlbion('timeout');
        return ['poakk', 'latila'].includes(nombre.toLowerCase())
          ? { nombre, albionId: `id-${nombre}` }
          : null;
      },
      async eventosDe() {
        return [];
      },
    };
    return { api, estado };
  }

  it('con la API caída deja a la party pendiente, no sin resolver', async () => {
    const { api } = apiFalsa();
    const a = actividadCon(['u1', 'u2', 'u3']);

    const nuevos = await sincronizarRoster(discord, a, INICIO_SESION, api);

    assert.deepEqual(nuevos, []);
    assert.deepEqual(sinResolver(a.killboard!), []);
    assert.deepEqual(pendientes(a.killboard!).sort(), ['u1', 'u2', 'u3']);
  });

  it('deja de preguntar en cuanto la API falla una vez en la pasada', async () => {
    const { api, estado } = apiFalsa();
    await sincronizarRoster(discord, actividadCon(['u1', 'u2', 'u3']), INICIO_SESION, api);
    assert.equal(estado.busquedas, 1);
  });

  it('reintenta cuando vuelve la API y conserva el tramo desde el principio', async () => {
    const { api, estado } = apiFalsa();
    const a = actividadCon(['u1', 'u2', 'u3']);
    await sincronizarRoster(discord, a, INICIO_SESION, api);

    estado.caida = false;
    const nuevos = await sincronizarRoster(discord, a, INICIO_SESION + 60_000, api);

    const kb = a.killboard!;
    assert.deepEqual(nuevos.sort(), ['u1', 'u2']);
    assert.deepEqual(pendientes(kb), []);
    assert.deepEqual(sinResolver(kb), ['u3']);
    assert.deepEqual(kb.personajes.u1?.tramos, [{ desdeTs: INICIO_SESION }]);
  });
});

describe('nombreArma', () => {
  it('deja legible el identificador crudo sin traducirlo', () => {
    assert.equal(nombreArma('T6_2H_DUALCROSSBOW_HELL@1'), 'T6.1 · 2H Dualcrossbow Hell');
    assert.equal(nombreArma('T5_MAIN_CURSEDSTAFF_AVALON@2'), 'T5.2 · Main Cursedstaff Avalon');
  });

  it('omite el encantamiento cuando es cero o no está', () => {
    assert.equal(nombreArma('T8_2H_LONGBOW@0'), 'T8 · 2H Longbow');
    assert.equal(nombreArma('T4_MAIN_SWORD'), 'T4 · Main Sword');
  });
});

describe('embedEvento', () => {
  const kb = killboardConParty();

  it('en un kill enseña la guild de la víctima', () => {
    const d = embedEvento(aEvento(KILL_GROG, kb)).toJSON();
    assert.match(d.title ?? '', /⚔️ Poakk ▸ xxxxGRoGxxxX/);
    assert.match(d.description ?? '', /Víctima de \*\*Mist WolveSs\*\*/);
    assert.match(d.description ?? '', /T6\.1 · 2H Dualcrossbow Hell/);
  });

  it('en una muerte enseña quién nos mató, no nuestra propia guild', () => {
    const muerte = aEvento(
      { ...MUERTE_ANTIGUA, Killer: jugador('IMBULE4KA', 1502, { GuildName: 'Deus Vult' }) },
      killboardDesdeSiempre(),
    );
    const d = embedEvento(muerte).toJSON();
    assert.match(d.description ?? '', /Nos mató \*\*Deus Vult\*\*/);
    assert.doesNotMatch(d.description ?? '', /SmoKings/);
  });

  it('sobrevive a un evento sin arma ni guild', () => {
    const pelado = aEvento(
      { ...KILL_GROG, Victim: jugador('Desnudo', 0) },
      kb,
    );
    const d = embedEvento(pelado).toJSON();
    assert.match(d.description ?? '', /sin guild/);
    assert.ok(!(d.description ?? '').includes('🗡️'));
  });
});

describe('camposKillboard', () => {
  const actividad = (kb?: Killboard) => ({ killboard: kb }) as Actividad;

  it('no pinta nada si la actividad nunca se siguió', () => {
    assert.deepEqual(camposKillboard(actividad()), []);
    assert.deepEqual(camposKillboard(actividad(killboardVacio())), []);
  });

  it('resume kills, muertes, batallas y fama', () => {
    const kb = killboardConParty();
    kb.eventos = eventosNuevos([KILL_GROG, KILL_AWAY, KILL_MBESSA], kb, SESION);
    const campos = camposKillboard(actividad(kb));

    const killboard = campos.find((c) => c.name.includes('Killboard'));
    assert.match(killboard?.value ?? '', /\*\*3\*\* kills/);
    assert.match(killboard?.value ?? '', /\*\*0\*\* muertes/);
    assert.match(killboard?.value ?? '', /\*\*2\*\* batallas/);

    const fama = campos.find((c) => c.name.includes('Fama'));
    assert.match(fama?.value ?? '', /\+393\.489/);

    const tabla = campos.find((c) => c.name.includes('Rendimiento'));
    assert.match(tabla?.value ?? '', /🥇 Poakk\s+3K·0M/);

    const masKills = campos.find((c) => c.name.includes('Más kills'));
    assert.match(masKills?.value ?? '', /🥇 Poakk\s+·\s*3/);

    const masDano = campos.find((c) => c.name.includes('Más daño'));
    assert.match(masDano?.value ?? '', /🥇 SrKatangaa/);

    const masCura = campos.find((c) => c.name.includes('Más curación'));
    assert.match(masCura?.value ?? '', /🥇 Bambinha/);
  });

  it('pone el singular cuando solo hubo una cosa de cada', () => {
    const kb = killboardDesdeSiempre();
    kb.eventos = eventosNuevos([KILL_GROG, MUERTE_ANTIGUA], kb, { desdeTs: 0 });
    const killboard = camposKillboard(actividad(kb)).find((c) => c.name.includes('Killboard'));
    assert.match(killboard?.value ?? '', /\*\*1\*\* kill · \*\*1\*\* muerte · \*\*2\*\* batallas/);
  });

  it('avisa de la gente sin seguimiento', () => {
    const kb = killboardConParty(['123456789']);
    const campos = camposKillboard(actividad(kb));
    const aviso = campos.find((c) => c.name.includes('Sin seguimiento'));
    assert.match(aviso?.value ?? '', /<@123456789>/);
  });

  it('dice que no hubo nada cuando la sesión acabó en blanco', () => {
    const campos = camposKillboard(actividad(killboardConParty()));
    const tabla = campos.find((c) => c.name.includes('Rendimiento'));
    assert.match(tabla?.value ?? '', /Sin kills ni muertes/);
  });

  it('omite el KPI de curación cuando nadie curó', () => {
    const kb = killboardConParty();
    kb.eventos = eventosNuevos([KILL_GROG, KILL_AWAY], kb, SESION);
    const campos = camposKillboard(actividad(kb));
    assert.equal(
      campos.find((c) => c.name.includes('Más curación')),
      undefined,
    );
    assert.ok(campos.find((c) => c.name.includes('Más daño')));
  });

  it('dibuja la barra de daño en proporción al mejor', () => {
    const kb = killboardConParty();
    kb.eventos = eventosNuevos([KILL_GROG, KILL_AWAY, KILL_MBESSA], kb, SESION);
    const tabla = camposKillboard(actividad(kb)).find((c) => c.name.includes('Rendimiento'));
    const lineas = (tabla?.value ?? '').split('\n');
    const bloques = (t: string) => (t.match(/█/g) ?? []).length;
    // La barra va con el daño, no con el orden de la tabla: SrKatangaa es quien
    // más daño hizo (3642) aunque Poakk vaya primero por kills.
    assert.equal(bloques(lineas.find((l) => l.includes('SrKatangaa'))!), 12);
    const poakk = bloques(lineas.find((l) => l.includes('Poakk'))!);
    assert.ok(poakk > 0 && poakk < 12, `Poakk deberia llevar barra parcial, lleva ${poakk}`);
  });

  it('avisa de los eventos que llegaron tarde', () => {
    const kb = killboardConParty();
    kb.eventos = eventosNuevos([KILL_GROG], kb, SESION);
    const campos = camposKillboard({ killboard: kb, eventosTardios: 2 } as Actividad);
    assert.match(campos.find((c) => c.name.includes('Actualizado'))?.value ?? '', /2 evento/);
  });

  it('respeta el límite de 1024 caracteres por campo', () => {
    const kb = killboardConParty();
    kb.eventos = eventosNuevos([KILL_GROG, KILL_AWAY, KILL_MBESSA], kb, SESION);
    for (const c of camposKillboard(actividad(kb))) {
      assert.ok(c.value.length <= 1024, `campo "${c.name}" se pasa del límite`);
    }
  });
});

describe('tramos de pertenencia', () => {
  const T = (iso: string) => Date.parse(iso);
  const SALIDA = T('2026-08-28T21:48:00.000Z'); // entre KILL_GROG (21:44) y KILL_AWAY (21:51)

  /** Poakk se va a las 21:48; Mariinho no estaba y entra a las 21:48. */
  function conRotacion(): Killboard {
    const kb = killboardConParty();
    cerrarTramo(kb, 'u0', SALIDA); // u0 = Poakk
    kb.personajes.u4!.tramos = [{ desdeTs: SALIDA }]; // u4 = Mariinho, entra tarde
    return kb;
  }

  it('estabaEnParty respeta el principio y el final del tramo', () => {
    const kb = conRotacion();
    assert.equal(estabaEnParty(kb, 'Poakk', T('2026-08-28T21:44:45.000Z')), true);
    assert.equal(estabaEnParty(kb, 'Poakk', T('2026-08-28T21:51:49.000Z')), false);
    assert.equal(estabaEnParty(kb, 'Mariinho', T('2026-08-28T21:44:45.000Z')), false);
    assert.equal(estabaEnParty(kb, 'Mariinho', T('2026-08-28T21:51:49.000Z')), true);
  });

  it('no cuenta el kill de quien ya se había ido', () => {
    // KILL_AWAY (21:51) lo hace Poakk, que salió a las 21:48, y no participa
    // nadie más de la party: no es un evento de esta party.
    assert.equal(eventosNuevos([KILL_AWAY], conRotacion(), SESION).length, 0);
  });

  it('sí cuenta el kill anterior a la salida', () => {
    assert.equal(eventosNuevos([KILL_GROG], conRotacion(), SESION).length, 1);
  });

  it('cuenta el evento en el que participa quien sigue dentro', () => {
    // KILL_MBESSA (21:51:55) lo mata Poakk (ya fuera), pero participan
    // Bambinha, GuincheKing y SrKatangaa, que siguen dentro.
    const nuevos = eventosNuevos([KILL_MBESSA], conRotacion(), SESION);
    assert.equal(nuevos.length, 1);
    assert.ok(!nuevos[0]!.aporte.some((a) => a.nombre === 'Poakk'));
  });

  it('excluye del aporte a quien no estaba en ese instante', () => {
    const e = aEvento(KILL_GROG, conRotacion()); // 21:44, Mariinho aún no había entrado
    assert.ok(!e.aporte.some((a) => a.nombre === 'Mariinho'));
    assert.ok(e.aporte.some((a) => a.nombre === 'Poakk'));
  });

  it('no atribuye a un miembro los kills de fuera de su tramo', () => {
    const kb = conRotacion();
    kb.eventos = eventosNuevos([KILL_GROG, KILL_AWAY, KILL_MBESSA], kb, SESION);
    const r = resumenKillboard(kb);
    assert.equal(r.kills, 2);
    assert.equal(r.miembros.find((m) => m.nombre === 'Poakk')?.kills, 1);
  });

  it('la ventana descarta lo posterior al cierre', () => {
    const ventana: Ventana = { desdeTs: INICIO_SESION, hastaTs: SALIDA };
    const nuevos = eventosNuevos([KILL_GROG, KILL_AWAY, KILL_MBESSA], killboardConParty(), ventana);
    assert.deepEqual(
      nuevos.map((e) => e.id),
      [KILL_GROG.EventId],
    );
  });

  it('abrirTramo no duplica el tramo de quien ya está dentro', () => {
    const kb = killboardConParty();
    abrirTramo(kb, 'u0', SALIDA);
    assert.equal(kb.personajes.u0?.tramos.length, 1);
  });

  it('abrirTramo reabre uno nuevo a quien había salido', () => {
    const kb = killboardConParty();
    cerrarTramo(kb, 'u0', SALIDA);
    abrirTramo(kb, 'u0', SALIDA + 1000);
    assert.equal(kb.personajes.u0?.tramos.length, 2);
    assert.equal(estabaEnParty(kb, 'Poakk', SALIDA + 500), false);
    assert.equal(estabaEnParty(kb, 'Poakk', SALIDA + 2000), true);
  });

  it('cerrarTramo no hace nada si no había tramo abierto', () => {
    const kb = killboardConParty();
    cerrarTramo(kb, 'u0', SALIDA);
    cerrarTramo(kb, 'u0', SALIDA + 1000);
    assert.equal(kb.personajes.u0?.tramos[0]?.hastaTs, SALIDA);
  });

  it('nombresEnParty devuelve los de ese instante en minúsculas', () => {
    assert.deepEqual(
      [...nombresEnParty(conRotacion(), T('2026-08-28T21:44:45.000Z'))].sort(),
      ['bambinha', 'guincheking', 'poakk', 'srkatangaa'],
    );
  });
});

describe('migrarPersonajes', () => {
  it('envuelve el formato viejo en un tramo abierto desde el inicio', () => {
    const viejo = { u0: { nombre: 'Poakk', albionId: 'id-Poakk' }, u1: null };
    const migrado = migrarPersonajes(viejo, INICIO_SESION);
    assert.deepEqual(migrado.u0, {
      personaje: { nombre: 'Poakk', albionId: 'id-Poakk' },
      tramos: [{ desdeTs: INICIO_SESION }],
    });
    assert.deepEqual(migrado.u1, { personaje: null, tramos: [{ desdeTs: INICIO_SESION }] });
  });

  it('deja intacto lo que ya está en el formato nuevo', () => {
    const nuevo = { u0: { personaje: null, tramos: [{ desdeTs: 1, hastaTs: 2 }] } };
    assert.deepEqual(migrarPersonajes(nuevo, INICIO_SESION), nuevo);
  });

  it('aguanta un valor que no es un objeto', () => {
    assert.deepEqual(migrarPersonajes(undefined, INICIO_SESION), {});
    assert.deepEqual(migrarPersonajes(null, INICIO_SESION), {});
  });
});
