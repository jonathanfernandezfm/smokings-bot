/**
 * Cola de exclusión mutua por clave. Evita que dos clics simultáneos sobre la
 * misma actividad se pisen: leer estado → modificar → guardar no es atómico
 * porque hay `await` de por medio.
 */
interface Entrada {
  cadena: Promise<unknown>;
  pendientes: number;
}

const colas = new Map<string, Entrada>();

export function conBloqueo<T>(clave: string, tarea: () => Promise<T>): Promise<T> {
  const entrada = colas.get(clave) ?? { cadena: Promise.resolve(), pendientes: 0 };
  entrada.pendientes++;
  colas.set(clave, entrada);

  const resultado = entrada.cadena.then(tarea, tarea);

  // La cadena nunca se rompe: absorbemos el error para que la siguiente tarea corra.
  entrada.cadena = resultado.then(
    () => undefined,
    () => undefined,
  );

  void entrada.cadena.then(() => {
    entrada.pendientes--;
    if (entrada.pendientes === 0 && colas.get(clave) === entrada) colas.delete(clave);
  });

  return resultado;
}
