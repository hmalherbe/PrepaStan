import { MODELES_EMAIL_PAR_DEFAUT, remplacerPlaceholders } from "@/lib/modelesEmail";
import { prisma } from "@/lib/prisma";

// Sans clé configurée, on ne bloque jamais l'application pour un email : on
// logue et on continue (utile en développement local sans compte Brevo).
const BREVO_API_KEY = process.env.BREVO_API_KEY;

// "Nom <email>" — l'adresse doit appartenir à un domaine vérifié dans Brevo
// (Senders, Domains & Dedicated IPs → Domains, vérification par DNS), sans
// quoi l'envoi échoue (voir le contrôle de `reponse.ok` dans envoyerViaBrevo
// ci-dessous). Contrairement à Resend, cette adresse n'a pas besoin d'être
// réellement consultée : seul le domaine est vérifié, pas chaque boîte.
const EXPEDITEUR = process.env.BREVO_FROM_EMAIL ?? "PrepaStan <contact@prepastan.fr>";

// Adresse où atterrissent les réponses à nos emails (ex. un étudiant qui
// répond à sa convocation) — distincte de l'expéditeur ci-dessus. Simple
// en-tête email standard, sans aucune configuration ni vérification côté
// Brevo : optionnelle (pas d'en-tête Reply-To du tout si absente).
const REPONDRE_A = process.env.EMAIL_REPLY_TO;

// Destinataire(s) du résumé hebdomadaire (voir envoyerEmailResumeHebdomadaire
// plus bas) — une ou plusieurs adresses réellement surveillées séparées par
// une virgule, pas forcément celles d'un compte ADMIN de l'appli (voir
// orgad1@stanislas-nice.com, déjà utilisée comme Reply-To ci-dessus, et sa
// valeur brute EMAIL_RESUME_HEBDO_BRUT réutilisée telle quelle comme repli
// par défaut de DESTINATAIRES_ALERTE_ADMIN juste en dessous).
const EMAIL_RESUME_HEBDO_BRUT = process.env.EMAIL_RESUME_HEBDO ?? "orgad1@stanislas-nice.com";
const DESTINATAIRES_RESUME_HEBDO = EMAIL_RESUME_HEBDO_BRUT.split(",")
  .map((adresse) => adresse.trim())
  .filter(Boolean);

// Destinataire(s) de l'alerte "échec d'envoi détecté" (voir
// envoyerEmailAlerteEchecsEnvoi plus bas) — une ou plusieurs adresses
// séparées par une virgule. Volontairement distincte de
// DESTINATAIRES_RESUME_HEBDO ci-dessus (public différent : celui-ci est
// pensé pour un administrateur technique de l'appli, pas forcément la même
// personne que le suivi hebdomadaire). Par défaut, à défaut de variable
// dédiée, repart sur la même adresse que le résumé hebdomadaire plutôt que
// de ne jamais alerter personne.
const DESTINATAIRES_ALERTE_ADMIN = (process.env.EMAIL_ALERTE_ADMIN ?? EMAIL_RESUME_HEBDO_BRUT)
  .split(",")
  .map((adresse) => adresse.trim())
  .filter(Boolean);

// Destinataire(s) de la notification "invitation du jour même envoyée à tel
// khôlleur" (voir envoyerNotificationInvitationJourMemeEnvoyee plus bas) —
// suivi opérationnel demandé explicitement sur une adresse précise, donc
// une variable dédiée plutôt qu'un repli sur DESTINATAIRES_ALERTE_ADMIN
// (public potentiellement différent : pas forcément pertinent pour
// orgad1@stanislas-nice.com). Vide par défaut : aucune notification tant
// que la variable n'est pas positionnée explicitement.
const DESTINATAIRES_NOTIF_INVITATION_JOUR_MEME = (process.env.EMAIL_NOTIF_INVITATION_JOUR_MEME ?? "")
  .split(",")
  .map((adresse) => adresse.trim())
  .filter(Boolean);

// Même variable que /api/auth/mot-de-passe-oublie et activationCompte.ts
// pour construire un lien absolu — mais sans repli sur l'URL de la requête
// ici (les fonctions ci-dessous n'ont pas accès à `req`, voir leurs appelants
// dans l'historique, ex. src/app/api/referent/sessions/[sessionId]/valider).
// Si NEXTAUTH_URL n'est pas configurée, "PrepaStan" reste du texte simple
// plutôt que de pointer vers un lien cassé.
const LIEN_PREPASTAN = process.env.NEXTAUTH_URL
  ? `<a href="${process.env.NEXTAUTH_URL}">PrepaStan</a>`
  : "PrepaStan";

// Limite de débit prudente et volontairement conservatrice : Brevo autorise
// un débit par seconde nettement plus élevé que l'ancienne limite dure de
// Resend (10 req/s), mais les chiffres exacts varient selon la source — et
// cette marge ne coûte rien, le débit réel de cette appli ne dépassant
// jamais quelques dizaines d'emails d'un coup (publication d'un planning à
// une classe entière). Espacer chaque appel d'au moins INTERVALLE_MIN_MS
// ramène n'importe quelle rafale à un débit soutenable, quelle que soit la
// fonction d'envoi appelante — y compris plusieurs déclenchées en parallèle
// (ex. une publication de planning en même temps qu'un rappel automatique),
// puisque c'est ici, dans l'unique point de passage vers Brevo, et non dans
// chaque boucle d'envoi en masse.
// Réservation de créneau : lecture puis écriture de prochainCreneauDisponible
// entièrement synchrones (aucun await entre les deux), donc jamais de
// concurrence possible même si reserverCreneauEnvoi() est appelée de
// nombreuses fois "en même temps" (Promise.allSettled sur un gros tableau) —
// chaque appel repart toujours du dernier créneau réservé par le précédent.
const INTERVALLE_MIN_MS = 110;
let prochainCreneauDisponible = 0;

function reserverCreneauEnvoi(): Promise<void> {
  const maintenant = Date.now();
  const debut = Math.max(maintenant, prochainCreneauDisponible);
  prochainCreneauDisponible = debut + INTERVALLE_MIN_MS;
  const attente = debut - maintenant;
  return attente > 0 ? new Promise((resolve) => setTimeout(resolve, attente)) : Promise.resolve();
}

// "Nom <email>" -> { name, email } attendu par l'API Brevo (deux champs
// séparés, contrairement au Resend précédent qui acceptait la chaîne telle
// quelle). Sans "<...>" dans la valeur, le nom est simplement omis.
function analyserExpediteur(valeur: string): { name?: string; email: string } {
  const correspondance = valeur.match(/^(.*)<(.+)>$/);
  if (!correspondance) return { email: valeur.trim() };
  const nom = correspondance[1].trim();
  return { name: nom || undefined, email: correspondance[2].trim() };
}

// Point de passage UNIQUE de tous les envois (quel que soit le rôle
// destinataire — kholleur, étudiant, référent, admin) : permet le mode test
// (Paramètres) qui redirige tout vers une même adresse, sans avoir à
// toucher chacune des fonctions d'envoi ci-dessous. Le destinataire réel
// est préfixé dans le sujet pour rester traçable même en mode test. Appelé
// seulement une fois `BREVO_API_KEY` vérifiée définie par l'appelant (voir
// le garde `if (!BREVO_API_KEY) {...}` au début de chaque fonction
// ci-dessous).
async function envoyerViaBrevo({
  destinataire,
  subject,
  html,
}: {
  destinataire: string | string[];
  subject: string;
  html: string;
}): Promise<void> {
  const parametres = await prisma.parametresApplication.findUnique({ where: { id: "singleton" } });
  const modeTest = parametres?.modeTestEmail && parametres.emailModeTest;

  // destinataire accepte aussi un tableau (ex. alerte admin envoyée à
  // plusieurs adresses à la fois) — toujours un seul appel Brevo, jamais une
  // boucle d'appels séparés, pour ne pas multiplier inutilement le débit
  // réservé ci-dessus ni les risques d'échec partiel entre destinataires.
  const destinataires = Array.isArray(destinataire) ? destinataire : [destinataire];
  const libelleDestinataires = destinataires.join(", ");

  await reserverCreneauEnvoi();
  const reponse = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "api-key": BREVO_API_KEY!,
    },
    body: JSON.stringify({
      sender: analyserExpediteur(EXPEDITEUR),
      to: modeTest
        ? [{ email: parametres!.emailModeTest! }]
        : destinataires.map((email) => ({ email })),
      ...(REPONDRE_A ? { replyTo: { email: REPONDRE_A } } : {}),
      subject: modeTest ? `[TEST — destinataire réel : ${libelleDestinataires}] ${subject}` : subject,
      htmlContent: html,
    }),
  });
  // L'API REST de Brevo renvoie un vrai code HTTP non-2xx en cas de refus
  // (ex. 402 pour un quota journalier/mensuel dépassé, 400 pour un domaine
  // non vérifié) — un simple contrôle de `reponse.ok` suffit donc ici,
  // contrairement au SDK Resend utilisé auparavant qui ne levait JAMAIS
  // d'exception pour un refus côté API (uniquement pour une panne réseau),
  // laissant chaque refus passer totalement inaperçu malgré le try/catch de
  // chaque fonction d'envoi ci-dessous (bug corrigé ici à l'occasion de
  // cette migration).
  if (!reponse.ok) {
    const corps = await reponse.text();
    throw new Error(`Brevo a refusé l'envoi (${reponse.status}) : ${corps}`);
  }
}

// Journalise un échec d'envoi : console (comme avant) + une ligne en base
// (EchecEnvoiEmail), consultable sur /admin/suivi plutôt que de rester
// enfoui dans les logs du conteneur. Volontairement séparée de l'appel à
// envoyerViaBrevo ci-dessus : chaque fonction d'envoi ci-dessous reste seule
// à connaître son propre `type` et son `contexte` (classe/semaine/
// discipline le cas échéant). N'aggrave jamais l'échec d'origine si
// l'écriture en base échoue à son tour (ex. base momentanément
// injoignable) : simple log de secours, jamais relancé vers l'appelant.
async function enregistrerEchecEnvoi({
  type,
  destinataire,
  contexte,
  erreur,
}: {
  type: string;
  destinataire: string;
  contexte?: string;
  erreur: unknown;
}): Promise<void> {
  const message = erreur instanceof Error ? erreur.message : String(erreur);
  console.error(
    `Échec de l'envoi de l'email (${type}) à ${destinataire}${contexte ? ` [${contexte}]` : ""} :`,
    erreur
  );
  try {
    await prisma.echecEnvoiEmail.create({ data: { type, destinataire, contexte: contexte ?? null, erreur: message } });
  } catch (err) {
    console.error("Échec de l'enregistrement en base de l'échec d'envoi ci-dessus :", err);
  }
}

export type CreneauEmail = {
  date: Date;
  heureDebut: string;
  heureFin: string;
  disciplineNom: string;
  salleNom: string;
  eleves: string[];
};

function formaterDate(date: Date): string {
  return date.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
}

// Sans le jour de la semaine (contrairement à formaterDate ci-dessus) :
// utilisée pour une borne de semaine ("du X au Y"), où le jour est déjà
// implicite (lundi/vendredi) — voir envoyerEmailConvocationKholle.
function formaterDateCourte(date: Date): string {
  return date.toLocaleDateString("fr-FR", { day: "numeric", month: "long" });
}

// Le corps personnalisable (Paramètres) est du texte brut saisi dans une
// simple textarea, jamais du HTML : on échappe les caractères spéciaux puis
// on convertit les retours à la ligne, plutôt que d'injecter tel quel dans
// l'email (qui casserait sinon le rendu si l'admin tape un "<" ou "&").
function corpsPersonnaliseEnHtml(corps: string): string {
  const echappe = corps
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  return echappe
    .split("\n\n")
    .map((paragraphe) => `<p>${paragraphe.replaceAll("\n", "<br>")}</p>`)
    .join("");
}

function resoudreCorps(
  modelePersonnalise: string | null | undefined,
  defaut: string,
  destinataire: { nom: string; prenom: string }
): string {
  const modele = modelePersonnalise?.trim() ? modelePersonnalise : defaut;
  return corpsPersonnaliseEnHtml(remplacerPlaceholders(modele, destinataire));
}

// Envoie au kholleur le récapitulatif de ses créneaux pour la semaine qui
// vient d'être publiée. N'échoue jamais bruyamment : une erreur d'envoi est
// juste loguée, pour ne pas empêcher la publication du planning côté admin.
export async function envoyerEmailPublicationPlanning({
  destinataire,
  nomKholleur,
  prenomKholleur,
  classeNom,
  semaine,
  creneaux,
  corpsPersonnalise,
}: {
  destinataire: string;
  nomKholleur: string;
  prenomKholleur: string;
  classeNom: string;
  semaine: number;
  creneaux: CreneauEmail[];
  corpsPersonnalise?: string | null;
}): Promise<void> {
  if (!BREVO_API_KEY) {
    console.warn(`BREVO_API_KEY non configuré : email de publication non envoyé à ${destinataire}`);
    return;
  }

  const lignes = creneaux
    .map(
      (c) =>
        `<tr><td>${formaterDate(c.date)}</td><td>${c.heureDebut}-${c.heureFin}</td>` +
        `<td>${c.disciplineNom}</td><td>${c.salleNom}</td><td>${c.eleves.join(", ")}</td></tr>`
    )
    .join("");

  const corps = resoudreCorps(corpsPersonnalise, MODELES_EMAIL_PAR_DEFAUT.KHOLLEUR, {
    nom: nomKholleur,
    prenom: prenomKholleur,
  });

  try {
    await envoyerViaBrevo({
      destinataire,
      subject: `PrepaStan — Planning ${classeNom} semaine ${semaine} publié`,
      html: `
        ${corps}
        <p>Voici le planning de la classe ${classeNom} (semaine ${semaine}) :</p>
        <table cellpadding="6" style="border-collapse: collapse;">
          <thead>
            <tr style="text-align:left;">
              <th>Jour</th><th>Horaire</th><th>Discipline</th><th>Salle</th><th>Élèves</th>
            </tr>
          </thead>
          <tbody>${lignes}</tbody>
        </table>
        <p>Connectez-vous à ${LIEN_PREPASTAN} pour saisir les notes et appréciations.</p>
      `,
    });
  } catch (err) {
    await enregistrerEchecEnvoi({
      type: "publication_planning",
      destinataire,
      contexte: `${classeNom} semaine ${semaine}`,
      erreur: err,
    });
  }
}

// Mot de passe oublié, tous rôles confondus (kholleur, référent, élève,
// admin). Le lien contient le token en clair (jamais stocké en base, voir
// TokenReinitialisationMotDePasse). N'échoue jamais bruyamment, comme les
// autres emails ci-dessus.
export async function envoyerEmailReinitialisationMotDePasse({
  destinataire,
  nomUtilisateur,
  lien,
}: {
  destinataire: string;
  nomUtilisateur: string;
  lien: string;
}): Promise<void> {
  if (!BREVO_API_KEY) {
    console.warn(`BREVO_API_KEY non configuré : email de réinitialisation non envoyé à ${destinataire}`);
    return;
  }

  try {
    await envoyerViaBrevo({
      destinataire,
      subject: "PrepaStan — Réinitialisation de votre mot de passe",
      html: `
        <p>Bonjour ${nomUtilisateur},</p>
        <p>Vous avez demandé la réinitialisation de votre mot de passe PrepaStan.
        Cliquez sur le lien ci-dessous pour en choisir un nouveau (valable 1 heure) :</p>
        <p><a href="${lien}">${lien}</a></p>
        <p>Si vous n'êtes pas à l'origine de cette demande, ignorez simplement cet email :
        votre mot de passe actuel reste inchangé.</p>
      `,
    });
  } catch (err) {
    await enregistrerEchecEnvoi({ type: "reinitialisation_mot_de_passe", destinataire, erreur: err });
  }
}

// Construction pure (sujet + HTML), séparée de l'envoi : réutilisée telle
// quelle par /api/admin/envoi-identifiants/apercu pour prévisualiser le
// rendu exact d'un email d'activation sans jamais l'envoyer — utile
// notamment en démo, où les adresses synthétiques (ex. @demo.prepastan.local)
// ne peuvent de toute façon recevoir aucun email réel (voir BREVO_API_KEY,
// volontairement absente de .env.demo).
export function construireEmailActivationCompte({
  prenom,
  nom,
  lien,
}: {
  prenom: string;
  nom: string;
  lien: string;
}): { subject: string; html: string } {
  return {
    subject: "PREPASTAN - Bienvenue sur votre espace de gestion des Khôlles",
    html: `
        <p>Bonjour ${prenom} ${nom},</p>
        <p>Bienvenue sur votre espace de gestion des khôlles !</p>
        <p>Un compte personnel a été créé à votre intention. Il vous permettra de recevoir par mail vos
        plannings de khôlles, les notifications et de saisir puis valider vos notes et commentaires, qui
        seront ensuite transmis aux professeurs référents et aux étudiants.</p>
        <p>Pour accéder à votre espace personnel, nous vous invitons à définir votre mot de passe en
        cliquant sur le lien ci-dessous :</p>
        <p><a href="${lien}">${lien}</a></p>
        <p>Ce lien est valable pendant 7 jours.</p>
        <p>Nous vous souhaitons une agréable prise en main de cet outil.</p>
        <p>Bien cordialement,<br>L'équipe de la prépa D1 Droit-Économie</p>
      `,
  };
}

// Premier email reçu par un compte fraîchement créé (ajout individuel ou
// import CSV) : pas de mot de passe en clair, un lien à usage unique (7
// jours, voir DUREE_VALIDITE_TOKEN_ACTIVATION_MS) vers la même page que
// "mot de passe oublié", où la personne choisit elle-même son mot de passe
// avant sa toute première connexion. N'échoue jamais bruyamment, comme les
// autres emails ci-dessus.
export async function envoyerEmailActivationCompte({
  destinataire,
  prenom,
  nom,
  lien,
}: {
  destinataire: string;
  prenom: string;
  nom: string;
  lien: string;
}): Promise<void> {
  if (!BREVO_API_KEY) {
    console.warn(`BREVO_API_KEY non configuré : email d'activation non envoyé à ${destinataire}`);
    return;
  }

  const { subject, html } = construireEmailActivationCompte({ prenom, nom, lien });

  try {
    await envoyerViaBrevo({ destinataire, subject, html });
  } catch (err) {
    await enregistrerEchecEnvoi({ type: "activation_compte", destinataire, erreur: err });
  }
}

// Notifie un professeur référent que tous les kholleurs de sa session ont
// validé leur grille de notation : il peut désormais valider la session à
// son tour (voir /api/kholleur/sessions/[sessionId]/valider, qui détecte ce
// moment). N'échoue jamais bruyamment (jamais de throw), mais renvoie false
// en cas d'échec — utilisé par le rappel périodique (rappelsNotation.ts),
// qui doit savoir si l'envoi a réellement eu lieu avant de marquer "déjà
// envoyé" (RappelValidationReferentEnvoye), sans quoi un échec ponctuel
// empêcherait définitivement toute nouvelle tentative pour ce référent.
export async function envoyerEmailGrillesValidees({
  destinataire,
  nomReferent,
  prenomReferent,
  classeNom,
  disciplineNom,
  semaine,
  dateDebutSemaine,
  corpsPersonnalise,
}: {
  destinataire: string;
  nomReferent: string;
  prenomReferent: string;
  classeNom: string;
  disciplineNom: string;
  semaine: number;
  dateDebutSemaine: Date;
  corpsPersonnalise?: string | null;
}): Promise<boolean> {
  if (!BREVO_API_KEY) {
    console.warn(`BREVO_API_KEY non configuré : email de grilles validées non envoyé à ${destinataire}`);
    return false;
  }

  const corps = resoudreCorps(corpsPersonnalise, MODELES_EMAIL_PAR_DEFAUT.REFERENT, {
    nom: nomReferent,
    prenom: prenomReferent,
  });

  try {
    await envoyerViaBrevo({
      destinataire,
      subject:
        `PREPASTAN — ${disciplineNom}, ${classeNom} - Semaine ${formaterDateCourte(dateDebutSemaine)} – ` +
        `Sessions à valider`,
      html: `
        ${corps}
        <table cellpadding="6" style="border-collapse: collapse;">
          <thead>
            <tr style="text-align:left;">
              <th>Classe</th><th>Discipline</th><th>Semaine</th>
            </tr>
          </thead>
          <tbody>
            <tr><td>${classeNom}</td><td>${disciplineNom}</td><td>${semaine}</td></tr>
          </tbody>
        </table>
        <p>Pour consulter les notes et les commentaires, puis valider la session, nous vous invitons à vous
        connecter à votre espace personnel PREPASTAN en cliquant sur le lien ci-dessous :</p>
        <p>${LIEN_PREPASTAN}</p>
        <p>Bien cordialement,<br>L'équipe de la prépa D1 Droit-Économie</p>
      `,
    });
    return true;
  } catch (err) {
    await enregistrerEchecEnvoi({
      type: "grilles_validees",
      destinataire,
      contexte: `${disciplineNom}, ${classeNom} semaine ${semaine}`,
      erreur: err,
    });
    return false;
  }
}

// Notifie un élève que sa note et son appréciation sont disponibles, une
// fois la session clôturée par le professeur référent (voir
// /api/referent/sessions/[sessionId]/valider). N'envoyé qu'aux élèves ayant
// un compte de connexion (Eleve.utilisateurId non nul). N'échoue jamais
// bruyamment, comme les autres emails ci-dessus.
export async function envoyerEmailNoteDisponible({
  destinataire,
  nomEleve,
  prenomEleve,
  classeNom,
  disciplineNom,
  semaine,
  dateDebutSemaine,
  corpsPersonnalise,
}: {
  destinataire: string;
  nomEleve: string;
  prenomEleve: string;
  classeNom: string;
  disciplineNom: string;
  semaine: number;
  dateDebutSemaine: Date;
  corpsPersonnalise?: string | null;
}): Promise<void> {
  if (!BREVO_API_KEY) {
    console.warn(`BREVO_API_KEY non configuré : email de note disponible non envoyé à ${destinataire}`);
    return;
  }

  const corps = resoudreCorps(corpsPersonnalise, MODELES_EMAIL_PAR_DEFAUT.ELEVE, {
    nom: nomEleve,
    prenom: prenomEleve,
  });

  try {
    await envoyerViaBrevo({
      destinataire,
      subject:
        `PREPASTAN — ${disciplineNom}, ${classeNom} — Semaine ${formaterDateCourte(dateDebutSemaine)} — ` +
        `Résultats de vos khôlles`,
      html: `
        ${corps}
        <table cellpadding="6" style="border-collapse: collapse;">
          <thead>
            <tr style="text-align:left;">
              <th>Classe</th><th>Discipline</th><th>Semaine</th>
            </tr>
          </thead>
          <tbody>
            <tr><td>${classeNom}</td><td>${disciplineNom}</td><td>${semaine}</td></tr>
          </tbody>
        </table>
        <p>Pour consulter vos notes et l'appréciation de vos khôlleurs, nous vous invitons à vous connecter
        à votre espace personnel PREPASTAN en cliquant sur le lien ci-dessous :</p>
        <p>${LIEN_PREPASTAN}</p>
        <p>Bien cordialement,<br>L'équipe de la prépa D1 Droit-Économie</p>
      `,
    });
  } catch (err) {
    await enregistrerEchecEnvoi({
      type: "note_disponible",
      destinataire,
      contexte: `${disciplineNom}, ${classeNom} semaine ${semaine}`,
      erreur: err,
    });
  }
}

export type CreneauConvocationEmail = {
  date: Date;
  // Absente pour les créneaux créés avant l'introduction de ce champ (voir
  // Creneau.heureDebutPreparation côté schema.prisma) : on retombe alors sur
  // heureDebut, comme partout ailleurs dans l'appli.
  heureDebutPreparation: string | null;
  heureDebut: string;
  heureFin: string;
  disciplineNom: string;
  salleNom: string;
  kholleurNom: string;
};

// Convoque un élève à sa/ses khôlle(s) de la semaine qui vient d'être
// publiée (voir /api/admin/planification/[classeId]/[semaine]/publier) :
// jour, heure de début de préparation, heure de passage, discipline,
// kholleur, salle — tout ce qu'il lui faut pour s'y présenter sans avoir à
// se connecter. N'envoyé qu'aux élèves ayant un compte de connexion (comme
// envoyerEmailNoteDisponible). Pas de corps personnalisable (contrairement
// aux emails ci-dessus) : le contenu est entièrement factuel, rien à
// reformuler par l'admin. N'échoue jamais bruyamment, comme les autres
// emails ci-dessus.
export async function envoyerEmailConvocationKholle({
  destinataire,
  nomEleve,
  prenomEleve,
  classeNom,
  semaine,
  dateDebutSemaine,
  dateFinSemaine,
  creneaux,
}: {
  destinataire: string;
  nomEleve: string;
  prenomEleve: string;
  classeNom: string;
  semaine: number;
  dateDebutSemaine: Date;
  dateFinSemaine: Date;
  creneaux: CreneauConvocationEmail[];
}): Promise<void> {
  if (!BREVO_API_KEY) {
    console.warn(`BREVO_API_KEY non configuré : email de convocation non envoyé à ${destinataire}`);
    return;
  }

  const lignes = creneaux
    .map(
      (c) =>
        `<tr><td>${formaterDate(c.date)}</td><td>${c.heureDebutPreparation ?? c.heureDebut}</td>` +
        `<td>${c.heureDebut}-${c.heureFin}</td><td>${c.disciplineNom}</td><td>${c.kholleurNom}</td>` +
        `<td>${c.salleNom}</td></tr>`
    )
    .join("");

  const periode = `${formaterDateCourte(dateDebutSemaine)} au ${formaterDateCourte(dateFinSemaine)}`;

  try {
    await envoyerViaBrevo({
      destinataire,
      subject: `PREPASTAN — Convocation : khôlle(s) ${classeNom} semaine du ${periode}`,
      html: `
        <p>Bonjour ${prenomEleve} ${nomEleve},</p>
        <p>Vous trouverez ci-dessous votre convocation aux khôlles de la semaine du ${periode} pour la
        classe de ${classeNom}.</p>
        <p>Les étudiants étant susceptibles de passer deux khôlles différentes le même jour, nous vous
        remercions de veiller au respect des horaires indiqués.</p>
        <table cellpadding="6" style="border-collapse: collapse;">
          <thead>
            <tr style="text-align:left;">
              <th>Jour</th><th>Début de préparation</th><th>Passage</th><th>Discipline</th><th>Khôlleur</th><th>Salle</th>
            </tr>
          </thead>
          <tbody>${lignes}</tbody>
        </table>
        <p>Nous vous remercions de vous présenter dès l'heure indiquée dans la colonne « Début de
        préparation ».</p>
        <p>Nous vous souhaitons une bonne préparation !<br>L'équipe de la prépa D1 Droit-Économie</p>
      `,
    });
  } catch (err) {
    await enregistrerEchecEnvoi({
      type: "convocation",
      destinataire,
      contexte: `${classeNom} semaine ${semaine}`,
      erreur: err,
    });
  }
}

// Invitation envoyée au kholleur le matin même de sa khôlle, une fois par
// jour (voir envoyerInvitationsJourMemeEnAttente dans
// src/lib/rappelsNotation.ts), listant toutes ses khôlles du jour — qu'il
// khôlle une seule fois ou plusieurs fois dans la journée, sur une ou
// plusieurs disciplines/classes. N'échoue jamais bruyamment (jamais de
// throw), mais renvoie false en cas d'échec — contrairement à
// envoyerEmailPublicationPlanning ci-dessus, l'appelant doit savoir si
// l'envoi a réellement eu lieu avant de marquer "déjà envoyé aujourd'hui"
// (RappelJourMemeEnvoye), sans quoi un échec ponctuel empêcherait
// définitivement toute nouvelle tentative ce jour-là.
export async function envoyerEmailInvitationNotationJourMeme({
  destinataire,
  nomKholleur,
  creneaux,
}: {
  destinataire: string;
  nomKholleur: string;
  creneaux: CreneauEmail[];
}): Promise<boolean> {
  if (!BREVO_API_KEY) {
    console.warn(`BREVO_API_KEY non configuré : email d'invitation (jour même) non envoyé à ${destinataire}`);
    return false;
  }

  const lignes = creneaux
    .map(
      (c) =>
        `<tr><td>${c.heureDebut}-${c.heureFin}</td><td>${c.disciplineNom}</td>` +
        `<td>${c.salleNom}</td><td>${c.eleves.join(", ")}</td></tr>`
    )
    .join("");

  try {
    await envoyerViaBrevo({
      destinataire,
      subject: "PREPASTAN — Lien pour saisir les notes et commentaires de vos khôlles du jour",
      html: `
        <p>Bonjour ${nomKholleur},</p>
        <p>Vous trouverez ci-dessous les horaires de vos khôlles du jour ainsi que l'ordre de passage des
        étudiants.</p>
        <table cellpadding="6" style="border-collapse: collapse;">
          <thead>
            <tr style="text-align:left;">
              <th>Horaire</th><th>Discipline</th><th>Salle</th><th>Élèves</th>
            </tr>
          </thead>
          <tbody>${lignes}</tbody>
        </table>
        <p>À l'issue de chaque khôlle, nous vous invitons à saisir les notes et les appréciations dans votre
        espace PREPASTAN en suivant le lien ci-dessous.</p>
        <p>${LIEN_PREPASTAN}</p>
        <p>Nous vous souhaitons de bonnes khôlles.</p>
        <p>Bien cordialement,<br>L'équipe de la prépa D1 Droit-Économie</p>
      `,
    });
    return true;
  } catch (err) {
    await enregistrerEchecEnvoi({ type: "invitation_jour_meme", destinataire, erreur: err });
    return false;
  }
}

// Digest hebdomadaire envoyé à DESTINATAIRES_RESUME_HEBDO (voir
// envoyerResumeHebdomadaireSiNecessaire dans src/lib/resumeHebdomadaire.ts,
// appelée chaque lundi matin) : ce que ce destinataire pourrait vouloir
// savoir sans avoir à se connecter — clôtures et validations de la semaine
// écoulée, échecs d'envoi d'email, et l'état actuel des sessions encore
// bloquées (pas limité à la semaine, puisqu'une session bloquée depuis
// avant reste pertinente). N'échoue jamais bruyamment, comme les autres
// emails ci-dessus.
export async function envoyerEmailResumeHebdomadaire({
  cloturesSemaine,
  validationsSemaine,
  echecsSemaine,
  nombreSessionsBloquees,
  plusAncienne,
}: {
  cloturesSemaine: number;
  validationsSemaine: number;
  echecsSemaine: number;
  nombreSessionsBloquees: number;
  plusAncienne: { classeNom: string; disciplineNom: string; semaine: number; jours: number } | null;
}): Promise<void> {
  if (!BREVO_API_KEY) {
    console.warn(
      `BREVO_API_KEY non configuré : résumé hebdomadaire non envoyé à ${DESTINATAIRES_RESUME_HEBDO.join(", ")}`
    );
    return;
  }

  try {
    await envoyerViaBrevo({
      destinataire: DESTINATAIRES_RESUME_HEBDO,
      subject: "PrepaStan — Résumé de la semaine",
      html: `
        <p>Bonjour,</p>
        <p>Voici le résumé de la semaine écoulée :</p>
        <ul>
          <li>${cloturesSemaine} session(s) clôturée(s) par un référent</li>
          <li>${validationsSemaine} grille(s) validée(s) par un khôlleur</li>
          <li>${echecsSemaine} échec(s) d'envoi d'email</li>
        </ul>
        <p>
          ${nombreSessionsBloquees} session(s) actuellement publiée(s) mais pas encore clôturée(s)
          ${
            plusAncienne
              ? `, la plus ancienne : ${plusAncienne.disciplineNom}, ${plusAncienne.classeNom} semaine ` +
                `${plusAncienne.semaine} (depuis ${plusAncienne.jours} jour(s))`
              : ""
          }.
        </p>
        <p>Connectez-vous à ${LIEN_PREPASTAN} (écran Suivi) pour le détail.</p>
      `,
    });
  } catch (err) {
    await enregistrerEchecEnvoi({
      type: "resume_hebdomadaire",
      destinataire: DESTINATAIRES_RESUME_HEBDO.join(", "),
      erreur: err,
    });
  }
}

export type EchecEnvoiPourAlerte = {
  type: string;
  destinataire: string;
  contexte: string | null;
  erreur: string;
  dateEnvoi: Date;
};

// Alerte groupée envoyée dès qu'un échec d'envoi (n'importe quel type :
// convocation, invitation du jour même, rappel référent...) n'a encore
// jamais été alerté (voir alerterEchecsEnvoiEnAttente dans
// src/lib/alertesAdmin.ts) — contrairement au résumé hebdomadaire ci-dessus
// qui ne fait que compter les échecs de la semaine sans détail, celle-ci
// liste chaque échec individuellement et part en quasi temps réel (au
// prochain passage de la vérification périodique, toutes les 15 min), pas
// seulement le lundi matin. Ne journalise volontairement PAS un éventuel
// échec de l'alerte elle-même dans EchecEnvoiEmail (risque de boucle
// d'alertes sur des alertes) : un simple log console suffit, et l'appelant
// retente au contrôle périodique suivant tant que ces échecs restent non
// alertés.
export async function envoyerEmailAlerteEchecsEnvoi({
  echecs,
}: {
  echecs: EchecEnvoiPourAlerte[];
}): Promise<boolean> {
  if (!BREVO_API_KEY) {
    console.warn("BREVO_API_KEY non configuré : alerte d'échecs d'envoi non envoyée");
    return false;
  }

  const lignes = echecs
    .map(
      (e) =>
        `<li>${e.dateEnvoi.toLocaleString("fr-FR", { timeZone: "Europe/Paris" })} — ` +
        `<strong>${e.type}</strong> — ${e.destinataire}${e.contexte ? ` [${e.contexte}]` : ""} — ${e.erreur}</li>`
    )
    .join("");

  try {
    await envoyerViaBrevo({
      destinataire: DESTINATAIRES_ALERTE_ADMIN,
      subject: `PrepaStan — ${echecs.length} échec(s) d'envoi d'email détecté(s)`,
      html: `
        <p>Bonjour,</p>
        <p>${echecs.length} échec(s) d'envoi d'email ont été détectés sur PrepaStan :</p>
        <ul>${lignes}</ul>
        <p>Connectez-vous à ${LIEN_PREPASTAN} (écran Suivi) pour le détail.</p>
      `,
    });
    return true;
  } catch (err) {
    console.error("Échec de l'envoi de l'alerte d'échecs d'envoi :", err);
    return false;
  }
}

// Notification de suivi (pas une alerte d'échec) : informe, à chaque
// invitation du jour même réellement envoyée à un kholleur (voir
// envoyerInvitationsJourMemeEnAttente dans rappelsNotation.ts), qui vient
// de la recevoir et pour combien de créneaux — demandé explicitement pour
// suivre au fil de l'eau que ces emails partent bien. Fire-and-forget
// volontaire (comme envoyerEmailPublicationPlanning et consorts) : un échec
// de CETTE notification ne doit jamais faire paraître l'invitation
// elle-même en échec, qui a déjà réussi à ce stade — simple log en cas de
// problème, jamais remonté à l'appelant. N'envoie rien si
// EMAIL_NOTIF_INVITATION_JOUR_MEME n'est pas configurée (fonctionnalité
// désactivée par défaut).
export async function envoyerNotificationInvitationJourMemeEnvoyee({
  kholleurNom,
  kholleurPrenom,
  kholleurEmail,
  nbCreneaux,
}: {
  kholleurNom: string;
  kholleurPrenom: string;
  kholleurEmail: string;
  nbCreneaux: number;
}): Promise<void> {
  if (!BREVO_API_KEY || DESTINATAIRES_NOTIF_INVITATION_JOUR_MEME.length === 0) return;

  try {
    await envoyerViaBrevo({
      destinataire: DESTINATAIRES_NOTIF_INVITATION_JOUR_MEME,
      subject: `PrepaStan — invitation du jour envoyée à ${kholleurPrenom} ${kholleurNom}`,
      html: `
        <p>
          L'email "Vous khôllez aujourd'hui" vient d'être envoyé à
          <strong>${kholleurPrenom} ${kholleurNom}</strong> (${kholleurEmail}),
          pour ${nbCreneaux} créneau(x) aujourd'hui.
        </p>
      `,
    });
  } catch (err) {
    console.error(`Échec de la notification de suivi (invitation jour même envoyée à ${kholleurEmail}) :`, err);
  }
}
