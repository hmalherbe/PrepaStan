import { prisma } from "@/lib/prisma";
import { envoyerEmailAlerteEchecsEnvoi } from "@/lib/email";

// Alerte un administrateur dès qu'un échec d'envoi d'email (n'importe quel
// type : convocation, invitation du jour même, rappel référent, résumé
// hebdomadaire...) n'a pas encore été alerté — pensé pour détecter
// rapidement une régression comme celle qui a motivé son ajout (un échec
// d'authentification de domaine chez Brevo, resté invisible plusieurs jours
// faute d'alerte, voir EchecEnvoiEmail). Appelée périodiquement depuis
// src/instrumentation.ts, comme les autres rappels de src/lib/rappelsNotation.ts.
export async function alerterEchecsEnvoiEnAttente(): Promise<{ alertes: number }> {
  const echecs = await prisma.echecEnvoiEmail.findMany({
    where: { alerteEnvoyee: false },
    orderBy: { dateEnvoi: "asc" },
  });
  if (echecs.length === 0) return { alertes: 0 };

  const envoye = await envoyerEmailAlerteEchecsEnvoi({ echecs });
  // Ne marque "alerté" qu'en cas de succès réel — même principe que
  // RappelJourMemeEnvoye dans rappelsNotation.ts : un échec ponctuel de
  // l'alerte elle-même (Brevo indisponible...) ne doit jamais faire
  // disparaître ces échecs sans qu'un administrateur n'en soit jamais
  // informé, la prochaine vérification périodique (15 min) les retentera.
  if (!envoye) return { alertes: 0 };

  await prisma.echecEnvoiEmail.updateMany({
    where: { id: { in: echecs.map((e) => e.id) } },
    data: { alerteEnvoyee: true },
  });

  return { alertes: echecs.length };
}
