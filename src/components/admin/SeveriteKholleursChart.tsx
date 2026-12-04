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
  // dessous plus sévèrement. Conserve aussi le détail par discipline (pas
  // seulement l'écart agrégé) pour l'infobulle ci-dessous : sans ça,
  // impossible de voir qu'un écart global modéré peut cacher une discipline
  // très sévère compensée par une autre très généreuse.
  const parKholleur = useMemo(() => {
    const groupes = new Map<
      string,
      { kholleurNom: string; ecarts: number[]; parDiscipline: Map<string, { disciplineNom: string; valeurs: number[] }> }
    >();
    for (const n of notesFiltrees) {
      const moyenneDiscipline = moyenneParDiscipline.get(n.disciplineId) ?? n.valeur;
      const entree = groupes.get(n.kholleurId) ?? {
        kholleurNom: n.kholleurNom,
        ecarts: [],
        parDiscipline: new Map<string, { disciplineNom: string; valeurs: number[] }>(),
      };
      entree.ecarts.push(n.valeur - moyenneDiscipline);
      const entreeDiscipline = entree.parDiscipline.get(n.disciplineId) ?? { disciplineNom: n.disciplineNom, valeurs: [] };
      entreeDiscipline.valeurs.push(n.valeur);
      entree.parDiscipline.set(n.disciplineId, entreeDiscipline);
      groupes.set(n.kholleurId, entree);
    }
    return [...groupes.entries()]
      .map(([kholleurId, { kholleurNom, ecarts, parDiscipline }]) => ({
        kholleurId,
        kholleurNom,
        nbNotes: ecarts.length,
        ecartMoyen: moyenne(ecarts),
        detailDisciplines: [...parDiscipline.entries()]
          .map(([disciplineId, { disciplineNom, valeurs }]) => ({
            disciplineNom,
            nbNotes: valeurs.length,
            moyenneReelle: moyenne(valeurs),
            moyenneDiscipline: moyenneParDiscipline.get(disciplineId) ?? moyenne(valeurs),
          }))
          .sort((a, b) => a.disciplineNom.localeCompare(b.disciplineNom)),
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
            <div className="barre-ligne barre-ligne-avec-infobulle" key={k.kholleurId}>
              <span>{k.kholleurNom}</span>
              <BarreDivergente ecart={k.ecartMoyen} maxAbs={maxAbsEcart} />
              <span className="barre-valeur">
                {k.ecartMoyen >= 0 ? "+" : ""}
                {k.ecartMoyen.toFixed(1)} ({k.nbNotes} note{k.nbNotes > 1 ? "s" : ""})
              </span>
              <div className="infobulle-detail">
                <strong>{k.kholleurNom}</strong>
                <table>
                  <thead>
                    <tr>
                      <th>Discipline</th>
                      <th>Notes</th>
                      <th>Sa moyenne</th>
                      <th>Moy. discipline</th>
                      <th>Écart</th>
                    </tr>
                  </thead>
                  <tbody>
                    {k.detailDisciplines.map((d) => {
                      const ecart = d.moyenneReelle - d.moyenneDiscipline;
                      return (
                        <tr key={d.disciplineNom}>
                          <td>{d.disciplineNom}</td>
                          <td>{d.nbNotes}</td>
                          <td>{d.moyenneReelle.toFixed(1)}/20</td>
                          <td>{d.moyenneDiscipline.toFixed(1)}/20</td>
                          <td>
                            {ecart >= 0 ? "+" : ""}
                            {ecart.toFixed(1)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
