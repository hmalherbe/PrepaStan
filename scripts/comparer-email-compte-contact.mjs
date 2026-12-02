// Diagnostic ponctuel (lecture seule) : liste tous les élèves ayant à la
// fois un compte de connexion (Utilisateur.email) et un email de contact
// (Eleve.emailContact) renseignés, mais dont les deux diffèrent — révèle
// les comptes créés avec une faute de frappe dans l'email de connexion
// (voir scripts/corriger-email-compte.mjs pour la correction), comme
// détecté manuellement pour Nelson Julien Royer et Clémence Merat (point
// manquant dans les deux cas).
//
// Usage (depuis /root/PrepaStan sur le VPS) :
//   docker compose -f docker-compose.prod.yml exec -T app node < scripts/comparer-email-compte-contact.mjs
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const eleves = await prisma.eleve.findMany({
    where: { emailContact: { not: null }, utilisateur: { isNot: null } },
    select: {
      nom: true,
      prenom: true,
      emailContact: true,
      utilisateur: { select: { id: true, email: true } },
    },
  });

  const differences = eleves.filter(
    (e) => e.emailContact!.trim().toLowerCase() !== e.utilisateur!.email.trim().toLowerCase()
  );

  console.log(`${eleves.length} élève(s) avec email de contact ET compte — ${differences.length} différence(s) détectée(s) :\n`);
  for (const e of differences) {
    console.log(
      `  ${e.prenom} ${e.nom} — email du compte = ${e.utilisateur!.email} | email de contact = ${e.emailContact} (id=${e.utilisateur!.id})`
    );
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
