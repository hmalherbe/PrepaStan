import { notFound } from "next/navigation";
import { requirePageSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { PlanningReview } from "@/components/admin/PlanningReview";

// Tri "naturel" du nom de salle : découpe en segments alternant texte et
// nombre ("Salle L2" -> ["Salle L", "2"]) et compare segment par segment,
// numériquement quand les deux côtés sont des nombres, textuellement sinon.
// Un simple "premier nombre trouvé dans le nom" (ancienne version) faisait
// collisionner deux salles différentes dès qu'elles partageaient un même
// chiffre (ex. "Salle L2" et "Parloir 2" valaient toutes les deux 2) : le
// tri retombait alors sur l'heure comme critère suivant, entremêlant les
// khôlleurs de salles pourtant distinctes. Ce découpage évite la collision
// (les segments textuels "Salle L" et "Parloir " diffèrent) tout en gardant
// l'intérêt du tri numérique au sein d'une même famille de noms ("Salle 2"
// avant "Salle 10", pas l'inverse comme en tri alphabétique pur).
function comparerSalles(nomA: string, nomB: string): number {
  const segmentsA = nomA.match(/\d+|\D+/g) ?? [];
  const segmentsB = nomB.match(/\d+|\D+/g) ?? [];
  const longueur = Math.max(segmentsA.length, segmentsB.length);
  for (let i = 0; i < longueur; i++) {
    const segA = segmentsA[i] ?? "";
    const segB = segmentsB[i] ?? "";
    if (segA === segB) continue;
    const nombreA = Number(segA);
    const nombreB = Number(segB);
    if (segA !== "" && segB !== "" && !Number.isNaN(nombreA) && !Number.isNaN(nombreB)) {
      return nombreA - nombreB;
    }
    return segA.localeCompare(segB);
  }
  return 0;
}

export default async function PlanningReviewPage({
  params,
}: {
  params: Promise<{ classeId: string; semaine: string }>;
}) {
  await requirePageSession(["ADMIN"]);
  const { classeId, semaine: semaineParam } = await params;
  const semaine = Number(semaineParam);

  const classe = await prisma.classe.findUnique({ where: { id: classeId } });
  if (!classe) notFound();

  const sessions = await prisma.sessionKholle.findMany({
    where: { classeId, semaine },
    include: {
      discipline: true,
      creneaux: {
        include: {
          kholleur: true,
          salle: true,
          passages: { include: { eleve: true }, orderBy: { ordre: "asc" } },
        },
        orderBy: [{ date: "asc" }, { heureDebut: "asc" }],
      },
    },
  });

  const disciplineIds = [...new Set(sessions.map((s) => s.disciplineId))];

  const [kholleurs, salles, dispenses] = await Promise.all([
    prisma.utilisateur.findMany({ where: { roles: { has: "KHOLLEUR" } }, orderBy: { nom: "asc" } }),
    prisma.salle.findMany({ orderBy: { nom: "asc" } }),
    // Élèves dispensés d'une des disciplines de cette semaine (voir
    // EleveDispense dans schema.prisma) : n'apparaissent dans aucun
    // créneau (exclus par le solveur, voir solver.py), donc affichés à
    // part pour que leur absence ne ressemble pas à un oubli.
    disciplineIds.length > 0
      ? prisma.eleveDispense.findMany({
          where: { disciplineId: { in: disciplineIds }, eleve: { classeId } },
          include: { eleve: { select: { nom: true, prenom: true } }, discipline: { select: { nom: true } } },
          orderBy: [{ discipline: { nom: "asc" } }, { eleve: { nom: "asc" } }],
        })
      : Promise.resolve([]),
  ]);

  const dispensesParDiscipline = new Map<string, string[]>();
  for (const d of dispenses) {
    const liste = dispensesParDiscipline.get(d.discipline.nom) ?? [];
    liste.push(`${d.eleve.prenom} ${d.eleve.nom}`);
    dispensesParDiscipline.set(d.discipline.nom, liste);
  }

  // Brouillon si AU MOINS UNE discipline de la semaine n'est pas encore
  // publiée — pas seulement si elles le sont toutes : sinon une discipline
  // publiée pendant qu'une autre vient d'être (re)générée masque à tort les
  // boutons "Publier"/"Annuler" pour cette dernière (même logique que
  // `publie` dans l'écran Historique, qui lui ne s'était pas trompé).
  const estBrouillon = sessions.some((s) => s.statut === "PLANIFICATION");

  const creneaux = sessions
    .flatMap((s) =>
      s.creneaux.map((c) => ({
        id: c.id,
        discipline: s.discipline.nom,
        estLangueVivante: s.discipline.estLangueVivante,
        jour: c.date.toISOString().slice(0, 10),
        heureDebutPreparation: c.heureDebutPreparation,
        heureDebut: c.heureDebut,
        heureFin: c.heureFin,
        kholleurId: c.kholleurId,
        kholleurNom: `${c.kholleur.prenom} ${c.kholleur.nom}`,
        salleId: c.salleId,
        salleNom: c.salle.nom,
        eleves: c.passages.map((p) => ({
          passageId: p.id,
          eleveId: p.eleveId,
          nom: `${p.eleve.prenom} ${p.eleve.nom}`,
        })),
        sessionCloturee: s.statut === "CLOTUREE",
      }))
    )
    // Toutes les sessions (une par discipline) sont fusionnées ici : sans ce
    // tri, les lignes s'entremêlent au sein d'une même journée au gré du nom
    // des kholleurs. Tri par jour, puis par numéro de salle (pour regrouper
    // les khôlles d'une même salle, quelle que soit la discipline), puis
    // heure de khôlle, discipline et kholleur en tiebreakers pour un ordre
    // stable au sein d'une même salle.
    .sort(
      (a, b) =>
        a.jour.localeCompare(b.jour) ||
        comparerSalles(a.salleNom, b.salleNom) ||
        a.heureDebut.localeCompare(b.heureDebut) ||
        a.discipline.localeCompare(b.discipline) ||
        a.kholleurNom.localeCompare(b.kholleurNom)
    );

  return (
    <main className="container">
      {/* Masqué à l'impression (voir PlanningReview.tsx) : ce titre partagerait
          sinon le budget vertical de la 1re page avec le premier jour imprimé
          — repris à l'identique dans le titre de chaque jour, pour que tous
          les jours (y compris le premier) disposent d'une page pleine. */}
      <h1 className="no-print">
        {classe.nom} · Semaine {semaine}
      </h1>
      <PlanningReview
        classeId={classeId}
        classeNom={classe.nom}
        semaine={semaine}
        dateDebutSemaine={sessions[0]?.dateDebut.toISOString().slice(0, 10) ?? ""}
        creneauxInitiaux={creneaux}
        estBrouillon={estBrouillon}
        aucuneSession={sessions.length === 0}
        dispensesParDiscipline={[...dispensesParDiscipline.entries()].map(([discipline, eleves]) => ({
          discipline,
          eleves,
        }))}
        kholleurs={kholleurs.map((k) => ({ id: k.id, nom: `${k.prenom} ${k.nom}` }))}
        salles={salles.map((s) => ({ id: s.id, nom: s.nom }))}
      />
    </main>
  );
}
