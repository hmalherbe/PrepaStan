"use client";

import { useMemo, useState } from "react";
import { BarreDivergente } from "@/components/admin/BarreDivergente";

type Option = { id: string; nom: string };
type NoteLigne = {
  kholleurId: string;
  kholleurNom: string;
  disciplineId: string;
  disciplineNom: string;
  valeur: number;
};

function moyenne(vs: number[]): number {
  return vs.reduce((a, b) => a + b, 0) / (vs.length || 1);
}

export function SeveriteKholleursChart({ disciplines, notes }: { disciplines: Option[]; notes: NoteLigne[] }) {
  const [filtreDiscipline, setFiltreDiscipline] = useState("");

  // Moyenne par discipline calculée sur TOUTES les notes (jamais filtrée) :
  // référence par rapport à laquelle chaque note individuelle est comparée,
  // qu'on affiche ensuite "toutes disciplines" ou une seule en particulier
  // — même principe que EcartMoyenneClasseChart, ici au niveau khôlleur
  // plutôt qu'étudiant.
  const moyenneParDiscipline = useMemo(() => {
    const parDiscipline = new Map<string, number[]>();
    for (const n of notes) {
      const liste = parDiscipline.get(n.disciplineId) ?? [];
      liste.push(n.valeur);
      parDiscipline.set(n.disciplineId, liste);
    }
    return new Map([...parDiscipline.entries()].map(([id, vs]) => [id, moyenne(vs)]));
  }, [notes]);

  const notesFiltrees = useMemo(
    () => (filtreDiscipline ? notes.filter((n) => n.disciplineId === filtreDiscipline) : notes),
    [notes, filtreDiscipline]
  );

  // Écart de chaque note à la moyenne de SA discipline (jamais une moyenne
  // toutes disciplines confondues) — puis moyenne de ces écarts par
  // khôlleur : un khôlleur nettement au-dessus de la moyenne note plus
  // généreusement que ses pairs sur la même discipline, un khôlleur en
  // dessous plus sévèrement.
  const parKholleur = useMemo(() => {
    const groupes = new Map<string, { kholleurNom: string; ecarts: number[] }>();
    for (const n of notesFiltrees) {
      const moyenneDiscipline = moyenneParDiscipline.get(n.disciplineId) ?? n.valeur;
      const entree = groupes.get(n.kholleurId) ?? { kholleurNom: n.kholleurNom, ecarts: [] };
      entree.ecarts.push(n.valeur - moyenneDiscipline);
      groupes.set(n.kholleurId, entree);
    }
    return [...groupes.entries()]
      .map(([kholleurId, { kholleurNom, ecarts }]) => ({
        kholleurId,
        kholleurNom,
        nbNotes: ecarts.length,
        ecartMoyen: moyenne(ecarts),
      }))
      .sort((a, b) => a.ecartMoyen - b.ecartMoyen); // du plus sévère au plus généreux
  }, [notesFiltrees, moyenneParDiscipline]);

  const maxAbsEcart = useMemo(() => Math.max(...parKholleur.map((k) => Math.abs(k.ecartMoyen)), 0.1), [parKholleur]);

  return (
    <div>
      <div style={{ margin: "12px 0" }}>
        <label>
          Discipline
          <select value={filtreDiscipline} onChange={(e) => setFiltreDiscipline(e.target.value)}>
            <option value="">Toutes les disciplines</option>
            {disciplines.map((d) => (
              <option key={d.id} value={d.id}>
                {d.nom}
              </option>
            ))}
          </select>
        </label>
      </div>

      <p style={{ color: "var(--couleur-texte-discret)", fontSize: "0.9rem" }}>
        Écart de la moyenne des notes données par chaque khôlleur à la moyenne de sa discipline (toutes classes
        confondues), discipline par discipline (jamais une moyenne toutes matières confondues, les barèmes
        différant). Un khôlleur nettement en dessous note plus sévèrement que ses pairs, nettement au-dessus plus
        généreusement — ni bon ni mauvais signe en soi, juste un écart à regarder au cas par cas.
      </p>

      {parKholleur.length === 0 ? (
        <p>Aucune note pour ce filtre.</p>
      ) : (
        <div className="graphique-barres">
          {parKholleur.map((k) => (
            <div className="barre-ligne" key={k.kholleurId}>
              <span>{k.kholleurNom}</span>
              <BarreDivergente ecart={k.ecartMoyen} maxAbs={maxAbsEcart} />
              <span className="barre-valeur">
                {k.ecartMoyen >= 0 ? "+" : ""}
                {k.ecartMoyen.toFixed(1)} ({k.nbNotes} note{k.nbNotes > 1 ? "s" : ""})
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
