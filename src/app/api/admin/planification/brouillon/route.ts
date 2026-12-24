import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

// GET /api/admin/planification/brouillon?classeId=...&semaine=...
// Relit le brouillon de saisie (quotas, référents, affectations forcées)
// enregistré en base pour cette (classe, semaine) par n'importe quel admin —
// voir BrouillonPlanification dans schema.prisma. Renvoie null si aucun
// brouillon n'existe (cas normal : classe/semaine jamais encore saisie, ou
// déjà effacé après une génération réussie).
export async function GET(req: Request) {
  const auth = await requireRole(["ADMIN"]);
  if (auth instanceof NextResponse) return auth;

  const { searchParams } = new URL(req.url);
  const classeId = searchParams.get("classeId");
  const semaine = Number(searchParams.get("semaine"));
  if (!classeId || !Number.isInteger(semaine)) {
    return NextResponse.json({ error: "classeId et semaine requis" }, { status: 400 });
  }

  const brouillon = await prisma.brouillonPlanification.findUnique({
    where: { classeId_semaine: { classeId, semaine } },
  });
  return NextResponse.json(brouillon);
}

const bodySchema = z.object({
  classeId: z.string(),
  semaine: z.number().int(),
  dateDebutSemaine: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  quotas: z.array(z.record(z.string(), z.unknown())),
  referentParDiscipline: z.record(z.string(), z.string()),
  affectationsForcees: z.array(z.record(z.string(), z.unknown())),
});

// PUT /api/admin/planification/brouillon
// Enregistre (ou met à jour) la saisie en cours pour une (classe, semaine) :
// appelé en continu par GenererPlanningForm tant que la génération n'a pas
// encore réussi, pour que la saisie survive à une fermeture de navigateur ou
// soit visible par un autre admin qui reprendrait la main.
export async function PUT(req: Request) {
  const auth = await requireRole(["ADMIN"]);
  if (auth instanceof NextResponse) return auth;

  const { classeId, semaine, dateDebutSemaine, quotas, referentParDiscipline, affectationsForcees } = bodySchema.parse(
    await req.json()
  );

  const brouillon = await prisma.brouillonPlanification.upsert({
    where: { classeId_semaine: { classeId, semaine } },
    create: {
      classeId,
      semaine,
      dateDebutSemaine: new Date(`${dateDebutSemaine}T00:00:00.000Z`),
      quotas: quotas as Prisma.InputJsonValue,
      referentParDiscipline: referentParDiscipline as Prisma.InputJsonValue,
      affectationsForcees: affectationsForcees as Prisma.InputJsonValue,
      modifieParNom: `${auth.user.prenom} ${auth.user.nom}`,
    },
    update: {
      dateDebutSemaine: new Date(`${dateDebutSemaine}T00:00:00.000Z`),
      quotas: quotas as Prisma.InputJsonValue,
      referentParDiscipline: referentParDiscipline as Prisma.InputJsonValue,
      affectationsForcees: affectationsForcees as Prisma.InputJsonValue,
      modifieParNom: `${auth.user.prenom} ${auth.user.nom}`,
    },
  });
  return NextResponse.json(brouillon);
}

// DELETE /api/admin/planification/brouillon?classeId=...&semaine=...
// Efface le brouillon : appelé dès qu'une génération démarre avec succès
// pour cette (classe, semaine) (voir GenererPlanningForm), pour ne pas
// ressurgir au prochain passage sur l'écran alors que le planning est déjà
// en cours de calcul.
export async function DELETE(req: Request) {
  const auth = await requireRole(["ADMIN"]);
  if (auth instanceof NextResponse) return auth;

  const { searchParams } = new URL(req.url);
  const classeId = searchParams.get("classeId");
  const semaine = Number(searchParams.get("semaine"));
  if (!classeId || !Number.isInteger(semaine)) {
    return NextResponse.json({ error: "classeId et semaine requis" }, { status: 400 });
  }

  await prisma.brouillonPlanification.deleteMany({ where: { classeId, semaine } });
  return NextResponse.json({ ok: true });
}
