import './entorno.js';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { EventoCrudo, JugadorCrudo } from '../albion/api.js';
import {
  aEvento,
  eventosNuevos,
  killboardVacio,
  nombresDeLaParty,
  resumenKillboard,
  sinResolver,
} from '../albion/eventos.js';
import { nombreAlbion } from '../albion/nombres.js';
import { camposKillboard, embedEvento, nombreArma } from '../core/renderKillboard.js';
import type { Actividad, Killboard } from '../tipos.js';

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
    kb.personajes[`u${i}`] = { nombre, albionId: `id-${nombre}` };
  });
  sinNombre.forEach((usuarioId) => {
    kb.personajes[usuarioId] = null;
  });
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
  const nuestros = nombresDeLaParty(killboardConParty());

  it('copia los datos del evento tal cual', () => {
    const e = aEvento(KILL_GROG, nuestros);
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
    const e = aEvento(conIntruso, nuestros);
    assert.deepEqual(
      e.aporte.map((a) => a.nombre),
      ['SrKatangaa', 'GuincheKing', 'Poakk', 'Mariinho'],
    );
    assert.equal(e.aporte[0]?.dano, 2794);
  });

  it('guarda la curación del healer', () => {
    const e = aEvento(KILL_MBESSA, nuestros);
    const bambinha = e.aporte.find((a) => a.nombre === 'Bambinha');
    assert.equal(bambinha?.curacion, 1934);
    assert.equal(bambinha?.dano, 45);
  });

  it('lo marca como muerte cuando la víctima es de la party', () => {
    const e = aEvento(MUERTE_ANTIGUA, nuestros);
    assert.equal(e.tipo, 'muerte');
    assert.equal(e.victima, 'Poakk');
  });
});

describe('eventosNuevos', () => {
  const crudos = [KILL_GROG, KILL_AWAY, KILL_MBESSA];

  it('deduplica el mismo kill llegado por varios feeds', () => {
    // Un kill de 4 participantes llega 4 veces, una por cada feed consultado.
    const repetidos = [KILL_GROG, KILL_GROG, KILL_GROG, KILL_GROG];
    const nuevos = eventosNuevos(repetidos, killboardConParty(), INICIO_SESION);
    assert.equal(nuevos.length, 1);
  });

  it('no vuelve a registrar lo que ya está guardado', () => {
    const kb = killboardConParty();
    kb.eventos = eventosNuevos(crudos, kb, INICIO_SESION);
    assert.equal(kb.eventos.length, 3);
    assert.equal(eventosNuevos(crudos, kb, INICIO_SESION).length, 0);
  });

  it('descarta lo anterior al inicio de la sesión', () => {
    const nuevos = eventosNuevos([MUERTE_ANTIGUA, ...crudos], killboardConParty(), INICIO_SESION);
    assert.equal(nuevos.length, 3);
    assert.ok(!nuevos.some((e) => e.id === MUERTE_ANTIGUA.EventId));
  });

  it('devuelve los eventos en orden cronológico', () => {
    const desordenados = [KILL_MBESSA, KILL_GROG, KILL_AWAY];
    const nuevos = eventosNuevos(desordenados, killboardConParty(), INICIO_SESION);
    assert.deepEqual(
      nuevos.map((e) => e.victima),
      ['xxxxGRoGxxxX', 'Awayterewan', 'MBessa'],
    );
  });

  it('ignora un TimeStamp que no se puede leer', () => {
    const roto: EventoCrudo = { ...KILL_GROG, EventId: 1, TimeStamp: 'no-es-una-fecha' };
    assert.equal(eventosNuevos([roto], killboardConParty(), INICIO_SESION).length, 0);
  });
});

describe('resumenKillboard', () => {
  const kb = killboardConParty();
  kb.eventos = eventosNuevos([KILL_GROG, KILL_AWAY, KILL_MBESSA], kb, INICIO_SESION);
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
    const conMuerte = killboardConParty();
    conMuerte.eventos = eventosNuevos([MUERTE_ANTIGUA], conMuerte, 0);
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
  const nuestros = nombresDeLaParty(killboardConParty());

  it('en un kill enseña la guild de la víctima', () => {
    const d = embedEvento(aEvento(KILL_GROG, nuestros)).toJSON();
    assert.match(d.title ?? '', /⚔️ Poakk ▸ xxxxGRoGxxxX/);
    assert.match(d.description ?? '', /Víctima de \*\*Mist WolveSs\*\*/);
    assert.match(d.description ?? '', /T6\.1 · 2H Dualcrossbow Hell/);
  });

  it('en una muerte enseña quién nos mató, no nuestra propia guild', () => {
    const muerte = aEvento(
      { ...MUERTE_ANTIGUA, Killer: jugador('IMBULE4KA', 1502, { GuildName: 'Deus Vult' }) },
      nuestros,
    );
    const d = embedEvento(muerte).toJSON();
    assert.match(d.description ?? '', /Nos mató \*\*Deus Vult\*\*/);
    assert.doesNotMatch(d.description ?? '', /SmoKings/);
  });

  it('sobrevive a un evento sin arma ni guild', () => {
    const pelado = aEvento(
      { ...KILL_GROG, Victim: jugador('Desnudo', 0) },
      nuestros,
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
    kb.eventos = eventosNuevos([KILL_GROG, KILL_AWAY, KILL_MBESSA], kb, INICIO_SESION);
    const campos = camposKillboard(actividad(kb));

    const killboard = campos.find((c) => c.name.includes('Killboard'));
    assert.match(killboard?.value ?? '', /\*\*3\*\* kills/);
    assert.match(killboard?.value ?? '', /\*\*0\*\* muertes/);
    assert.match(killboard?.value ?? '', /\*\*2\*\* batallas/);

    const fama = campos.find((c) => c.name.includes('Fama'));
    assert.match(fama?.value ?? '', /\+393\.489/);

    const tabla = campos.find((c) => c.name.includes('Por miembro'));
    assert.match(tabla?.value ?? '', /Poakk\s+3K 0M/);
  });

  it('pone el singular cuando solo hubo una cosa de cada', () => {
    const kb = killboardConParty();
    kb.eventos = eventosNuevos([KILL_GROG, MUERTE_ANTIGUA], kb, 0);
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
    const tabla = campos.find((c) => c.name.includes('Por miembro'));
    assert.match(tabla?.value ?? '', /Sin kills ni muertes/);
  });

  it('respeta el límite de 1024 caracteres por campo', () => {
    const kb = killboardConParty();
    kb.eventos = eventosNuevos([KILL_GROG, KILL_AWAY, KILL_MBESSA], kb, INICIO_SESION);
    for (const c of camposKillboard(actividad(kb))) {
      assert.ok(c.value.length <= 1024, `campo "${c.name}" se pasa del límite`);
    }
  });
});
