// Corrige l'email de connexion (Utilisateur.email) d'un compte, typiquement
// après une faute de frappe à la création (ex. point manquant) détectée en
// comparant avec l'email de contact de la fiche élève (Eleve.emailContact,
// informationnel, distinct du compte de connexion — voir schema.prisma).
// Mode test par défaut (CONFIRMER=1 pour appliquer), comme les autres
// scripts de correction ponctuelle de ce dossier.
//
// Usage (depuis /root/PrepaStan sur le VPS) :
//   EMAIL_ACTUEL="ancien@example.com" NOUVEL_EMAIL="nouveau@example.com" \
//     docker compose -f docker-compose.prod.yml exec -T app node < scripts/corriger-email-compte.mjs
//   (ajouter CONFIRMER=1 pour appliquer une fois vérifié)
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const EMAIL_ACTUEL = process.env.EMAIL_ACTUEL;
const NOUVEL_EMAIL = process.env.NOUVEL_EMAIL;
const CONFIRMER = process.env.CONFIRMER === "1";

async function main() {
  if (!EMAIL_ACTUEL || !NOUVEL_EMAIL) {
    console.log("Variables EMAIL_ACTUEL et NOUVEL_EMAIL requises.");
    return;
  }

  const compte = await prisma.utilisateur.findFirst({
    where: { email: { equals: EMAIL_ACTUEL, mode: "insensitive" } },
    include: { eleve: true },
  });
  if (!compte) {
    console.log(`Aucun compte trouvé pour l'email ${EMAIL_ACTUEL}.`);
    return;
  }

  console.log(
    `Compte trouvé : ${compte.prenom} ${compte.nom} <${compte.email}> rôles=${compte.roles.join(",")} (${compte.id})`
  );
  if (compte.eleve) {
    console.log(`  Fiche élève liée : emailContact=${compte.eleve.emailContact ?? "(vide)"}`);
  }

  const collision = await prisma.utilisateur.findFirst({
    where: { email: { equals: NOUVEL_EMAIL, mode: "insensitive" } },
  });
  if (collision && collision.id !== compte.id) {
    console.log(`Abandon : ${NOUVEL_EMAIL} est déjà utilisé par un autre compte (${collision.id}).`);
    return;
  }

  if (!CONFIRMER) {
    console.log(`\nAucune modification (CONFIRMER non fourni). Changerait l'email en : ${NOUVEL_EMAIL}`);
    return;
  }

  await prisma.utilisateur.update({ where: { id: compte.id }, data: { email: NOUVEL_EMAIL } });
  console.log(`Email mis à jour : ${EMAIL_ACTUEL} -> ${NOUVEL_EMAIL}.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
