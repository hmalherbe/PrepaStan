// Diagnostic ponctuel (lecture seule) : liste tous les comptes dont
// derniereConnexion est NULL (jamais aucune connexion réussie, voir le
// commentaire sur ce champ dans schema.prisma) — sert aussi de base à
// l'écran /admin/envoi-identifiants, qui pré-coche ces mêmes comptes pour
// (re)envoyer un lien d'activation.
//
// Usage (depuis /root/PrepaStan sur le VPS) :
//   docker compose -f docker-compose.prod.yml exec -T \
//     app node < scripts/lister-jamais-connectes.mjs
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const comptes = await prisma.utilisateur.findMany({
    where: { derniereConnexion: null },
    select: { email: true, nom: true, prenom: true, roles: true },
    orderBy: [{ nom: "asc" }, { prenom: "asc" }],
  });

  console.log(`${comptes.length} compte(s) jamais connecté(s) :\n`);
  for (const c of comptes) {
    console.log(`  ${c.prenom} ${c.nom} <${c.email}> — rôles=${c.roles.join(",")}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
