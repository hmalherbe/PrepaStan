import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { baseUrlDepuisRequete, envoyerActivationNouveauCompte } from "@/lib/activationCompte";
import { requireRole } from "@/lib/auth";
import {
  compteExistantAvecEmailDifferent,
  memePersonne,
  messageCompteEmailDifferent,
  messageEmailDejaPrisParAutrePersonne,
} from "@/lib/coherenceCompte";
import { prisma } from "@/lib/prisma";

// GET /api/admin/referents
export async function GET() {
  const auth = await requireRole(["ADMIN"]);
  if (auth instanceof NextResponse) return auth;

  const referents = await prisma.professeurReferent.findMany({
    include: { utilisateur: true, discipline: true, classe: true },
    orderBy: [{ classe: { nom: "asc" } }],
  });

  return NextResponse.json(referents);
}

// Soit un compte déjà existant (utilisateurId), soit les informations pour
// en créer un nouveau (nom/prenom/email/password) — un même professeur
// référent peut ainsi être assigné à plusieurs classes sans dupliquer son
// compte de connexion.
const bodySchema = z
  .object({
    utilisateurId: z.string().optional(),
    nom: z.string().min(1).optional(),
    prenom: z.string().min(1).optional(),
    email: z.string().email().optional(),
    password: z.string().min(4).optional(),
    disciplineId: z.string(),
    classeIds: z.array(z.string()).min(1),
  })
  .refine((b) => b.utilisateurId || (b.nom && b.prenom && b.email && b.password), {
    message: "Choisissez un compte existant ou renseignez nom/prénom/email/mot de passe",
  });

// POST /api/admin/referents
// Assigne un référent (existant ou nouvellement créé) à une ou plusieurs
// classes pour une discipline. La discipline doit déjà être assignée à
// chacune des classes choisies (ClasseDiscipline).
export async function POST(req: Request) {
  const auth = await requireRole(["ADMIN"]);
  if (auth instanceof NextResponse) return auth;

  const body = bodySchema.parse(await req.json());

  const disciplinesAssignees = await prisma.classeDiscipline.findMany({
    where: { classeId: { in: body.classeIds }, disciplineId: body.disciplineId },
  });
  const classesManquantes = body.classeIds.filter(
    (id) => !disciplinesAssignees.some((da) => da.classeId === id)
  );
  if (classesManquantes.length > 0) {
    return NextResponse.json(
      { error: "Cette discipline n'est pas encore assignée à toutes les classes sélectionnées" },
      { status: 409 }
    );
  }

  if (!body.utilisateurId) {
    // Insensible à la casse (voir authorize() dans auth.ts) : un email
    // différant seulement par la casse doit être reconnu comme le même
    // compte, pas créer un doublon.
    const existantParEmail = await prisma.utilisateur.findFirst({
      where: { email: { equals: body.email!, mode: "insensitive" } },
    });
    if (existantParEmail && !memePersonne(existantParEmail.nom, existantParEmail.prenom, body.nom!, body.prenom!)) {
      return NextResponse.json(
        { error: messageEmailDejaPrisParAutrePersonne(existantParEmail.nom, existantParEmail.prenom) },
        { status: 409 }
      );
    }
    if (!existantParEmail) {
      const doublon = await compteExistantAvecEmailDifferent(body.nom!, body.prenom!, body.email!);
      if (doublon) {
        return NextResponse.json(
          { error: messageCompteEmailDifferent(body.nom!, body.prenom!, doublon.email) },
          { status: 409 }
        );
      }
    }
  }

  try {
    const referents = await prisma.$transaction(async (tx) => {
      let utilisateurId = body.utilisateurId;
      let nouveauCompte: { id: string; email: string; prenom: string; nom: string } | null = null;
      if (utilisateurId) {
        // Compte choisi directement dans la liste « Compte existant » (ex. un
        // khôlleur qui n'est pas encore référent) : s'assurer que son rôle
        // PROFESSEUR_REFERENT est bien présent, sans quoi il ne pourrait pas
        // accéder aux écrans référent malgré les lignes ProfesseurReferent
        // créées ci-dessous.
        const compte = await tx.utilisateur.findUniqueOrThrow({ where: { id: utilisateurId } });
        if (!compte.roles.includes("PROFESSEUR_REFERENT")) {
          await tx.utilisateur.update({
            where: { id: utilisateurId },
            data: { roles: [...compte.roles, "PROFESSEUR_REFERENT"] },
          });
        }
      } else {
        // Si l'email correspond déjà à un compte existant (ex. un kholleur),
        // ajoute simplement le rôle PROFESSEUR_REFERENT à ce compte au lieu
        // d'échouer : une même personne peut cumuler les deux rôles sous un
        // seul login.
        const existant = await tx.utilisateur.findFirst({
          where: { email: { equals: body.email!, mode: "insensitive" } },
        });
        if (existant) {
          utilisateurId = existant.id;
          if (!existant.roles.includes("PROFESSEUR_REFERENT")) {
            await tx.utilisateur.update({
              where: { id: existant.id },
              data: { roles: [...existant.roles, "PROFESSEUR_REFERENT"] },
            });
          }
        } else {
          const cree = await tx.utilisateur.create({
            data: {
              email: body.email!,
              password: await bcrypt.hash(body.password!, 12),
              nom: body.nom!,
              prenom: body.prenom!,
              roles: ["PROFESSEUR_REFERENT"],
            },
          });
          utilisateurId = cree.id;
          nouveauCompte = { id: cree.id, email: cree.email, prenom: cree.prenom, nom: cree.nom };
        }
      }
      const referentId = utilisateurId;

      // Un référent existant peut déjà couvrir certaines des classes
      // sélectionnées (ex. l'admin re-sélectionne par erreur une classe déjà
      // assignée en ajoutant les nouvelles) : les exclure avant de créer,
      // plutôt que de laisser la contrainte d'unicité échouer et faire
      // échouer toute la transaction — y compris les classes réellement
      // nouvelles du même lot.
      const dejaAssignees = await tx.professeurReferent.findMany({
        where: { utilisateurId: referentId, disciplineId: body.disciplineId, classeId: { in: body.classeIds } },
        select: { classeId: true },
      });
      const classeIdsDejaAssignees = new Set(dejaAssignees.map((d) => d.classeId));
      const classeIdsAAjouter = body.classeIds.filter((id) => !classeIdsDejaAssignees.has(id));

      const nouveaux = await Promise.all(
        classeIdsAAjouter.map((classeId) =>
          tx.professeurReferent.create({
            data: { utilisateurId: referentId, classeId, disciplineId: body.disciplineId },
            include: { utilisateur: true, classe: true, discipline: true },
          })
        )
      );
      return { nouveaux, toutesDejaAssignees: classeIdsAAjouter.length === 0, nouveauCompte };
    });

    if (referents.toutesDejaAssignees) {
      return NextResponse.json(
        { error: "Ce référent est déjà assigné à toutes les classes sélectionnées pour cette discipline" },
        { status: 409 }
      );
    }
    if (referents.nouveauCompte) {
      await envoyerActivationNouveauCompte({
        utilisateurId: referents.nouveauCompte.id,
        email: referents.nouveauCompte.email,
        prenom: referents.nouveauCompte.prenom,
        nom: referents.nouveauCompte.nom,
        baseUrl: baseUrlDepuisRequete(req),
      });
    }
    return NextResponse.json(referents.nouveaux, { status: 201 });
  } catch {
    return NextResponse.json({ error: "Erreur lors de l'assignation du référent" }, { status: 409 });
  }
}
