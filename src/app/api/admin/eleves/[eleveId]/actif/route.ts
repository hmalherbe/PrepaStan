import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const bodySchema = z.object({ actif: z.boolean() });

// PATCH /api/admin/eleves/:eleveId/actif
// Bascule le statut actif/inactif d'un étudiant (voir Eleve.actif dans
// schema.prisma) — séparée du PUT général pour un simple bouton de bascule
// dans l'écran Étudiants, sans repasser par tout le formulaire d'édition.
// N'affecte ni le compte de connexion ni l'historique de notes, seulement
// l'éligibilité aux futures générations de planning.
export async function PATCH(req: Request, { params }: { params: Promise<{ eleveId: string }> }) {
  const auth = await requireRole(["ADMIN"]);
  if (auth instanceof NextResponse) return auth;
  const { eleveId } = await params;

  const { actif } = bodySchema.parse(await req.json());

  const eleve = await prisma.eleve.update({ where: { id: eleveId }, data: { actif } });

  return NextResponse.json({ actif: eleve.actif });
}
