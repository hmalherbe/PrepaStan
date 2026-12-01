// Diagnostic ponctuel (lecture seule) : pour comprendre pourquoi l'email
// d'invitation du jour même (envoyerInvitationsJourMemeEnAttente dans
// rappelsNotation.ts) ne semble pas partir, affiche :
//   1. l'heure et la date que le serveur calcule pour "maintenant" (heure
//      de Paris) — pour écarter un problème de fuseau/horloge ;
//   2. les créneaux d'aujourd'hui (toutes classes), avec le statut de leur
//      SessionKholle — la fonction n'en tient compte que si PLANIFIEE ou
//      EN_COURS ;
//   3. pour chaque kholleur concerné, s'il existe déjà une ligne
//      RappelJourMemeEnvoye pour aujourd'hui (ce qui bloquerait un nouvel
//      envoi, à tort si l'envoi précédent avait en réalité échoué) ;
//   4. les derniers échecs d'envoi de ce type précis (EchecEnvoiEmail,
//      type="invitation_jour_meme").
//
// Usage (depuis /root/PrepaStan sur le VPS) :
//   docker compose -f docker-compose.prod.yml exec -T \
//     app node < scripts/diagnostiquer-invitations-jour-meme.mjs
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

function dateDuJourParis(maintenant) {
  const [annee, mois, jour] = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" })
    .format(maintenant)
    .split("-")
    .map(Number);
  return new Date(Date.UTC(annee, mois - 1, jour));
}

function heureActuelleParis(maintenant) {
  const texte = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    hour: "2-digit",
    hour12: false,
  }).format(maintenant);
  return Number(texte.replace(/\D/g, ""));
}

async function main() {
  const maintenant = new Date();
  const aujourdhui = dateDuJourParis(maintenant);
  console.log(`Maintenant (UTC) : ${maintenant.toISOString()}`);
  console.log(`Heure à Paris calculée : ${heureActuelleParis(maintenant)}h`);
  console.log(`Jour calendaire Paris calculé : ${aujourdhui.toISOString().slice(0, 10)}`);
  console.log(`Gate "pas avant 9h" actuellement : ${heureActuelleParis(maintenant) < 9 ? "BLOQUE (avant 9h)" : "passe (9h ou après)"}\n`);

  const creneaux = await prisma.creneau.findMany({
    where: { date: aujourdhui },
    select: {
      kholleurId: true,
      kholleur: { select: { email: true, nom: true, prenom: true } },
      heureDebut: true,
      sessionKholle: { select: { statut: true, classe: { select: { nom: true } }, discipline: { select: { nom: true } } } },
    },
    orderBy: [{ heureDebut: "asc" }],
  });

  console.log(`=== Créneaux du jour (${aujourdhui.toISOString().slice(0, 10)}) : ${creneaux.length} ===`);
  for (const c of creneaux) {
    console.log(
      `  ${c.heureDebut} — ${c.kholleur.prenom} ${c.kholleur.nom} <${c.kholleur.email}> — ` +
        `${c.sessionKholle.classe.nom}/${c.sessionKholle.discipline.nom} — statut session=${c.sessionKholle.statut}`
    );
  }

  const kholleurIdsEligibles = [
    ...new Set(
      creneaux.filter((c) => ["PLANIFIEE", "EN_COURS"].includes(c.sessionKholle.statut)).map((c) => c.kholleurId)
    ),
  ];
  console.log(`\n=== Kholleurs éligibles aujourd'hui (statut PLANIFIEE/EN_COURS) : ${kholleurIdsEligibles.length} ===`);
  for (const kholleurId of kholleurIdsEligibles) {
    const dejaEnvoye = await prisma.rappelJourMemeEnvoye.findUnique({
      where: { kholleurId_date: { kholleurId, date: aujourdhui } },
    });
    const c = creneaux.find((cr) => cr.kholleurId === kholleurId);
    console.log(
      `  ${c.kholleur.prenom} ${c.kholleur.nom} <${c.kholleur.email}> — ` +
        `RappelJourMemeEnvoye aujourd'hui = ${dejaEnvoye ? `OUI (créé ${dejaEnvoye.id})` : "non (devrait recevoir un email dès que la garde 9h passe)"}`
    );
  }

  const echecsRecents = await prisma.echecEnvoiEmail.findMany({
    where: { type: "invitation_jour_meme" },
    orderBy: { dateEnvoi: "desc" },
    take: 10,
  });
  console.log(`\n=== Derniers échecs d'envoi "invitation_jour_meme" (tous jours confondus) : ${echecsRecents.length} ===`);
  for (const e of echecsRecents) {
    console.log(`  ${e.dateEnvoi.toISOString()} — ${e.destinataire} — ${e.erreur}`);
  }

  const envoisRecents = await prisma.rappelJourMemeEnvoye.findMany({
    orderBy: { date: "desc" },
    take: 15,
    select: { date: true, kholleurId: true },
  });
  console.log(`\n=== Derniers RappelJourMemeEnvoye créés (tous jours confondus, 15 plus récents) ===`);
  for (const r of envoisRecents) {
    console.log(`  date=${r.date.toISOString().slice(0, 10)} kholleurId=${r.kholleurId}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
