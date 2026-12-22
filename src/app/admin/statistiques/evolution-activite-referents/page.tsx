import { requirePageSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { EvolutionActiviteReferentChart } from "@/components/admin/EvolutionActiviteReferentChart";

// Lundi (minuit UTC) de la semaine ISO contenant cette date — même
// convention que Creneau.date, pour regrouper des validations réelles par
// semaine sans ambiguïté de fuseau horaire (voir aussi evolution-activite).
function lundiDeLaSemaine(date: Date): Date {
  const jourISO = (date.getUTCDay() + 6) % 7; // lundi = 0 ... dimanche = 6
  const lundi = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  lundi.setUTCDate(lundi.getUTCDate() - jourISO);
  return lundi;
}

const JOUR_MS = 24 * 60 * 60 * 1000;

function compterParSemaine(dates: Date[]): Map<string, number> {
  const compteurs = new Map<string, number>();
  for (const d of dates) {
    const cle = lundiDeLaSemaine(d).toISOString().slice(0, 10);
    compteurs.set(cle, (compteurs.get(cle) ?? 0) + 1);
  }
  return compteurs;
}

function serieContinue(compteurs: Map<string, number>, premiereSemaine: string, derniereSemaine: string) {
  const points: { semaine: string; valeur: number }[] = [];
  let curseur = new Date(`${premiereSemaine}T00:00:00.000Z`);
  const fin = new Date(`${derniereSemaine}T00:00:00.000Z`);
  while (curseur.getTime() <= fin.getTime()) {
    const cle = curseur.toISOString().slice(0, 10);
    points.push({ semaine: cle, valeur: compteurs.get(cle) ?? 0 });
    curseur = new Date(curseur.getTime() + 7 * JOUR_MS);
  }
  return points;
}

export default async function EvolutionActiviteReferentsPage({
  searchParams,
}: {
  searchParams: Promise<{ referentId?: string }>;
}) {
  await requirePageSession(["ADMIN"]);
  const { referentId: referentIdParam } = await searchParams;

  // Liste des référents ayant au moins une validation (comme les listes de
  // khôlleurs des autres écrans Statistiques, construites depuis les
  // données réelles plutôt que tout le vivier ProfesseurReferent, qui
  // inclurait des personnes n'ayant jamais encore validé).
  const toutesValidations = await prisma.validationReferent.findMany({
    where: { statut: "VALIDE", dateValidation: { not: null } },
    select: { professeurReferentId: true, dateValidation: true },
  });
  const referentIds = [...new Set(toutesValidations.map((v) => v.professeurReferentId))];
  const utilisateurs = await prisma.utilisateur.findMany({
    where: { id: { in: referentIds } },
    select: { id: true, nom: true, prenom: true },
  });
  const referents = utilisateurs
    .map((u) => ({ id: u.id, nom: `${u.prenom} ${u.nom}` }))
    .sort((a, b) => a.nom.localeCompare(b.nom));

  const referentId = referentIdParam && referents.some((r) => r.id === referentIdParam) ? referentIdParam : referents[0]?.id ?? "";

  const datesValidation = toutesValidations
    .filter((v) => v.professeurReferentId === referentId)
    .map((v) => v.dateValidation!);

  const clotures = compterParSemaine(datesValidation);
  const cles = [...clotures.keys()];

  return (
    <main className="container">
      <h1>Évolution de l&apos;activité par référent</h1>
      <p style={{ color: "#777", fontSize: "0.9rem", marginTop: -8 }}>
        Semaine par semaine, pour le référent choisi : nombre de sessions validées — complète &laquo;&nbsp;Évolution
        de l&apos;activité&nbsp;&raquo; (toutes classes et tous référents confondus) avec une tendance propre à une
        seule personne, utile pour distinguer un référent régulier d&apos;un référent qui valide par à-coups.
      </p>

      {referents.length === 0 ? (
        <p>Aucune session validée par un référent pour le moment.</p>
      ) : cles.length === 0 ? (
        <>
          <EvolutionActiviteReferentChart referents={referents} referentIdActuel={referentId} cloturesParSemaine={[]} />
          <p>Aucune validation pour ce référent.</p>
        </>
      ) : (
        (() => {
          const premiereSemaine = cles.reduce((a, b) => (a < b ? a : b));
          const derniereSemaine = cles.reduce((a, b) => (a > b ? a : b));
          return (
            <EvolutionActiviteReferentChart
              referents={referents}
              referentIdActuel={referentId}
              cloturesParSemaine={serieContinue(clotures, premiereSemaine, derniereSemaine)}
            />
          );
        })()
      )}
    </main>
  );
}
