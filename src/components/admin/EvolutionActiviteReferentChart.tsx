"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

type Referent = { id: string; nom: string };
type Point = { semaine: string; valeur: number };

function formatSemaineCourte(iso: string): string {
  const [, mois, jour] = iso.split("-");
  return `${jour}/${mois}`;
}

// Même construction SVG à la main que GraphiqueEvolution
// (EvolutionActiviteChart.tsx) et GraphiqueNotesDansLeTemps
// (NotesElevesTable.tsx) : une seule teinte, une seule série (nombre de
// validations par semaine pour le référent choisi).
function pasGraduation(maxValeur: number): number {
  const brut = Math.max(maxValeur, 1) / 4;
  const puissance = 10 ** Math.floor(Math.log10(Math.max(brut, 1)));
  const candidats = [1, 2, 5, 10].map((c) => c * puissance);
  return candidats.find((c) => c >= brut) ?? candidats[candidats.length - 1];
}

function GraphiqueEvolutionReferent({ points }: { points: Point[] }) {
  const [survol, setSurvol] = useState<number | null>(null);

  const largeur = 760;
  const hauteur = 220;
  const marge = { haut: 16, bas: 32, gauche: 36, droite: 12 };
  const zoneW = largeur - marge.gauche - marge.droite;
  const zoneH = hauteur - marge.haut - marge.bas;

  const maxValeur = Math.max(...points.map((p) => p.valeur), 0);
  const pas = pasGraduation(maxValeur);
  const maxY = Math.max(Math.ceil(maxValeur / pas) * pas, pas);

  const xPour = (i: number) => (points.length > 1 ? (i / (points.length - 1)) * zoneW : zoneW / 2);
  const yPour = (v: number) => zoneH - (v / maxY) * zoneH;

  const graduationsY = useMemo(() => {
    const vs: number[] = [];
    for (let v = 0; v <= maxY; v += pas) vs.push(v);
    return vs;
  }, [maxY, pas]);

  const pasLabel = Math.max(1, Math.ceil(points.length / 10));

  if (points.length === 0) return <p>Aucune donnée.</p>;

  const chemin = points.map((p, i) => `${i === 0 ? "M" : "L"}${xPour(i)},${yPour(p.valeur)}`).join(" ");
  const aire = `${chemin} L${xPour(points.length - 1)},${zoneH} L${xPour(0)},${zoneH} Z`;

  return (
    <svg
      viewBox={`0 0 ${largeur} ${hauteur}`}
      role="img"
      aria-label="Sessions validées par semaine pour ce référent"
      style={{ width: "100%", height: "auto" }}
    >
      <g transform={`translate(${marge.gauche},${marge.haut})`}>
        {graduationsY.map((v) => (
          <g key={v}>
            <line x1={0} x2={zoneW} y1={yPour(v)} y2={yPour(v)} stroke="var(--couleur-bordure)" strokeWidth={1} />
            <text x={-8} y={yPour(v)} textAnchor="end" dominantBaseline="middle" fontSize={11} fill="var(--couleur-texte-discret)">
              {v}
            </text>
          </g>
        ))}

        <path d={aire} fill="var(--couleur-accent-fond)" />
        <path d={chemin} fill="none" stroke="var(--couleur-primaire)" strokeWidth={2} />

        {points.map((p, i) =>
          i % pasLabel === 0 ? (
            <text key={p.semaine} x={xPour(i)} y={zoneH + 18} textAnchor="middle" fontSize={10} fill="var(--couleur-texte-discret)">
              {formatSemaineCourte(p.semaine)}
            </text>
          ) : null
        )}

        {points.map((p, i) => (
          <circle
            key={p.semaine}
            cx={xPour(i)}
            cy={yPour(p.valeur)}
            r={survol === i ? 5 : 3.5}
            fill="var(--couleur-primaire)"
            stroke="var(--couleur-surface)"
            strokeWidth={1.5}
            onMouseEnter={() => setSurvol(i)}
            onMouseLeave={() => setSurvol(null)}
          />
        ))}

        {survol !== null && (
          <g
            transform={`translate(${Math.min(Math.max(xPour(survol) - 65, 0), zoneW - 130)},${Math.max(
              yPour(points[survol].valeur) - 34,
              0
            )})`}
          >
            <rect width={130} height={28} rx={4} fill="var(--couleur-surface)" stroke="var(--couleur-bordure)" />
            <text x={8} y={12} fontSize={11} fill="var(--couleur-texte)">
              Semaine du {formatSemaineCourte(points[survol].semaine)}
            </text>
            <text x={8} y={24} fontSize={10} fill="var(--couleur-texte-discret)">
              {points[survol].valeur}
            </text>
          </g>
        )}
      </g>
    </svg>
  );
}

export function EvolutionActiviteReferentChart({
  referents,
  referentIdActuel,
  cloturesParSemaine,
}: {
  referents: Referent[];
  referentIdActuel: string;
  cloturesParSemaine: Point[];
}) {
  const router = useRouter();
  return (
    <div>
      <label>
        Référent
        <select
          value={referentIdActuel}
          onChange={(e) => router.push(`/admin/statistiques/evolution-activite-referents?referentId=${e.target.value}`)}
        >
          {referents.map((r) => (
            <option key={r.id} value={r.id}>
              {r.nom}
            </option>
          ))}
        </select>
      </label>

      <GraphiqueEvolutionReferent points={cloturesParSemaine} />
    </div>
  );
}
