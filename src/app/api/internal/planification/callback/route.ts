import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

const creneauSchema = z.object({
  kholleurId: z.string(),
  salleId: z.string(),
  disciplineId: z.string(),
  date: z.string(),
  heureDebutPreparation: z.string(),
  heureDebut: z.string(),
  heureFin: z.string(),
  eleveIds: z.array(z.string()),
});

// Sous-ensemble des affectations forcées que le solveur a identifié comme
// seul responsable de l'infaisabilité (voir affectations_forcees_responsables
// dans solver.py) : ids bruts seulement, résolus en noms lisibles ci-dessous
// (le microservice Python n'a pas accès à Prisma).
const affectationForceeResponsableSchema = z.object({
  eleveId: z.string(),
  disciplineId: z.string(),
  kholleurId: z.string().optional(),
  heureDebut: z.string().optional(),
});

// Sous-ensemble des affectations forcées / redistribution suggérée : côté
// Python, un champ "pas pertinent" vaut None, sérialisé en JSON par la
// bibliothèque HTTP du microservice en `null` (clé présente) et non en clé
// absente — `.optional()` seul (qui n'accepte qu'une clé ABSENTE, pas une
// valeur `null` explicite) fait donc planter l'analyse de ce payload dans ce
// cas, laissant le job bloqué en EN_COURS jusqu'au abandon côté client (90s) :
// `.nullable()` est indispensable en plus de `.optional()` sur ces deux champs.
const redistributionSuggereeSchema = z.object({
  jour: z.string(),
  disciplineId: z.string(),
  kholleurDiminue: z.string(),
  effectifDiminueAvant: z.number().int(),
  effectifDiminueApres: z.number().int(),
  kholleurAugmente: z.string(),
  effectifAugmenteAvant: z.number().int(),
  effectifAugmenteApres: z.number().int(),
});

const bodySchema = z.discriminatedUnion("statut", [
  z.object({
    jobId: z.string(),
    statut: z.literal("SUCCES"),
    classeId: z.string(),
    semaine: z.number().int(),
    dateDebutSemaine: z.string(),
    creneaux: z.array(creneauSchema),
  }),
  z.object({
    jobId: z.string(),
    statut: z.literal("INFAISABLE"),
    message: z.string(),
    affectationsForceesResponsables: z.array(affectationForceeResponsableSchema).nullable().optional(),
    redistributionSuggeree: redistributionSuggereeSchema.nullable().optional(),
  }),
  z.object({
    jobId: z.string(),
    statut: z.literal("ECHEC"),
    message: z.string(),
  }),
]);

// Complète le message d'infaisabilité avec le détail des affectations
// forcées en cause (noms réels), quand le solveur en a identifié — voir
// affectations_forcees_responsables dans solver.py : soit un sous-ensemble
// strict (retirer l'une d'elles suffit), soit la totalité des affectations
// forcées de cette génération (collectivement incompatibles, retirer
// n'importe laquelle suffit), soit absent (le solveur n'a rien pu isoler :
// message déjà suffisant tel quel, voir le texte ajouté côté solveur dans
// ce cas).
async function detaillerAffectationsResponsables(
  message: string,
  responsables:
    | { eleveId: string; disciplineId: string; kholleurId?: string; heureDebut?: string }[]
    | null
    | undefined
): Promise<string> {
  if (!responsables || responsables.length === 0) return message;

  const eleveIds = [...new Set(responsables.map((a) => a.eleveId))];
  const disciplineIds = [...new Set(responsables.map((a) => a.disciplineId))];
  const kholleurIds = [...new Set(responsables.map((a) => a.kholleurId).filter((id): id is string => !!id))];

  const [eleves, disciplines, kholleurs] = await Promise.all([
    prisma.eleve.findMany({ where: { id: { in: eleveIds } }, select: { id: true, nom: true, prenom: true } }),
    prisma.discipline.findMany({ where: { id: { in: disciplineIds } }, select: { id: true, nom: true } }),
    prisma.utilisateur.findMany({ where: { id: { in: kholleurIds } }, select: { id: true, nom: true, prenom: true } }),
  ]);
  const nomEleve = new Map(eleves.map((e) => [e.id, `${e.prenom} ${e.nom}`]));
  const nomDiscipline = new Map(disciplines.map((d) => [d.id, d.nom]));
  const nomKholleur = new Map(kholleurs.map((k) => [k.id, `${k.prenom} ${k.nom}`]));

  const lignes = responsables.map((a) => {
    const details = [
      a.kholleurId ? `kholleur ${nomKholleur.get(a.kholleurId) ?? a.kholleurId}` : null,
      a.heureDebut ? `horaire ${a.heureDebut}` : null,
    ]
      .filter(Boolean)
      .join(", ");
    return (
      `  - ${nomEleve.get(a.eleveId) ?? a.eleveId} en ${nomDiscipline.get(a.disciplineId) ?? a.disciplineId}` +
      (details ? ` (${details})` : "")
    );
  });

  return `${message}\n\nAffectation(s) forcée(s) en cause :\n${lignes.join("\n")}`;
}

// Complète le message d'infaisabilité avec une solution alternative trouvée
// par le solveur (noms réels) : déplacer un élève d'un kholleur vers un
// autre, même discipline et même jour — voir redistribution_suggeree dans
// solver.py. Indépendante des affectations forcées : peut coexister avec le
// détail ci-dessus (les deux pistes s'affichent alors l'une après l'autre),
// ou être la seule piste trouvée quand aucune affectation forcée n'est en
// cause.
async function detaillerRedistributionSuggeree(
  message: string,
  redistribution:
    | {
        jour: string;
        disciplineId: string;
        kholleurDiminue: string;
        effectifDiminueAvant: number;
        effectifDiminueApres: number;
        kholleurAugmente: string;
        effectifAugmenteAvant: number;
        effectifAugmenteApres: number;
      }
    | null
    | undefined
): Promise<string> {
  if (!redistribution) return message;

  const [discipline, kholleurDiminue, kholleurAugmente] = await Promise.all([
    prisma.discipline.findUnique({ where: { id: redistribution.disciplineId }, select: { nom: true } }),
    prisma.utilisateur.findUnique({
      where: { id: redistribution.kholleurDiminue },
      select: { nom: true, prenom: true },
    }),
    prisma.utilisateur.findUnique({
      where: { id: redistribution.kholleurAugmente },
      select: { nom: true, prenom: true },
    }),
  ]);
  const nomDiscipline = discipline?.nom ?? redistribution.disciplineId;
  const nomKholleurDiminue = kholleurDiminue
    ? `${kholleurDiminue.prenom} ${kholleurDiminue.nom}`
    : redistribution.kholleurDiminue;
  const nomKholleurAugmente = kholleurAugmente
    ? `${kholleurAugmente.prenom} ${kholleurAugmente.nom}`
    : redistribution.kholleurAugmente;

  return (
    `${message}\n\nSolution alternative, sans toucher aux affectations forcées : le ` +
    `${redistribution.jour}, en ${nomDiscipline}, déplacer un seul élève de ${nomKholleurDiminue} ` +
    `(${redistribution.effectifDiminueAvant} → ${redistribution.effectifDiminueApres} élève(s)) vers ` +
    `${nomKholleurAugmente} (${redistribution.effectifAugmenteAvant} → ${redistribution.effectifAugmenteApres}) ` +
    "suffit aussi à débloquer le calcul."
  );
}

// POST /api/internal/planification/callback
// Appelé par le microservice OR-Tools à la fin du calcul. Écrit les
// Creneau/Passage résultants en brouillon (SessionKholle reste en statut
// PLANIFICATION tant que l'admin n'a pas publié).
export async function POST(req: Request) {
  const secret = req.headers.get("x-callback-secret");
  if (secret !== process.env.PLANNING_CALLBACK_SECRET) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }

  const payload = bodySchema.parse(await req.json());

  if (payload.statut !== "SUCCES") {
    let message = payload.message;
    if (payload.statut === "INFAISABLE") {
      message = await detaillerAffectationsResponsables(message, payload.affectationsForceesResponsables);
      message = await detaillerRedistributionSuggeree(message, payload.redistributionSuggeree);
    }
    await prisma.planificationJob.update({
      where: { id: payload.jobId },
      data: { statut: payload.statut, message, dateFin: new Date() },
    });
    return NextResponse.json({ ok: true });
  }

  // Le référent choisi pour chaque discipline (un seul, pour la semaine
  // entière — voir GenererPlanningForm) a été fixé à la création du job et
  // stocké tel quel dans PlanificationJob.quotas (une ligne par jour, mais
  // toutes du même référent pour une discipline donnée) : on le relit ici
  // plutôt que de le faire remonter séparément depuis le solveur Python, qui
  // n'a pas besoin de le connaître.
  const job = await prisma.planificationJob.findUniqueOrThrow({ where: { id: payload.jobId } });
  const quotasJob = job.quotas as { disciplineId: string; referentId?: string }[];
  const referentParDiscipline = new Map<string, string>();
  for (const q of quotasJob) {
    if (q.referentId) referentParDiscipline.set(q.disciplineId, q.referentId);
  }

  await prisma.$transaction(async (tx) => {
    const disciplineIds = [...new Set(payload.creneaux.map((c) => c.disciplineId))];

    // Idempotence : si une session existait déjà pour cette classe/semaine/
    // discipline (régénération), on repart d'une base propre — qu'elle soit
    // encore en brouillon ou déjà publiée. Ne filtrer que sur le statut
    // PLANIFICATION laissait les anciens créneaux d'une session déjà publiée
    // intacts, et les nouveaux s'ajoutaient par-dessus (doublons). La cascade
    // Prisma supprime les passages/notes associés à ces créneaux.
    await tx.creneau.deleteMany({
      where: {
        sessionKholle: {
          classeId: payload.classeId,
          semaine: payload.semaine,
          disciplineId: { in: disciplineIds },
        },
      },
    });

    // Les validations (kholleur et référent) portaient sur les anciens
    // créneaux, qui viennent d'être supprimés : les garder laisserait une
    // grille "validée" verrouillée pour des créneaux tout neufs que le
    // kholleur n'a jamais vus, l'empêchant d'y saisir la moindre note.
    await tx.validationGrille.deleteMany({
      where: {
        sessionKholle: { classeId: payload.classeId, semaine: payload.semaine, disciplineId: { in: disciplineIds } },
      },
    });
    await tx.validationReferent.deleteMany({
      where: {
        sessionKholle: { classeId: payload.classeId, semaine: payload.semaine, disciplineId: { in: disciplineIds } },
      },
    });

    const lundi = new Date(`${payload.dateDebutSemaine}T00:00:00.000Z`);
    const vendredi = new Date(lundi);
    vendredi.setUTCDate(vendredi.getUTCDate() + 4);

    const sessions = new Map<string, string>(); // disciplineId -> sessionKholleId
    for (const disciplineId of disciplineIds) {
      // Régénérer une session déjà publiée la repasse en brouillon : les
      // créneaux ayant changé, l'admin doit revalider et republier avant que
      // les kholleurs ne les revoient.
      const referentId = referentParDiscipline.get(disciplineId);
      const session = await tx.sessionKholle.upsert({
        where: {
          classeId_disciplineId_semaine: {
            classeId: payload.classeId,
            disciplineId,
            semaine: payload.semaine,
          },
        },
        update: { statut: "PLANIFICATION", referentId },
        create: {
          classeId: payload.classeId,
          disciplineId,
          semaine: payload.semaine,
          dateDebut: lundi,
          dateFin: vendredi,
          referentId,
        },
      });
      sessions.set(disciplineId, session.id);
    }

    for (const c of payload.creneaux) {
      const creneau = await tx.creneau.create({
        data: {
          sessionKholleId: sessions.get(c.disciplineId)!,
          kholleurId: c.kholleurId,
          salleId: c.salleId,
          date: new Date(c.date),
          heureDebutPreparation: c.heureDebutPreparation,
          heureDebut: c.heureDebut,
          heureFin: c.heureFin,
        },
      });

      await tx.passage.createMany({
        data: c.eleveIds.map((eleveId, ordre) => ({
          creneauId: creneau.id,
          eleveId,
          ordre,
        })),
      });
    }

    await tx.planificationJob.update({
      where: { id: payload.jobId },
      data: { statut: "SUCCES", dateFin: new Date() },
    });
  });

  return NextResponse.json({ ok: true });
}
