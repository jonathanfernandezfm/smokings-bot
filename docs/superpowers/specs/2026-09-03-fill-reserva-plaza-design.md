# FILL reserva plaza

## Objetivo

`FILL` significa que una persona acepta cualquier rol. Cada persona en `FILL`
reserva una plaza libre de la party aunque siga apareciendo bajo `FILL` hasta que
el líder le asigne un puesto concreto.

## Reglas de capacidad

- Los ocupantes de puestos siguen siendo los titulares de la party.
- La ocupación efectiva para decidir si pueden entrar más personas es
  `titulares + personas en FILL`, limitada conceptualmente al cupo total.
- Si la ocupación efectiva alcanza el cupo total, una nueva persona que elija
  un puesto entra en la `COLA` de ese puesto, aunque ese puesto tenga cupo
  nominal libre.
- `FILL` continúa sin límite. Si hay más personas en `FILL` que plazas libres,
  solo las primeras por orden FIFO tienen una plaza reservada; las restantes
  esperan dentro de `FILL`.
- Mover a una persona de `FILL` a un puesto libre convierte su reserva genérica
  en una plaza ocupada y no altera la ocupación efectiva.

## Prioridad al liberarse una plaza

Una plaza recién liberada sigue reservada para la primera persona de `FILL`
que aún no estuviera cubierta por otra plaza disponible. Por tanto,
`siguienteParaHueco` no ofrecerá el puesto a su cola específica mientras la
capacidad libre esté reservada por `FILL`. La persona de `FILL` no se asigna
automáticamente: el líder elige su puesto desde **Gestionar party**.

Cuando haya más plazas libres que personas en `FILL`, el exceso sí se puede
ofrecer a la cola específica del puesto.

## Colocación manual del líder

La reserva frena a quien se apunta solo y al ofrecimiento automático del hueco,
no al líder. Desde **Gestionar party**, asignar un puesto a alguien ignora la
reserva genérica de `FILL`: decidir quién se queda esa plaza es exactamente lo
que el líder está haciendo. El cupo del puesto sí se respeta, así que si el
puesto está completo la persona sigue yendo a su `COLA`. El filler desplazado
permanece en `FILL` esperando la siguiente plaza.

## Estado y avisos

La party se considera llena cuando `titulares + FILL` alcanza el cupo total.
Esto activa el estado y aviso de party completa aunque todavía quede pendiente
que el líder coloque a los fillers en puestos concretos. Si alguien sale y la
ocupación efectiva baja del cupo, la party vuelve a estar abierta.

## Compatibilidad

- `titulares()` no incluirá `FILL`, porque los fillers aún no tienen rol y no
  deben entrar en splits, pings de inicio ni killboard.
- La representación persistida no cambia: `fill` continúa siendo `string[]` y
  `cola` conserva sus entradas por puesto.
- La prioridad temporal para invitados se mantiene. Un invitado puede entrar en
  `FILL`; su reserva se contabiliza igual que la de cualquier otro filler.

## Pruebas

Las pruebas cubrirán:

1. Un filler reserva la última plaza y el siguiente candidato va a `COLA`.
2. La party queda llena por la suma de titulares y `FILL`.
3. Un hueco no se ofrece a la cola específica si está reservado por `FILL`.
4. Sí se ofrece a la cola cuando sobran huecos después de cubrir `FILL`.
5. Asignar al filler a un puesto mantiene la ocupación efectiva y lo elimina de
   `FILL`.
6. El líder puede colocar a mano a alguien de la `COLA` en una plaza reservada
   por `FILL`, pero no por encima del cupo del puesto.
