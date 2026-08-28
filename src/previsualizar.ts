/**
 * Vista previa por consola de cómo queda cada plantilla publicada, sin
 * necesidad de conectarse a Discord.
 *
 *   npm run preview            → todas las plantillas
 *   npm run preview grupales   → solo esa
 */
import 'dotenv/config';

// Valores ficticios para poder renderizar sin un .env completo.
const RELLENO: Record<string, string> = {
  DISCORD_TOKEN: 'preview',
  DISCORD_CLIENT_ID: '000000000000000001',
  GUILD_ID: '000000000000000002',
  CANAL_ACTIVIDADES_ID: '000000000000000003',
  ROL_MIEMBRO_ID: '000000000000000004',
  ROL_INVITADO_ID: '000000000000000005',
};
for (const [k, v] of Object.entries(RELLENO)) process.env[k] ??= v;

const { listarTipos } = await import('./tiposActividad.js');
const { crearActividad, registrarSplit, unirse } = await import('./core/actividad.js');
const { renderMensajePrincipal } = await import('./core/render.js');

const filtro = process.argv[2]?.toLowerCase();
const tipos = listarTipos().filter((t) => !filtro || t.id.includes(filtro));

if (tipos.length === 0) {
  console.error(`No hay ninguna plantilla que coincida con "${filtro}".`);
  process.exit(1);
}

const USUARIOS = [
  '111111111111111111',
  '222222222222222222',
  '333333333333333333',
  '444444444444444444',
];

for (const tipo of tipos) {
  const a = crearActividad({
    tipo,
    guildId: '000000000000000002',
    canalId: '000000000000000003',
    liderId: USUARIOS[0]!,
  });
  a.hiloId = '000000000000000009';
  a.invitadoPingeado = tipo.pingInvitadoInicial ?? false;

  // Un par en sus puestos, uno en FILL y otro que pide un puesto ya lleno
  // (acaba en la COLA), para ver las dos listas.
  const primeros = a.puestos.slice(0, 2);
  primeros.forEach((p, idx) => unirse(a, USUARIOS[idx]!, p.id));
  unirse(a, USUARIOS[3]!, 'fill');
  unirse(a, USUARIOS[2]!, a.puestos[0]!.id);
  registrarSplit(a, { total: 30_000_000, personas: 7, registradoPor: USUARIOS[0]! });

  console.log(`\n${'═'.repeat(70)}\n  ${tipo.id}  (${tipo.nombre})\n${'═'.repeat(70)}`);
  const salida = renderMensajePrincipal(a);
  console.log(salida);
  console.log(`\n[${salida.length}/2000 caracteres]`);
}
