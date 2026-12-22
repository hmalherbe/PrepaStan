import { requirePageSession } from "@/lib/auth";

export default async function GuidePage() {
  await requirePageSession(["ADMIN"]);

  return (
    <main className="container">
      <h1>Guide d&apos;utilisation</h1>

      <div className="carte">
        <p>
          Cette page est réservée aux administrateurs. Elle explique comment gérer PrepaStan au quotidien, et
          détaille aussi ce que voient et font les khôlleurs, les professeurs référents et les étudiants — pour que
          vous puissiez répondre à leurs questions ou reprendre certains passages dans un message d&apos;accueil.
        </p>
      </div>

      <div className="carte">
        <h2>Vue d&apos;ensemble</h2>
        <p>
          PrepaStan organise les khôlles d&apos;une classe préparatoire, semaine par semaine. Le cycle
          habituel :
        </p>
        <ol>
          <li>
            L&apos;admin fixe les quotas de la semaine (qui khôlle quoi, avec quel khôlleur, à quelle heure) et lance
            le calcul automatique du planning.
          </li>
          <li>
            L&apos;admin relit le résultat, ajuste si besoin, puis le publie — les khôlleurs sont notifiés par
            email (récapitulatif de leurs créneaux), et les étudiants reçoivent leur convocation (jour, kholleur,
            heures de préparation et de passage, salle).
          </li>
          <li>Chaque khôlleur saisit les notes et appréciations de ses créneaux, puis valide sa grille.</li>
          <li>
            Une fois tous les khôlleurs d&apos;une session (classe + discipline + semaine) validés, le professeur
            référent de cette discipline est notifié : il valide à son tour la session.
          </li>
          <li>Les notes et appréciations deviennent alors visibles aux étudiants concernés (email de notification).</li>
        </ol>
        <p>Quatre rôles existent, une même personne pouvant cumuler plusieurs rôles sous un seul compte :</p>
        <ul>
          <li><strong>Administrateur</strong> — gère toutes les données et le planning.</li>
          <li><strong>Khôlleur</strong> — fait passer des khôlles, saisit notes et appréciations.</li>
          <li><strong>Professeur référent</strong> — valide les sessions d&apos;une discipline pour une classe.</li>
          <li><strong>Étudiant</strong> — consulte ses notes (si un compte lui a été créé).</li>
        </ul>
      </div>

      <div className="carte">
        <h2>Pour vous, administrateur</h2>

        <h3>Les données de base</h3>
        <ul>
          <li>
            <strong>Classes</strong> — une classe appartient à une année scolaire (sélecteur en haut de l&apos;écran).
            Vous lui assignez des disciplines, et pouvez la supprimer même si elle contient déjà des étudiants, des
            sessions ou des notes : un avertissement détaillé liste ce qui sera perdu avant confirmation.
          </li>
          <li>
            <strong>Disciplines</strong> — une discipline marquée « langue vivante » (LV) se comporte différemment :
            seul le sous-groupe d&apos;étudiants l&apos;ayant en LV1 ou LV2 y est éligible, pas toute la classe (voir
            plus bas, « effectif attendu »).
          </li>
          <li>
            <strong>Étudiants</strong> — ajout un par un ou import CSV. LV1/LV2 pour les langues vivantes,
            coordonnées (email de contact, téléphone, Parcoursup, établissement d&apos;origine) purement
            informationnelles et sans lien avec un compte de connexion. Un compte de connexion est optionnel : il ne
            se crée que si vous renseignez un email. Vous pouvez aussi cocher une ou plusieurs disciplines dont
            l&apos;étudiant est <strong>dispensé</strong> : il est alors exclu du solveur et de l&apos;effectif
            attendu de ces disciplines, et listé à part sur le détail de chaque semaine concernée.
          </li>
          <li>
            <strong>Enseignants</strong> — une seule grille pour les khôlleurs et les professeurs référents,
            puisqu&apos;une même personne peut cumuler les deux rôles sous un seul compte. Pour chaque personne,
            deux cases à cocher (« Khôlleur » et « Professeur référent ») déterminent quels champs s&apos;affichent
            :
            <ul>
              <li>
                <strong>Khôlleur</strong> — les disciplines qu&apos;elle peut faire passer (« compétences ») ; ses
                disponibilités (récurrentes par jour de semaine, ou ponctuelles) se règlent sur sa fiche détaillée,
                accessible depuis la grille.
              </li>
              <li>
                <strong>Professeur référent</strong> — une ou plusieurs (discipline, classe(s)) : plusieurs
                référents peuvent être associés à une même (classe, discipline) au fil du temps, c&apos;est un
                vivier de personnes éligibles, pas une seule personne figée. Lors de la génération du planning
                d&apos;une semaine, vous choisissez lequel de ce vivier est le référent effectif pour cette semaine
                précise.
              </li>
            </ul>
            Retirer un seul des deux rôles d&apos;une personne qui cumule les deux ne supprime que ce rôle (et ses
            données propres) ; le compte n&apos;est supprimé que s&apos;il ne lui reste alors plus aucun rôle.
          </li>
          <li>
            <strong>Salles</strong> — utilisées pour éviter les conflits d&apos;occupation au même horaire.
          </li>
        </ul>
        <p>
          Sur la plupart de ces écrans, un bouton permet de <strong>tout supprimer d&apos;un coup</strong> et un
          panneau <strong>« Importer depuis un fichier CSV »</strong> accepte un export Excel ou un copier-coller.
          Une ligne déjà présente (même personne) est mise à jour plutôt que dupliquée.
        </p>

        <h3>Planifier une semaine</h3>
        <p>
          Sur l&apos;écran <strong>Planification</strong>, choisissez la classe et le lundi de la semaine à
          planifier, puis ajoutez une ligne de quota par (jour, discipline, khôlleur) avec le nombre
          d&apos;étudiants, l&apos;heure de début et la salle — le solveur (OR-Tools) choisit ensuite lui-même quels
          étudiants précis remplissent chaque quota, en tenant compte de l&apos;historique (diversité des khôlleurs,
          équilibrage des horaires) et de l&apos;alternance LV1/LV2.
        </p>
        <p>
          Juste en dessous, la section optionnelle <strong>Affectations forcées</strong> permet de fixer par avance
          le passage d&apos;un étudiant précis, pour une discipline donnée, avant même que le solveur ne
          s&apos;exécute — utile par exemple pour un étudiant ayant un impératif d&apos;emploi du temps, ou un besoin
          pédagogique avec un khôlleur en particulier. Renseignez un khôlleur et/ou un horaire (au moins l&apos;un
          des deux) :
        </p>
        <ul>
          <li>
            <strong>Khôlleur seul</strong> — l&apos;étudiant passe forcément chez ce khôlleur, mais le solveur reste
            libre de choisir l&apos;horaire parmi les créneaux de son quota.
          </li>
          <li>
            <strong>Horaire seul</strong> (khôlleur sur « Peu importe ») — l&apos;étudiant passe forcément à cette
            heure-là, quel que soit le khôlleur qui l&apos;interroge.
          </li>
          <li>
            <strong>Khôlleur et horaire combinés</strong> — les deux sont fixés : chez ce khôlleur précis, à cette
            heure précise.
          </li>
        </ul>
        <p>
          Une affectation forcée est ponctuelle : propre à la génération en cours, elle n&apos;est jamais mémorisée
          pour les semaines suivantes — à ressaisir si le même besoin se représente.
        </p>
        <p>
          En dessous du tableau, choisissez le <strong>référent de la semaine</strong> pour chaque discipline
          utilisée (une seule sélection, valable pour toutes les lignes de cette discipline). Le
          <strong> récapitulatif par discipline</strong> vous indique, pour chacune, le nombre d&apos;étudiants
          affectés face à l&apos;effectif attendu : l&apos;effectif entier de la classe pour une matière normale.
          Pour les langues vivantes, deux cas : une classe <strong>sans LV2</strong> affiche une ligne par langue
          (chacune doit être intégralement couverte, puisque chaque étudiant n&apos;en a qu&apos;une) ; une classe
          <strong> avec LV2</strong> affiche une ligne combinée <strong>« Langues »</strong>, l&apos;alternance
          LV1/LV2 faisant qu&apos;une langue prise isolément peut être partiellement remplie une semaine donnée —
          seul le total combiné doit couvrir l&apos;effectif entier. Un total en écart (✗) doit être corrigé avant
          de lancer le calcul.
        </p>
        <p>
          Une fois le calcul terminé, vous atterrissez sur l&apos;écran de relecture du planning : vous pouvez
          ajuster un créneau (horaire, salle, khôlleur), puis <strong>publier</strong> — ce qui envoie l&apos;email
          récapitulatif à chaque khôlleur concerné, ainsi qu&apos;à chaque étudiant sa{" "}
          <strong>convocation</strong> (jour, kholleur, heures de préparation et de passage, salle). Republier une
          semaine déjà publiée la repasse en brouillon (les khôlleurs doivent revalider). L&apos;écran{" "}
          <strong>Historique</strong> liste tous les plannings générés, avec qui a validé ou non.
        </p>
        <p>
          Trois boutons, à côté de &laquo; Régénérer &raquo; et &laquo; Imprimer &raquo; (et aussi présents sur
          l&apos;écran <strong>Historique</strong>), permettent de renvoyer un email à tout moment — sans rien
          republier ni modifier. Grisés tant que la semaine est encore un brouillon (rien à renvoyer) :
        </p>
        <ul>
          <li>
            <strong>Renvoyer planning aux kholleurs</strong> et <strong>Renvoyer convocation aux étudiants</strong>{" "}
            ouvrent une fenêtre listant les kholleurs (ou étudiants) concernés par toutes les disciplines déjà
            publiées de la semaine, tous cochés par défaut : décochez qui vous voulez avant d&apos;envoyer (ex.
            un seul khôlleur qui dit n&apos;avoir rien reçu), ou laissez tout coché pour renvoyer à tout le monde
            comme avant.
          </li>
          <li>
            <strong>Renvoyer validation au professeur référent</strong> renvoie directement à tous les référents
            concernés (sans fenêtre de sélection) l&apos;email les invitant à valider une session — seulement
            pour celles dont les grilles kholleur sont déjà toutes validées et qui ne sont pas encore clôturées.
          </li>
        </ul>
        <p>
          Le bouton <strong>Imprimer</strong> produit une page par jour, comme à l&apos;écran, mais avec les
          langues vivantes de chaque jour regroupées en tête de page (plutôt que mélangées aux autres
          disciplines dans l&apos;ordre alphabétique habituel) et un tableau séparé par discipline (toutes les
          langues partageant un seul tableau, séparées entre elles par un trait bleu épais — jamais redécoupées
          en plusieurs tableaux). Ce même trait bleu épais marque aussi un changement de kholleur au sein d&apos;une
          même discipline ; un simple trait fin sépare en revanche deux étudiants qui passent avec le même
          kholleur. Chaque tableau est encadré d&apos;un trait épais et a sa propre entête (Discipline, Étudiants,
          Préparation, Khôlle, Kholleur, Salle, écrite en bleu), séparée du tableau suivant par 2 cm d&apos;espace,
          et du titre du jour par 2 cm également. La discipline est en gras sur chaque ligne, et les horaires
          utilisent le format «&nbsp;14h00&nbsp;» plutôt que «&nbsp;14:00&nbsp;».
        </p>
        <p>
          Sur ce même écran de relecture, vous pouvez aussi <strong>intervertir deux élèves</strong> : cliquez
          sur un nom d&apos;élève puis sur un second (forcément de la même discipline cette semaine-là), puis
          confirmez — chacun récupère le créneau (horaire, khôlleur, salle) de l&apos;autre. Impossible entre
          deux disciplines différentes (chacun perdrait sa khôlle de la discipline quittée), une fois la
          session clôturée, une fois une note déjà saisie pour l&apos;un des deux, ou si l&apos;échange créerait
          un chevauchement avec une autre khôlle de la semaine.
        </p>
        <p>
          Quand des étudiants passent deux khôlles le même jour, un bouton <strong>« N élève(s) avec 2 khôlles
          le même jour »</strong> apparaît en haut de l&apos;écran de relecture : il ouvre une fenêtre listant,
          pour chacun, l&apos;horaire des deux khôlles (préparation et passage) et l&apos;écart entre elles. Un
          écart négatif (signalé en rouge, « chevauchement ») indique un vrai chevauchement — normalement
          impossible avec le solveur (contrainte dure), donc révélateur d&apos;une incohérence introduite après
          coup (édition manuelle d&apos;un créneau, génération partielle d&apos;une semaine déjà en partie
          planifiée...).
        </p>

        <h3>Suivre l&apos;avancement</h3>
        <p>
          L&apos;écran <strong>Suivi</strong> liste toutes les sessions déjà publiées mais pas encore clôturées par
          le référent, des plus anciennes aux plus récentes, avec le nombre de khôlleurs ayant validé leur grille
          (et les noms de ceux qui n&apos;ont pas encore validé), puis l&apos;état du référent une fois tous les
          khôlleurs passés — pratique pour repérer d&apos;un coup d&apos;œil où ça bloque, sans ouvrir chaque
          session une par une. Une session restée plus d&apos;une semaine sans être clôturée est mise en évidence en
          rouge, et un référent manquant est signalé explicitement. La même page liste aussi les derniers échecs
          d&apos;envoi d&apos;email (quota dépassé, domaine non vérifié, adresse invalide...), tous types
          confondus — un envoi qui échoue ne bloque jamais l&apos;action qui l&apos;a déclenché (publication,
          validation...), d&apos;où l&apos;intérêt de ce suivi pour s&apos;en rendre compte. Un résumé condensé de
          ces mêmes informations (clôtures et validations de la semaine écoulée, échecs d&apos;email, sessions
          encore bloquées) est aussi envoyé par email chaque lundi matin, sans avoir à se connecter.
        </p>
        <p>
          L&apos;écran <strong>Statistiques</strong> (filtrable par classe) montre la charge de chaque khôlleur, le
          score horaire moyen par étudiant, la diversité des khôlleurs vus par étudiant et par discipline, ainsi que
          le taux d&apos;alternance LV1/LV2. Le sous-écran <strong>Distribution des notes</strong> affiche un
          histogramme (par tranches de 2 points), filtrable par discipline et par khôlleur, avec moyenne, médiane et
          écart-type — pour voir la forme de la distribution (resserrée, étalée, bimodale...) plutôt que la seule
          moyenne. Le sous-écran <strong>Écart à la moyenne de classe</strong> affiche, par étudiant et par
          discipline (ou toutes disciplines confondues), l&apos;écart de sa moyenne à celle de la classe dans cette
          même discipline — jamais à une moyenne toutes matières confondues, les barèmes différant d&apos;une
          discipline à l&apos;autre — trié du plus en difficulté au plus en avance, pour repérer rapidement qui
          décroche ou qui survole. Le sous-écran <strong>Notes par khôlleur</strong> liste, toutes classes
          confondues, la note minimale, maximale, moyenne et le nombre de notes attribuées par chaque khôlleur. Le
          sous-écran <strong>Sévérité relative des khôlleurs</strong> visualise ce même repère sous forme
          d&apos;écart (toutes classes confondues, discipline par discipline) : un khôlleur nettement en dessous de
          la moyenne de sa discipline note plus sévèrement que ses pairs, nettement au-dessus plus généreusement.
          Le sous-écran <strong>Nombre de khôlles</strong> affiche deux graphiques en anneau, toutes classes
          confondues : le nombre de sessions par discipline, et le nombre de khôlles dispensées par discipline.
          Le sous-écran <strong>Délai de validation par khôlleur</strong> affiche en barres (triées de la plus longue à la plus
          courte), par khôlleur et toutes classes confondues, le nombre moyen de jours entre la fin de ses khôlles
          d&apos;une session et la validation de sa grille — contrairement au Suivi (qui montre qui bloque{" "}
          <em>en ce moment</em>), celui-ci montre qui traîne <em>habituellement</em>. Le sous-écran{" "}
          <strong>Délai de validation par référent</strong> affiche la même chose côté référent : le délai entre la
          validation de la dernière grille khôlleur d&apos;une session (il peut alors agir) et sa propre validation.
          Le sous-écran <strong>Réactivité des référents</strong> affiche, triés du moins au plus réactif, la part de
          leurs sessions validées spontanément sans qu&apos;une relance automatique n&apos;ait été nécessaire. Le
          sous-écran <strong>Sessions en attente par référent</strong> affiche un instantané (pas une tendance) du
          nombre de sessions actuellement bloquées sous la responsabilité de chaque référent, et combien sont déjà
          prêtes à être validées — pour repérer un référent surchargé sur plusieurs classes/disciplines à la fois.
          Le sous-écran <strong>Évolution de l&apos;activité</strong> affiche, toutes classes confondues, deux
          courbes semaine par semaine (nombre de sessions clôturées, nombre de notes saisies) — pour voir la
          tendance dans le temps plutôt que la seule situation actuelle. Le sous-écran{" "}
          <strong>Évolution de l&apos;activité par référent</strong> en reprend le principe pour un seul référent à
          la fois (choisi dans une liste déroulante) : son propre nombre de validations par semaine, pour distinguer
          un référent régulier d&apos;un référent qui valide par à-coups. Le sous-écran{" "}
          <strong>Notes manquantes</strong> affiche en barres, par classe puis par discipline, le taux de passages
          (parmi les sessions encore ouvertes) auxquels il manque encore une note ou une appréciation — une vue
          agrégée du même repère que le rouge sur les grilles individuelles.
        </p>

        <h3>Envoi des identifiants</h3>
        <p>
          L&apos;écran <strong>Envoi des identifiants</strong> liste tous les comptes khôlleur, référent et
          étudiant, et permet d&apos;envoyer (ou renvoyer) à une sélection l&apos;email d&apos;activation : un
          lien à usage unique, valable 7 jours, où la personne choisit elle-même son mot de passe — jamais un
          mot de passe en clair envoyé par email. Les cases sont pré-cochées sur les comptes qui ne se sont
          jamais connectés, mais ce suivi n&apos;a de sens qu&apos;à partir de sa mise en place : un compte
          actif depuis longtemps peut apparaître à tort &laquo; jamais connecté &raquo; tant qu&apos;il ne
          s&apos;est pas reconnecté depuis, donc vérifiez la sélection avant d&apos;envoyer. Un lien
          <strong> Aperçu</strong> sur chaque ligne affiche le rendu exact de l&apos;email sans jamais
          l&apos;envoyer — pratique pour vérifier le contenu sur une adresse qui ne peut rien recevoir (ex.
          adresse synthétique de démo).
        </p>

        <h3>Prendre la main sur un profil</h3>
        <p>
          L&apos;écran <strong>Prendre la main</strong>, réservé aux administrateurs, permet de vous connecter
          temporairement en tant qu&apos;un étudiant, un khôlleur ou un professeur référent (ex. pour vérifier ce
          qu&apos;il voit, ou l&apos;aider à distance) : il suffit de saisir son email, avec des suggestions
          proposées au fil de la frappe (par nom ou email) — aucun mot de passe à connaître ou ressaisir.
          Impossible sur un compte administrateur. Si la personne cumule plusieurs rôles (ex. khôlleur ET
          référent), on vous demande lequel incarner : la session prend alors exactement ce rôle-là, jamais les
          deux mélangés, pour que
          le menu affiché ne soit jamais ambigu. Un bandeau reste affiché en haut de chaque page tant que
          vous êtes dans ce mode, avec un bouton pour revenir directement à votre compte admin sans ressaisir
          de mot de passe.
        </p>

        <h3>Paramètres</h3>
        <p>
          Sur l&apos;écran <strong>Paramètres</strong>, réglez le délai avant l&apos;envoi d&apos;un rappel
          automatique à un référent qui n&apos;a pas encore validé une session dont toutes les grilles sont
          pourtant déjà validées (vérifié toutes les 15 min, au plus une relance par référent et par session) —
          et personnalisez (ou désactivez) le corps des
          emails envoyés à chaque rôle (khôlleurs, référents, étudiants). Pour les étudiants, deux cases
          indépendantes : <strong>« note disponible »</strong> (envoyée quand le référent clôture la session) et{" "}
          <strong>« convocation »</strong> (envoyée à la publication du planning, sans corps personnalisable) —
          désactiver l&apos;une n&apos;affecte jamais l&apos;autre. Le <strong>mode test</strong> redirige TOUS
          les emails (y compris activation de compte et mot de passe oublié) vers une seule adresse de votre
          choix, sans toucher aux destinataires réels — pratique pour tester sans rien envoyer à de vraies
          personnes ; le destinataire réel reste visible en préfixe du sujet reçu.
        </p>
      </div>

      <div className="carte">
        <h2>Pour les khôlleurs</h2>
        <p>
          Après connexion, l&apos;écran <strong>Mes sessions</strong> liste leurs créneaux à venir et passés. Pour
          chaque session déjà khôllée, ils saisissent la note et l&apos;appréciation de chaque étudiant (une pièce
          jointe PDF ou Word est possible), puis cliquent sur <strong>Valider ma grille</strong> une fois tout
          saisi. Cette validation est définitive de leur côté : le professeur référent est notifié dès que tous les
          khôlleurs d&apos;une session ont validé. Une fois la grille validée (ou gelée par le référent), un lien{" "}
          <strong>Exporter en PDF</strong> apparaît dans le bandeau vert : il imprime (ou enregistre en PDF depuis
          la boîte de dialogue d&apos;impression) uniquement cette grille.
        </p>
        <p>
          Si un étudiant était absent à sa khôlle, cochez <strong>Absent</strong> plutôt que de laisser le champ
          note vide : la note redevient alors inutile et l&apos;appréciation facultative, et la grille peut être
          validée normalement sans cette note. Une absence n&apos;est jamais comptée comme un 0 dans les moyennes
          et statistiques (elle en est simplement exclue), et s&apos;affiche « ABS » partout où elle apparaît
          (grille, correction par le référent, notes de l&apos;étudiant).
        </p>
        <p>
          Pour chaque étudiant non absent, la case Note ou Appréciation encore vide apparaît en rouge — un repère
          visuel pour voir d&apos;un coup d&apos;œil ce qu&apos;il reste à saisir, aussi bien sur l&apos;écran du
          khôlleur que sur la fiche de correction du référent. L&apos;indication <strong>Enregistré</strong>{" "}
          n&apos;affiche sa coche (✓) qu&apos;une fois la note et l&apos;appréciation toutes les deux saisies pour
          cet étudiant.
        </p>
        <p>
          Chaque matin à 9h (heure de Paris), un khôlleur qui a au moins une khôlle ce jour-là reçoit
          automatiquement un email listant ses créneaux du jour (horaire, discipline, salle, élèves), pour
          l&apos;inviter à saisir notes et appréciations dès que ses khôlles sont passées. Un seul envoi par
          khôlleur et par jour.
        </p>
      </div>

      <div className="carte">
        <h2>Pour les professeurs référents</h2>
        <p>
          Après connexion, l&apos;écran <strong>Sessions à valider</strong> liste les sessions de leur(s)
          discipline(s), avec l&apos;état de validation de chaque khôlleur. Un bouton <strong>Modifier</strong>
          sur la fiche de chaque khôlleur permet au référent de corriger lui-même une note ou une appréciation
          (ex. une coquille repérée en relisant), sans attendre que ce khôlleur précis ait validé sa grille. Ils
          peuvent eux aussi cocher <strong>Absent</strong> si le khôlleur ne l&apos;a pas fait. Une fois tous les
          khôlleurs d&apos;une session validés, ils peuvent la <strong>valider</strong> à leur tour : les notes et
          appréciations deviennent alors visibles aux étudiants concernés, qui en sont notifiés par email. Une fois
          la grille d&apos;un khôlleur validée, un bouton <strong>Exporter en PDF</strong> apparaît sur sa fiche :
          il imprime (ou enregistre en PDF depuis la boîte de dialogue d&apos;impression) uniquement cette grille,
          sans le reste de la page.
        </p>
      </div>

      <div className="carte">
        <h2>Pour les étudiants</h2>
        <p>
          Un étudiant n&apos;a un accès que si un compte de connexion lui a été créé (ce n&apos;est jamais
          automatique). Une fois connecté, l&apos;écran <strong>Mes notes</strong> affiche ses notes et
          appréciations, uniquement pour les sessions déjà validées par le professeur référent.
        </p>
      </div>

      <div className="carte">
        <h2>Connexion et mots de passe</h2>
        <p>
          Je n&apos;ai pas accès à votre base de données de production, et les mots de passe y sont de toute façon
          chiffrés de façon irréversible (même avec un accès direct, ils ne peuvent pas être « lus » en clair) — je
          ne peux donc pas lister ici les identifiants réels de vos comptes. Voici en revanche comment ça
          fonctionne, et où trouver les emails déjà enregistrés :
        </p>
        <ul>
          <li>
            <strong>Votre compte administrateur</strong> — vous seul connaissez votre mot de passe ; PrepaStan ne le
            stocke jamais en clair. En cas d&apos;oubli, utilisez <strong>« Mot de passe oublié »</strong> sur
            l&apos;écran de connexion.
          </li>
          <li>
            <strong>Comptes créés un par un</strong> (khôlleur, référent, étudiant) — vous choisissez leur mot de
            passe initial au moment de la création.
          </li>
          <li>
            <strong>Comptes créés par import CSV</strong> — un mot de passe par défaut identique pour tous
            (<code>demo1234</code>) est utilisé si aucun n&apos;est précisé.
          </li>
          <li>
            <strong>Email d&apos;activation automatique</strong> — à chaque création de compte (individuelle ou par
            import), la personne reçoit désormais un email avec un lien à usage unique (valable 7 jours) pour
            choisir elle-même son mot de passe avant sa première connexion, plutôt que d&apos;utiliser celui par
            défaut. C&apos;est la façon recommandée de distribuer les accès : vous n&apos;avez ainsi jamais besoin
            de communiquer un mot de passe vous-même.
          </li>
        </ul>
        <p>
          Pour retrouver l&apos;email associé à un compte existant, consultez les écrans <strong>Étudiants</strong>
          {" "}ou <strong>Enseignants</strong> — ils affichent l&apos;email de chaque compte, jamais son mot de
          passe.
        </p>
        <p>
          En cas d&apos;échec de connexion, le message affiché distingue désormais <strong>« Aucun compte avec
          cet email »</strong> (l&apos;adresse saisie ne correspond à aucun compte — vérifier sa casse exacte dans
          l&apos;écran Étudiants/Enseignants) de <strong>« Mot de passe incorrect »</strong> (le compte existe bien).
          La recherche d&apos;email est insensible à la casse (majuscules/minuscules n&apos;ont pas d&apos;importance).
        </p>
        <p>
          Pour renvoyer ce même email d&apos;activation à un compte déjà existant (ex. une personne qui
          n&apos;a jamais fini sa première connexion, ou pour communiquer les accès à plusieurs personnes
          d&apos;un coup), utilisez l&apos;écran <strong>Envoi des identifiants</strong> : il liste tous les
          comptes khôlleur, référent et étudiant, pré-coche ceux qui ne se sont jamais connectés, et envoie
          (ou prévisualise, sans rien envoyer) le lien d&apos;activation pour la sélection.
        </p>
        <p>
          <strong>Une même personne, khôlleur et/ou référent, ne doit jamais avoir deux comptes.</strong> Si
          elle cumule les deux rôles, un seul compte doit porter les deux — jamais un compte khôlleur et un
          compte référent séparés avec des emails différents. Pour éviter que ça se reproduise (comme pour
          Sandrine Cruciani, dont le compte khôlleur avait été créé par erreur avec un autre email que son
          compte référent existant, créant deux comptes distincts au lieu d&apos;un seul à deux rôles),
          PrepaStan refuse désormais la création, la modification ou l&apos;import d&apos;un compte khôlleur
          ou référent si son nom et prénom correspondent déjà à un compte existant sous un email différent —
          sans possibilité de saisir un email alternatif : il faut reprendre l&apos;email du compte déjà
          enregistré, ce qui fusionne automatiquement les deux rôles sur ce même compte.
        </p>
        <p>
          À l&apos;inverse, si l&apos;email saisi appartient déjà à un compte d&apos;une <strong>autre</strong>{" "}
          personne (nom/prénom différents — par exemple une coquille dans l&apos;email), la création,
          la modification ou l&apos;import est également refusée avec un message indiquant à qui cet
          email appartient déjà, plutôt que de fusionner silencieusement les deux comptes par erreur.
        </p>
        <p>
          Sur l&apos;écran <strong>Enseignants</strong>, pour une personne qui doit cumuler les deux rôles dès sa
          création, cochez simplement <strong>« Khôlleur »</strong> et <strong>« Professeur référent »</strong>{" "}
          en même temps dans le formulaire d&apos;ajout — un seul compte est créé avec les deux. Pour ajouter
          après coup le rôle référent à un khôlleur déjà créé (ou l&apos;inverse), ouvrez sa ligne avec{" "}
          <strong>Modifier</strong> : un bouton <strong>« + Ajouter le rôle khôlleur »</strong> ou le sélecteur{" "}
          <strong>« + discipline… »</strong> sous « Professeur référent » l&apos;ajoute sur ce même compte, sans
          jamais en créer un second.
        </p>
      </div>
    </main>
  );
}
