// Déclenche un envoi ponctuel du résumé hebdomadaire MAINTENANT, hors de son
// horaire normal (chaque lundi 8h, voir envoyerResumeHebdomadaireSiNecessaire
// dans src/lib/resumeHebdomadaire.ts) — pour tester la configuration actuelle
// (notamment EMAIL_RESUME_HEBDO) sans attendre le prochain lundi. Reproduit
// la même logique (période des 7 derniers jours, sessions encore bloquées,
// respect du mode test) mais N'ÉCRIT JAMAIS dans ResumeHebdoEnvoye : le
// véritable envoi automatique du prochain lundi n'est donc pas court-circuité
// par ce test. C'est un envoi RÉEL (pas un aperçu) : il part bien vers
// EMAIL_RESUME_HEBDO (ou l'adresse de mode test si modeTestEmail est actif).
//
// Usage (depuis /root/PrepaStan sur le VPS) :
//   docker compose -f docker-compose.prod.yml exec -T app node < scripts/envoyer-resume-hebdo-maintenant.mjs
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const JOUR_MS = 24 * 60 * 60 * 1000;

const BREVO_API_KEY = process.env.BREVO_API_KEY;
const EXPEDITEUR = process.env.BREVO_FROM_EMAIL ?? "PrepaStan <contact@prepastan.fr>";
const REPONDRE_A = process.env.EMAIL_REPLY_TO;
const DESTINATAIRES_RESUME_HEBDO = (process.env.EMAIL_RESUME_HEBDO ?? "orgad1@stanislas-nice.com")
  .split(",")
  .map((a) => a.trim())
  .filter(Boolean);
const LIEN_PREPASTAN = process.env.NEXTAUTH_URL
  ? `<a href="${process.env.NEXTAUTH_URL}">PrepaStan</a>`
  : "PrepaStan";

function analyserExpediteur(valeur) {
  const m = valeur.match(/^(.*)<(.+)>$/);
  if (!m) return { email: valeur.trim() };
  const nom = m[1].trim();
  return { name: nom || undefined, email: m[2].trim() };
}

async function main() {
  if (!BREVO_API_KEY) {
    console.log("BREVO_API_KEY non configuré : aucun envoi possible.");
    return;
  }

  const aujourdhui = new Date();
  aujourdhui.setUTCHours(0, 0, 0, 0);
  const debutPeriode = new Date(aujourdhui.getTime() - 7 * JOUR_MS);

  const [cloturesSemaine, validationsSemaine, echecsSemaine, sessionsBloquees] = await Promise.all([
    prisma.validationReferent.count({ where: { statut: "VALIDE", dateValidation: { gte: debutPeriode, lt: aujourdhui } } }),
    prisma.validationGrille.count({ where: { statut: "VALIDE", dateValidation: { gte: debutPeriode, lt: aujourdhui } } }),
    prisma.echecEnvoiEmail.count({ where: { dateEnvoi: { gte: debutPeriode, lt: aujourdhui } } }),
    prisma.sessionKholle.findMany({
      where: { statut: { in: ["PLANIFIEE", "EN_COURS"] } },
      select: { semaine: true, dateDebut: true, classe: { select: { nom: true } }, discipline: { select: { nom: true } } },
      orderBy: { dateDebut: "asc" },
    }),
  ]);

  const plusAncienne = sessionsBloquees[0];
  const plusAncienneTexte = plusAncienne
    ? `, la plus ancienne : ${plusAncienne.discipline.nom}, ${plusAncienne.classe.nom} semaine ${plusAncienne.semaine} ` +
      `(depuis ${Math.floor((Date.now() - plusAncienne.dateDebut.getTime()) / JOUR_MS)} jour(s))`
    : "";

  console.log(`Période analysée : du ${debutPeriode.toISOString().slice(0, 10)} au ${aujourdhui.toISOString().slice(0, 10)}`);
  console.log(`  ${cloturesSemaine} clôture(s), ${validationsSemaine} validation(s), ${echecsSemaine} échec(s) d'envoi`);
  console.log(`  ${sessionsBloquees.length} session(s) encore bloquée(s)${plusAncienneTexte}`);
  console.log(`Destinataires visés : ${DESTINATAIRES_RESUME_HEBDO.join(", ")}`);

  const parametres = await prisma.parametresApplication.findUnique({ where: { id: "singleton" } });
  const modeTest = parametres?.modeTestEmail && parametres.emailModeTest;
  if (modeTest) {
    console.log(`Mode test actif : l'envoi réel partira vers ${parametres.emailModeTest} à la place.`);
  }

  const html = `
    <p>Bonjour,</p>
    <p>Voici le résumé de la semaine écoulée :</p>
    <ul>
      <li>${cloturesSemaine} session(s) clôturée(s) par un référent</li>
      <li>${validationsSemaine} grille(s) validée(s) par un khôlleur</li>
      <li>${echecsSemaine} échec(s) d'envoi d'email</li>
    </ul>
    <p>${sessionsBloquees.length} session(s) actuellement publiée(s) mais pas encore clôturée(s)${plusAncienneTexte}.</p>
    <p>Connectez-vous à ${LIEN_PREPASTAN} (écran Suivi) pour le détail.</p>
  `;

  const reponse = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json", "api-key": BREVO_API_KEY },
    body: JSON.stringify({
      sender: analyserExpediteur(EXPEDITEUR),
      to: modeTest ? [{ email: parametres.emailModeTest }] : DESTINATAIRES_RESUME_HEBDO.map((email) => ({ email })),
      ...(REPONDRE_A ? { replyTo: { email: REPONDRE_A } } : {}),
      subject: modeTest
        ? `[TEST — destinataire réel : ${DESTINATAIRES_RESUME_HEBDO.join(", ")}] PrepaStan — Résumé de la semaine`
        : "PrepaStan — Résumé de la semaine",
      htmlContent: html,
    }),
  });

  if (!reponse.ok) {
    console.log(`Échec de l'envoi (${reponse.status}) :`, await reponse.text());
    return;
  }
  console.log("Email envoyé avec succès.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
