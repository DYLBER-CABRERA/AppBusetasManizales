"use client";
import { useState } from "react";
import { CircleMarker, Tooltip } from "react-leaflet";
import MapaBaseInterno from "@/componentes/MapaBaseInterno";
import type { BusetaVivo, EstadoDemo } from "@/lib/demo";
import { horaBogota } from "@/lib/fechas";

export type DetalleBuseta = EstadoDemo["busetas"][number];

type Props = {
  busetas: BusetaVivo[];
  /** Turno vigente de cada buseta (de `GET /demo/estado`), por "empresa|número lateral". */
  detalles?: Map<string, DetalleBuseta>;
};

export const claveDetalle = (empresa: string, numero: string) => `${empresa}|${numero}`;

function Fila({ titulo, valor }: { titulo: string; valor: string }) {
  return (
    <div className="flex gap-2">
      <span className="font-semibold">{titulo}:</span>
      <span>{valor}</span>
    </div>
  );
}

/**
 * Amarillo = buseta en vivo. Sin señal: círculo vacío con borde rojo ladrillo y la palabra en la etiqueta.
 * Al pasar el puntero (o tocar) una buseta, su etiqueta se amplía con número, empresa, ruta, conductor, placa, turno,
 * velocidad y hora del último reporte.
 */
export default function MapaDemoInterno({ busetas, detalles }: Props) {
  const [activa, setActiva] = useState<string | null>(null);

  return (
    <MapaBaseInterno alto={380}>
      {busetas.map((b) => {
        const sinSenal = b.estado === "sin_senal";
        const abierta = activa === b.busetaId;
        const d = detalles?.get(claveDetalle(b.empresa, b.numeroLateral));
        const ruta = d?.ruta ? `${d.ruta}${d.codigoPublico ? ` · ${d.codigoPublico}` : ""}` : null;
        const turno = d?.horaSalida ? `${d.horaSalida} – ${d.horaFin ?? "sin hora de fin"}` : null;
        return (
          <CircleMarker
            key={b.busetaId}
            center={[b.lat, b.lng]}
            radius={abierta ? 13 : 10}
            bubblingMouseEvents={false}
            eventHandlers={{
              mouseover: () => setActiva(b.busetaId),
              mouseout: () => setActiva((a) => (a === b.busetaId ? null : a)),
              click: () => setActiva((a) => (a === b.busetaId ? null : b.busetaId)),
            }}
            pathOptions={
              sinSenal
                ? { color: "#a8392b", weight: 3, fillColor: "#ffffff", fillOpacity: 0.5, dashArray: "4 3" }
                : { color: "#13271e", weight: 2, fillColor: "#f6c500", fillOpacity: 1 }
            }
          >
            <Tooltip permanent direction="top" offset={[0, -8]} className={abierta ? "z-[1000]" : undefined}>
              {abierta ? (
                <div className="space-y-0.5 text-xs leading-snug" role="status">
                  <p className="text-sm font-bold">
                    Buseta {b.numeroLateral}
                    {sinSenal ? " · sin señal" : " · en vivo"}
                  </p>
                  <Fila titulo="Empresa" valor={b.empresa} />
                  <Fila titulo="Ruta" valor={ruta ?? "Sin dato"} />
                  <Fila titulo="Conductor" valor={d?.conductor ?? "Sin asignar"} />
                  {d?.placa ? <Fila titulo="Placa" valor={d.placa} /> : null}
                  <Fila titulo="Turno" valor={turno ?? "Sin dato"} />
                  <Fila titulo="Velocidad" valor={b.velocidadKmh != null ? `${Math.round(b.velocidadKmh)} km/h` : "Sin dato"} />
                  <Fila titulo="Último reporte" valor={horaBogota(b.reportadaEn)} />
                </div>
              ) : (
                <>
                  {b.numeroLateral}
                  {sinSenal ? " · sin señal" : ""}
                </>
              )}
            </Tooltip>
          </CircleMarker>
        );
      })}
    </MapaBaseInterno>
  );
}
