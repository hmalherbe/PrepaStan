"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

type Classe = { id: string; nom: string };
type Option = { id: string; nom: string };
type NoteLigne = {
  eleveId: string;
  eleveNom: string;
  disciplineId: string;
  disciplineNom: string;
  valeur: number;
};

function moyenne(vs: number[]): number {
  return vs.reduce((a, b) => a + b, 0) / (vs.length || 1);
}

// Barre divergente (un sens = au-dessus de la moyenne, l'autre = en
// dessous) : seul cas de ce dossier où deux teintes sont légitimes sur une
// même mesure, puisqu'il ne s'agit jamais d'encoder une catégorie mais la
// POLARITÉ d'un même écart (voir .barre-piste-divergente/.barre-remplissage-
// positif/negatif dans globals.css) — jamais le rouge "erreur" réservé aux
// échecs ailleurs dans l'appli : un écart négatif n'est pas une panne, juste
// un signal à surveiller (--couleur-attente).
function BarreDivergente({ ecart, maxAbs }: { ecart: number; maxAbs: number }) {
  const pourcentage = maxAbs > 0 ? Math.min((Math.abs(ecart) / maxAbs) * 50, 50) : 0;
  const positif = ecart >= 0;
  return (
    <div className="barre-piste-divergente">
      <div
        className={positif ? "barre-remplissage-positif" : "barre-remplissage-negatif"}
        style={positif ? { left: "50%", width: `${pourcentage}%` } : { right: "50%", width: `${pourcentage}%` }}
      />
    </div>
  );
}

export function EcartMoyenneClasseChart({
  classes,
  classeIdActuelle,
  disciplines,
  notes,
}: {
  classes: Classe[];
  classeIdActuelle: string;
  disciplines: Option[];
  notes: NoteLigne[];
}) {
  const router = useRouter();
  const [filtreDiscipline, setFiltreDiscipline] = useState("");

  // Moyenne de la classe par discipline, calculée sur TOUTES les notes
  // (jamais filtrée) : c'est la référence par rapport à laquelle chaque
  // note individuelle est comparée, qu'on affiche ensuite "toutes
  // disciplines" ou une seule en particulier.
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

  // Écart de chaque note à la moyenne de SA discipline (jamais à une
  // moyenne globale toutes disciplines confondues, qui n'aurait aucun sens
  // vu les barèmes différents) — puis moyenne de ces écarts par étudiant,
  // ce qui reste cohérent même en vue "Toutes les disciplines" (chaque note
  // y est déjà normalisée par rapport à son propre groupe avant d'être
  // agrégée).
  const parEleve = useMemo(() => {
    const groupes = new Map<string, { eleveNom: string; ecarts: number[] }>();
    for (const n of notesFiltrees) {
      const moyenneDiscipline = moyenneParDiscipline.get(n.disciplineId) ?? n.valeur;
      const entree = groupes.get(n.eleveId) ?? { eleveNom: n.eleveNom, ecarts: [] };
      entree.ecarts.push(n.valeur - moyenneDiscipline);
      groupes.set(n.eleveId, entree);
    }
    return [...groupes.entries()]
      .map(([eleveId, { eleveNom, ecarts }]) => ({
        eleveId,
        eleveNom,
        nbNotes: ecarts.length,
        ecartMoyen: moyenne(ecarts),
      }))
      .sort((a, b) => a.ecartMoyen - b.ecartMoyen); // du plus en difficulté au plus en avance
  }, [notesFiltrees, moyenneParDiscipline]);

  const maxAbsEcart = useMemo(() => Math.max(...parEleve.map((e) => Math.abs(e.ecartMoyen)), 0.1), [parEleve]);

  return (
    <div>
      <label>
        Classe
        <select
          value={classeIdActuelle}
          onChange={(e) => router.push(`/admin/statistiques/ecart-moyenne-classe?classeId=${e.target.value}`)}
        >
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nom}
            </option>
          ))}
        </select>
      </label>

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
        Écart de la moyenne de chaque étudiant à la moyenne de la classe, discipline par discipline (une note
        d&apos;Anglais se compare à la moyenne de la classe en Anglais, jamais à celle d&apos;une autre matière).
        Un étudiant sans note pour ce filtre n&apos;apparaît pas ci-dessous.
      </p>

      {parEleve.length === 0 ? (
        <p>Aucune note pour ce filtre.</p>
      ) : (
        <div className="graphique-barres">
          {parEleve.map((e) => (
            <div className="barre-ligne" key={e.eleveId}>
              <span>{e.eleveNom}</span>
              <BarreDivergente ecart={e.ecartMoyen} maxAbs={maxAbsEcart} />
              <span className="barre-valeur">
                {e.ecartMoyen >= 0 ? "+" : ""}
                {e.ecartMoyen.toFixed(1)} ({e.nbNotes} note{e.nbNotes > 1 ? "s" : ""})
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
