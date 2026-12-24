"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

type Kholleur = { id: string; nom: string };
type Referent = { id: string; nom: string };
type Discipline = {
  id: string;
  nom: string;
  estLangueVivante: boolean;
  dureePreparationMinutes: number;
  dureeKholleMinutes: number;
  kholleurs: Kholleur[];
  referents: Referent[];
  referentActuelId: string | null;
};
type EleveLangues = {
  id: string;
  nom: string;
  lv1Id: string | null;
  lv2Id: string | null;
  disciplinesDispenseesIds: string[];
};
type Salle = { id: string; nom: string };
type Classe = { id: string; nom: string; effectif: number; eleves: EleveLangues[]; disciplines: Discipline[] };

type Quota = {
  cle: string; // clé locale stable pour React, sans rapport avec les données envoyées
  jourSemaine: number;
  disciplineId: string;
  kholleurId: string;
  nombreEleves: number;
  heureDebut: string;
  salleId: string;
};

// Fixe un élève précis, pour une discipline donnée, chez un kholleur précis
// et/ou à un horaire précis, AVANT le passage par OR-Tools — utile par
// exemple pour un élève ayant un besoin pédagogique particulier avec un
// kholleur donné, ou une contrainte d'emploi du temps qui n'autorise qu'un
// seul créneau dans la semaine. kholleurId et heureDebut valent "" quand
// "Peu importe" est choisi ; au moins l'un des deux doit être renseigné (voir
// affectationsForceesIncompletes). Ponctuel : propre à cette génération,
// jamais mémorisé pour les semaines suivantes (voir jobs/route.ts, qui ne
// fait que le transmettre tel quel au solveur sans le persister dans une
// table dédiée).
type AffectationForcee = {
  cle: string;
  eleveId: string;
  disciplineId: string;
  kholleurId: string;
  heureDebut: string;
};

const JOURS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
const HEURE_DEBUT_DEFAUT = "14:00";

function minutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function minutesVersHeure(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

// Heure de fin de la DERNIÈRE khôlle de la ligne (pas de la préparation) :
// même calcul que côté serveur (voir /api/admin/planification/jobs), à
// partir de l'heure de début de préparation, de la durée de préparation et
// de la durée d'une khôlle propres à la discipline, et du nombre
// d'étudiants (khôllés l'un après l'autre par le même kholleur).
function finDerniereKholle(q: Quota, discipline: Discipline | undefined): string | null {
  if (!discipline || !q.heureDebut || q.nombreEleves < 1) return null;
  const debutKholle = minutes(q.heureDebut) + discipline.dureePreparationMinutes;
  return minutesVersHeure(debutKholle + q.nombreEleves * discipline.dureeKholleMinutes);
}

let compteurCle = 0;
function nouvelleCle() {
  compteurCle += 1;
  return `q${compteurCle}`;
}

// Le compteur de clés React est global au module : après un rechargement
// complet de page (F5) ou une hydratation depuis un brouillon existant
// (sessionStorage ou serveur, voir plus bas), il repart de zéro alors que
// les lignes restaurées contiennent déjà des clés "qN" — sans ce
// rattrapage, une nouvelle ligne ajoutée pourrait réutiliser une clé déjà
// prise par une ligne restaurée.
function rattraperCompteurCle(cles: string[]) {
  const maxNum = Math.max(0, ...cles.map((c) => Number(c.replace("q", "")) || 0));
  if (maxNum > compteurCle) compteurCle = maxNum;
}

// Conserve la saisie en cours (classe, date, quotas) le temps de la session
// navigateur : un aller-retour vers un autre écran du menu ne doit pas faire
// perdre un formulaire à moitié rempli. sessionStorage plutôt que
// localStorage : un brouillon oublié ne doit pas ressurgir des semaines plus
// tard à la prochaine visite. Effacé une fois la génération lancée avec
// succès (voir plus bas).
const BROUILLON_CLE = "prepastan:generer-planning:brouillon";

type Brouillon = {
  classeId: string;
  dateDebutSemaine: string;
  quotas: Quota[];
  referentParDiscipline: Record<string, string>;
  affectationsForcees: AffectationForcee[];
};

function chargerBrouillon(): Brouillon | null {
  if (typeof window === "undefined") return null;
  try {
    const brut = sessionStorage.getItem(BROUILLON_CLE);
    return brut ? (JSON.parse(brut) as Brouillon) : null;
  } catch {
    return null;
  }
}

// Numéro de semaine ISO 8601 (jeudi de la semaine contenant `dateISO`) : sert
// uniquement d'identifiant pour distinguer les plannings successifs d'une
// même classe, calculé à partir du "Lundi de la semaine à planifier" plutôt
// que saisi à la main, pour éviter tout risque d'incohérence entre les deux.
function semaineIso(dateISO: string): number {
  const d = new Date(`${dateISO}T00:00:00Z`);
  const jourISO = (d.getUTCDay() + 6) % 7; // lundi = 0 ... dimanche = 6
  const jeudi = new Date(d);
  jeudi.setUTCDate(d.getUTCDate() - jourISO + 3);
  const premierJanvier = Date.UTC(jeudi.getUTCFullYear(), 0, 1);
  return Math.ceil(((jeudi.getTime() - premierJanvier) / 86_400_000 + 1) / 7);
}

export function GenererPlanningForm({
  classes,
  salles,
  classeIdInitiale,
  dateDebutSemaineInitiale,
}: {
  classes: Classe[];
  salles: Salle[];
  classeIdInitiale?: string;
  dateDebutSemaineInitiale?: string;
}) {
  const router = useRouter();

  // Un lien explicite (classe/date fournies, ex. depuis "Régénérer") prime
  // toujours sur un éventuel brouillon d'une autre semaine — on ne charge le
  // brouillon que sur une visite "neutre" de l'écran (via le menu).
  const [brouillonInitial] = useState<Brouillon | null>(() => {
    if (classeIdInitiale || dateDebutSemaineInitiale) return null;
    const b = chargerBrouillon();
    if (b?.quotas?.length || b?.affectationsForcees?.length) {
      rattraperCompteurCle([...(b.quotas ?? []), ...(b.affectationsForcees ?? [])].map((x) => x.cle));
    }
    return b;
  });

  const [classeId, setClasseId] = useState(classeIdInitiale ?? brouillonInitial?.classeId ?? classes[0]?.id ?? "");
  const [dateDebutSemaine, setDateDebutSemaine] = useState(
    dateDebutSemaineInitiale ?? brouillonInitial?.dateDebutSemaine ?? ""
  );
  const semaine = useMemo(() => (dateDebutSemaine ? semaineIso(dateDebutSemaine) : null), [dateDebutSemaine]);
  const [quotas, setQuotas] = useState<Quota[]>(brouillonInitial?.quotas ?? []);
  // Un seul référent par discipline pour toute la semaine — pas par ligne
  // (jour) : voir referentParDefaut() et la section dédiée sous le tableau.
  const [referentParDiscipline, setReferentParDiscipline] = useState<Record<string, string>>(
    brouillonInitial?.referentParDiscipline ?? {}
  );
  const [affectationsForcees, setAffectationsForcees] = useState<AffectationForcee[]>(
    brouillonInitial?.affectationsForcees ?? []
  );
  const [jobId, setJobId] = useState<string | null>(null);
  const [statutJob, setStatutJob] = useState<string | null>(null);
  const [messageJob, setMessageJob] = useState<string | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Sauvegarde continue du brouillon (classe, date, quotas, référents,
  // affectations forcées) tant que la génération n'a pas réussi — voir
  // chargerBrouillon() plus haut.
  useEffect(() => {
    try {
      sessionStorage.setItem(
        BROUILLON_CLE,
        JSON.stringify({ classeId, dateDebutSemaine, quotas, referentParDiscipline, affectationsForcees })
      );
    } catch {
      // Stockage indisponible (navigation privée stricte, quota dépassé...) :
      // sans conséquence, juste pas de restauration au prochain aller-retour.
    }
  }, [classeId, dateDebutSemaine, quotas, referentParDiscipline, affectationsForcees]);

  // Brouillon serveur (BrouillonPlanification, partagé entre admins) pour la
  // (classe, semaine) actuellement affichée, à la différence du brouillon
  // sessionStorage ci-dessus qui ne survit que dans cet onglet. Affiché sous
  // le sélecteur de date pour que l'admin sache qu'une saisie a déjà été
  // reprise depuis le serveur.
  const [brouillonServeur, setBrouillonServeur] = useState<{ modifieParNom: string; updatedAt: string } | null>(
    null
  );
  // (classe, semaine) déjà interrogée côté serveur, pour ne relire qu'une
  // fois par combinaison plutôt qu'à chaque frappe (voir dépendances de
  // l'effet de sauvegarde plus bas).
  const combinaisonHydrateeRef = useRef<string | null>(null);
  // Tant que la lecture initiale du brouillon serveur n'est pas terminée
  // pour la (classe, semaine) actuelle, l'effet de sauvegarde ci-dessous ne
  // doit rien écrire : sur une connexion lente, la sauvegarde (déclenchée
  // elle aussi dès le montage, quotas étant encore vide) pourrait sinon
  // EFFACER le brouillon qu'on est justement en train de relire, avant même
  // que la lecture n'ait eu le temps d'aboutir.
  const [pretPourSauvegarde, setPretPourSauvegarde] = useState(false);

  // Dès que la (classe, semaine) ciblée est connue, relit le brouillon
  // serveur éventuel et l'applique — mais seulement si rien n'est déjà saisi
  // localement (restauré depuis sessionStorage, ou tout juste commencé),
  // pour ne jamais écraser une saisie en cours par une version serveur plus
  // ancienne.
  useEffect(() => {
    if (!classeId || semaine === null) {
      setPretPourSauvegarde(false);
      return;
    }
    const cle = `${classeId}|${semaine}`;
    if (combinaisonHydrateeRef.current === cle) {
      setPretPourSauvegarde(true);
      return;
    }
    combinaisonHydrateeRef.current = cle;
    setPretPourSauvegarde(false);
    (async () => {
      try {
        const res = await fetch(`/api/admin/planification/brouillon?classeId=${classeId}&semaine=${semaine}`);
        if (!res.ok) return;
        const b = await res.json();
        if (!b) return;
        rattraperCompteurCle([...(b.quotas ?? []), ...(b.affectationsForcees ?? [])].map((x: { cle: string }) => x.cle));
        setQuotas((prev) => (prev.length > 0 ? prev : (b.quotas as Quota[])));
        setReferentParDiscipline((prev) =>
          Object.keys(prev).length > 0 ? prev : (b.referentParDiscipline as Record<string, string>)
        );
        setAffectationsForcees((prev) => (prev.length > 0 ? prev : (b.affectationsForcees as AffectationForcee[])));
        setBrouillonServeur({ modifieParNom: b.modifieParNom, updatedAt: b.updatedAt });
      } catch {
        // Hors ligne ou microservice indisponible : la saisie reste
        // possible, juste sans restauration depuis le serveur.
      } finally {
        setPretPourSauvegarde(true);
      }
    })();
  }, [classeId, semaine]);

  const debounceBrouillonServeurRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Répercute la saisie en cours vers BrouillonPlanification, avec un léger
  // débounce pour ne pas déclencher une requête à chaque frappe. Un
  // formulaire totalement vidé (ex. "Vider le planning") efface le brouillon
  // serveur au lieu d'y enregistrer des tableaux vides, pour ne pas le faire
  // ressurgir au prochain passage sur l'écran.
  useEffect(() => {
    if (!classeId || semaine === null || !pretPourSauvegarde) return;
    if (debounceBrouillonServeurRef.current) clearTimeout(debounceBrouillonServeurRef.current);
    debounceBrouillonServeurRef.current = setTimeout(() => {
      (async () => {
        try {
          if (quotas.length === 0 && affectationsForcees.length === 0) {
            await fetch(`/api/admin/planification/brouillon?classeId=${classeId}&semaine=${semaine}`, {
              method: "DELETE",
            });
            setBrouillonServeur(null);
            return;
          }
          if (!dateDebutSemaine) return;
          const res = await fetch("/api/admin/planification/brouillon", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              classeId,
              semaine,
              dateDebutSemaine,
              quotas,
              referentParDiscipline,
              affectationsForcees,
            }),
          });
          if (res.ok) {
            const b = await res.json();
            setBrouillonServeur({ modifieParNom: b.modifieParNom, updatedAt: b.updatedAt });
          }
        } catch {
          // Hors ligne : le brouillon sessionStorage ci-dessus suffit en
          // attendant la prochaine sauvegarde réussie.
        }
      })();
    }, 1500);
    return () => {
      if (debounceBrouillonServeurRef.current) clearTimeout(debounceBrouillonServeurRef.current);
    };
  }, [classeId, semaine, dateDebutSemaine, quotas, referentParDiscipline, affectationsForcees, pretPourSauvegarde]);

  const classe = classes.find((c) => c.id === classeId);
  const disciplines = classe?.disciplines ?? [];

  useEffect(() => {
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, []);

  // Changer de classe invalide les disciplines/kholleurs/référents/élèves
  // déjà choisis.
  function changerClasse(id: string) {
    setClasseId(id);
    setQuotas([]);
    setReferentParDiscipline({});
    setAffectationsForcees([]);
  }

  function referentParDefaut(discipline: Discipline | undefined): string {
    return discipline?.referentActuelId ?? discipline?.referents[0]?.id ?? "";
  }

  // Assure qu'une discipline nouvellement utilisée dans les quotas a bien un
  // référent par défaut préselectionné, sans écraser un choix déjà fait.
  function assurerReferentDiscipline(disciplineId: string) {
    if (!disciplineId) return;
    setReferentParDiscipline((prev) =>
      prev[disciplineId] !== undefined
        ? prev
        : { ...prev, [disciplineId]: referentParDefaut(disciplines.find((d) => d.id === disciplineId)) }
    );
  }

  function ajouterQuota() {
    const premiereDiscipline = disciplines[0];
    if (premiereDiscipline) assurerReferentDiscipline(premiereDiscipline.id);
    setQuotas((prev) => [
      ...prev,
      {
        cle: nouvelleCle(),
        jourSemaine: 1,
        disciplineId: premiereDiscipline?.id ?? "",
        kholleurId: premiereDiscipline?.kholleurs[0]?.id ?? "",
        nombreEleves: 1,
        heureDebut: HEURE_DEBUT_DEFAUT,
        salleId: salles[0]?.id ?? "",
      },
    ]);
  }

  function modifierQuota(cle: string, patch: Partial<Quota>) {
    setQuotas((prev) => prev.map((q) => (q.cle === cle ? { ...q, ...patch } : q)));
  }

  function retirerQuota(cle: string) {
    setQuotas((prev) => prev.filter((q) => q.cle !== cle));
  }

  function ajouterAffectationForcee() {
    const premiereDiscipline = disciplinesUtilisees[0];
    setAffectationsForcees((prev) => [
      ...prev,
      {
        cle: nouvelleCle(),
        eleveId: classe?.eleves[0]?.id ?? "",
        disciplineId: premiereDiscipline?.id ?? "",
        kholleurId: premiereDiscipline?.kholleurs[0]?.id ?? "",
        heureDebut: "",
      },
    ]);
  }

  function modifierAffectationForcee(cle: string, patch: Partial<AffectationForcee>) {
    setAffectationsForcees((prev) => prev.map((a) => (a.cle === cle ? { ...a, ...patch } : a)));
  }

  function retirerAffectationForcee(cle: string) {
    setAffectationsForcees((prev) => prev.filter((a) => a.cle !== cle));
  }

  // Efface tout le brouillon en cours (lignes de quotas, référents choisis,
  // date) sans changer la classe sélectionnée — utile pour repartir de zéro
  // sans avoir à retirer chaque ligne une par une. Le brouillon persisté en
  // sessionStorage se met à jour tout seul (voir l'effet plus haut), donc un
  // aller-retour d'écran ne le fait pas ressurgir.
  function viderPlanning() {
    if (
      quotas.length === 0 &&
      !dateDebutSemaine &&
      Object.keys(referentParDiscipline).length === 0 &&
      affectationsForcees.length === 0
    )
      return;
    if (!confirm("Vider le planning en cours ? Toutes les lignes et sélections saisies seront perdues.")) return;
    setQuotas([]);
    setReferentParDiscipline({});
    setAffectationsForcees([]);
    setDateDebutSemaine("");
  }

  // Une matière normale doit toujours couvrir l'effectif entier de la
  // classe. Pour les langues vivantes, deux cas bien distincts (même règle
  // que /api/admin/planification/jobs, qui reste l'unique garde-fou
  // bloquant) :
  //  - Classe sans LV2 (chaque élève n'a qu'une langue, sa LV1) : chaque
  //    LV1 doit être intégralement couverte, donc une ligne par discipline
  //    comparée à son propre vivier (élèves l'ayant en LV1).
  //  - Classe avec LV2 (alternance LV1/LV2) : les langues utilisées cette
  //    semaine se complètent (chaque élève n'en passe qu'une), donc seul
  //    leur TOTAL combiné doit couvrir l'effectif entier — une ligne
  //    groupée plutôt qu'une par langue, pour ne pas afficher un faux
  //    négatif sur une langue partiellement remplie cette semaine-là.
  const recap = useMemo(() => {
    const totaux = new Map<string, number>();
    for (const q of quotas) {
      totaux.set(q.disciplineId, (totaux.get(q.disciplineId) ?? 0) + q.nombreEleves);
    }

    const classeADesLV2 = classe?.eleves.some((e) => e.lv2Id) ?? false;
    const lignes: { cle: string; nom: string; total: number; attendu: number; ok: boolean }[] = [];
    const disciplineIdsLangue: string[] = [];

    for (const [disciplineId, total] of totaux) {
      const discipline = disciplines.find((d) => d.id === disciplineId);
      if (discipline?.estLangueVivante) {
        if (classeADesLV2) {
          disciplineIdsLangue.push(disciplineId);
          continue;
        }
        const attendu =
          classe?.eleves.filter((e) => e.lv1Id === disciplineId && !e.disciplinesDispenseesIds.includes(disciplineId))
            .length ?? 0;
        lignes.push({ cle: disciplineId, nom: discipline.nom, total, attendu, ok: total === attendu });
        continue;
      }
      const attendu = classe?.eleves.filter((e) => !e.disciplinesDispenseesIds.includes(disciplineId)).length ?? 0;
      lignes.push({
        cle: disciplineId,
        nom: discipline?.nom ?? disciplineId,
        total,
        attendu,
        ok: total === attendu,
      });
    }

    if (classeADesLV2 && disciplineIdsLangue.length > 0 && classe) {
      const totalLangues = disciplineIdsLangue.reduce((s, id) => s + (totaux.get(id) ?? 0), 0);
      const noms = disciplineIdsLangue.map((id) => disciplines.find((d) => d.id === id)?.nom ?? id);
      // Un élève compte dans l'effectif attendu seulement s'il lui reste au
      // moins une langue de la semaine à la fois éligible (LV1/LV2) et non
      // dispensée (couvre aussi "aucune LV1/LV2 du tout" ou "sa langue
      // n'est pas offerte cette semaine") — même règle que côté route
      // jobs/route.ts.
      const attenduLangues = classe.eleves.filter((e) => {
        const languesEligibles = disciplineIdsLangue.filter((id) => id === e.lv1Id || id === e.lv2Id);
        return languesEligibles.some((id) => !e.disciplinesDispenseesIds.includes(id));
      }).length;
      lignes.push({
        cle: "langues",
        nom: `Langues (${noms.join(", ")})`,
        total: totalLangues,
        attendu: attenduLangues,
        ok: totalLangues === attenduLangues,
      });
    }

    return lignes;
  }, [quotas, disciplines, classe]);

  // Disciplines réellement utilisées cette semaine, dans l'ordre de leur
  // première apparition — une seule ligne de sélection de référent chacune,
  // sous le tableau des quotas.
  const disciplinesUtilisees = useMemo(() => {
    const ids: string[] = [];
    for (const q of quotas) {
      if (q.disciplineId && !ids.includes(q.disciplineId)) ids.push(q.disciplineId);
    }
    return ids.map((id) => disciplines.find((d) => d.id === id)).filter((d): d is Discipline => !!d);
  }, [quotas, disciplines]);

  const referentsIncomplets = disciplinesUtilisees.some((d) => !referentParDiscipline[d.id]);

  const quotasIncomplets = quotas.some(
    (q) => !q.disciplineId || !q.kholleurId || !q.heureDebut || !q.salleId || q.nombreEleves < 1
  );
  const effectifsOk = recap.length > 0 && recap.every((r) => r.ok);
  const affectationsForceesIncompletes = affectationsForcees.some(
    (a) => !a.eleveId || !a.disciplineId || (!a.kholleurId && !a.heureDebut)
  );
  const formulaireValide =
    !!classeId &&
    !!dateDebutSemaine &&
    quotas.length > 0 &&
    !quotasIncomplets &&
    effectifsOk &&
    !referentsIncomplets &&
    !affectationsForceesIncompletes;

  async function lancer(
    options: { forcerMalgreIndisponibilites?: boolean; confirmerEcrasementPlanning?: boolean } = {}
  ) {
    if (semaine === null) return;
    const { forcerMalgreIndisponibilites = false, confirmerEcrasementPlanning = false } = options;
    setStatutJob("EN_COURS");
    setMessageJob(null);

    const res = await fetch("/api/admin/planification/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        classeId,
        semaine,
        dateDebutSemaine,
        quotas: quotas.map((q) => ({
          jourSemaine: q.jourSemaine,
          disciplineId: q.disciplineId,
          kholleurId: q.kholleurId,
          nombreEleves: q.nombreEleves,
          heureDebut: q.heureDebut,
          salleId: q.salleId,
          referentId: referentParDiscipline[q.disciplineId] ?? "",
        })),
        affectationsForcees: affectationsForcees.map((a) => ({
          eleveId: a.eleveId,
          disciplineId: a.disciplineId,
          kholleurId: a.kholleurId || undefined,
          heureDebut: a.heureDebut || undefined,
        })),
        forcerMalgreIndisponibilites,
        confirmerEcrasementPlanning,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      // Deux motifs distincts peuvent chacun demander confirmation (voir
      // route.ts) : enchaînés l'un après l'autre si besoin, chacun avec son
      // propre message, en conservant la confirmation déjà obtenue pour
      // l'autre motif entre les deux tentatives.
      if (data.confirmationRequise) {
        setStatutJob(null);
        if (confirm(`${data.error}\n\nLancer quand même le calcul du planning ?`)) {
          await lancer({
            forcerMalgreIndisponibilites: data.type === "indisponibilites" ? true : forcerMalgreIndisponibilites,
            confirmerEcrasementPlanning: data.type === "ecrasement_planning" ? true : confirmerEcrasementPlanning,
          });
        }
        return;
      }
      setStatutJob("ECHEC");
      setMessageJob(data.error ?? "Erreur lors du lancement");
      return;
    }

    setJobId(data.jobId);
    let tentatives = 0;
    const MAX_TENTATIVES = 45; // 45 x 2s = 90s avant d'abandonner le polling

    intervalRef.current = setInterval(async () => {
      tentatives += 1;
      const pollRes = await fetch(`/api/admin/planification/jobs/${data.jobId}`);
      const job = await pollRes.json();
      setStatutJob(job.statut);
      if (job.statut === "SUCCES") {
        if (intervalRef.current) clearInterval(intervalRef.current);
        try {
          sessionStorage.removeItem(BROUILLON_CLE);
        } catch {}
        if (debounceBrouillonServeurRef.current) clearTimeout(debounceBrouillonServeurRef.current);
        try {
          await fetch(`/api/admin/planification/brouillon?classeId=${classeId}&semaine=${semaine}`, {
            method: "DELETE",
          });
        } catch {}
        router.push(`/admin/planification/${classeId}/${semaine}`);
      } else if (job.statut === "INFAISABLE" || job.statut === "ECHEC") {
        if (intervalRef.current) clearInterval(intervalRef.current);
        setMessageJob(job.message);
      } else if (tentatives >= MAX_TENTATIVES) {
        if (intervalRef.current) clearInterval(intervalRef.current);
        setStatutJob("ECHEC");
        setMessageJob(
          "Toujours en cours après 90s, ce qui n'est pas normal — vérifiez que le microservice OR-Tools " +
            "(services/planning-solver, uvicorn app.main:app --port 8001) est bien lancé et accessible."
        );
      }
    }, 2000);
  }

  const enCours = statutJob === "EN_COURS";

  return (
    <div className="carte">
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}>
        <button type="button" className="discret" onClick={viderPlanning} disabled={enCours}>
          Vider le planning
        </button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          lancer();
        }}
      >
        <label>
          Classe
          <select value={classeId} onChange={(e) => changerClasse(e.target.value)} disabled={enCours}>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nom} ({c.effectif} étudiants)
              </option>
            ))}
          </select>
        </label>

        <label>
          Lundi de la semaine à planifier
          <input
            type="date"
            value={dateDebutSemaine}
            onChange={(e) => setDateDebutSemaine(e.target.value)}
            disabled={enCours}
            required
          />
        </label>

        {semaine !== null && (
          <p style={{ color: "#777", fontSize: "0.9rem" }}>
            Semaine {semaine} (calculée automatiquement à partir de la date ci-dessus)
          </p>
        )}

        {brouillonServeur && (
          <p style={{ color: "#777", fontSize: "0.9rem" }}>
            Brouillon enregistré — dernière saisie par {brouillonServeur.modifieParNom} le{" "}
            {new Date(brouillonServeur.updatedAt).toLocaleString("fr-FR")}
          </p>
        )}

        <p style={{ marginTop: 16 }}>
          Quotas par jour / discipline / kholleur — pour chaque ligne, OR-Tools choisira quels
          étudiants précis remplissent le quota, à partir de l&apos;heure de début indiquée.
        </p>

        {disciplines.length === 0 && classe && (
          <p className="champ-erreur">Aucune discipline n&apos;est assignée à cette classe.</p>
        )}

        <table className="table table-compact">
          <thead>
            <tr>
              <th>Jour</th>
              <th>Discipline</th>
              <th>Kholleur</th>
              <th>Nb étudiants</th>
              <th>Début préparation</th>
              <th>Fin dernière khôlle</th>
              <th>Salle</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {quotas.map((q) => {
              const discipline = disciplines.find((d) => d.id === q.disciplineId);
              const kholleurs = discipline?.kholleurs ?? [];
              return (
                <tr key={q.cle}>
                  <td>
                    <select
                      value={q.jourSemaine}
                      onChange={(e) => modifierQuota(q.cle, { jourSemaine: Number(e.target.value) })}
                      disabled={enCours}
                    >
                      {JOURS.map((nom, idx) => (
                        <option key={nom} value={idx + 1}>
                          {nom}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select
                      value={q.disciplineId}
                      onChange={(e) => {
                        const nouvelleDiscipline = disciplines.find((d) => d.id === e.target.value);
                        assurerReferentDiscipline(e.target.value);
                        modifierQuota(q.cle, {
                          disciplineId: e.target.value,
                          kholleurId: nouvelleDiscipline?.kholleurs[0]?.id ?? "",
                        });
                      }}
                      disabled={enCours}
                    >
                      <option value="" disabled>
                        —
                      </option>
                      {disciplines.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.nom}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select
                      value={q.kholleurId}
                      onChange={(e) => modifierQuota(q.cle, { kholleurId: e.target.value })}
                      disabled={enCours || kholleurs.length === 0}
                    >
                      <option value="" disabled>
                        —
                      </option>
                      {kholleurs.map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.nom}
                        </option>
                      ))}
                    </select>
                    {discipline && kholleurs.length === 0 && (
                      <span className="champ-erreur">Aucun kholleur compétent</span>
                    )}
                  </td>
                  <td>
                    <input
                      type="number"
                      min={1}
                      value={q.nombreEleves}
                      onChange={(e) => modifierQuota(q.cle, { nombreEleves: Number(e.target.value) })}
                      disabled={enCours}
                      style={{ width: 70 }}
                    />
                  </td>
                  <td>
                    <input
                      type="time"
                      value={q.heureDebut}
                      onChange={(e) => modifierQuota(q.cle, { heureDebut: e.target.value })}
                      disabled={enCours}
                    />
                  </td>
                  <td>{finDerniereKholle(q, discipline) ?? "—"}</td>
                  <td>
                    <select
                      value={q.salleId}
                      onChange={(e) => modifierQuota(q.cle, { salleId: e.target.value })}
                      disabled={enCours || salles.length === 0}
                    >
                      <option value="" disabled>
                        —
                      </option>
                      {salles.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.nom}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <button type="button" onClick={() => retirerQuota(q.cle)} disabled={enCours}>
                      Retirer
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <p>
          <button type="button" onClick={ajouterQuota} disabled={enCours || disciplines.length === 0}>
            + Ajouter une ligne
          </button>
        </p>

        {disciplinesUtilisees.length > 0 && (
          <>
            <p style={{ marginTop: 16 }}>
              Affectations forcées (optionnel) — fixe un étudiant précis, pour une discipline donnée, chez
              un kholleur précis et/ou à un horaire précis, avant le calcul du reste du planning par
              OR-Tools (au moins l&apos;un des deux). Ponctuel : propre à cette génération, à ressaisir si
              besoin la semaine suivante.
            </p>
            <table className="table table-compact">
              <thead>
                <tr>
                  <th>Discipline</th>
                  <th>Étudiant</th>
                  <th>Kholleur</th>
                  <th>Heure</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {affectationsForcees.map((a) => {
                  const discipline = disciplinesUtilisees.find((d) => d.id === a.disciplineId);
                  const kholleurs = discipline?.kholleurs ?? [];
                  return (
                    <tr key={a.cle}>
                      <td>
                        <select
                          value={a.disciplineId}
                          onChange={(e) => {
                            const nouvelleDiscipline = disciplinesUtilisees.find((d) => d.id === e.target.value);
                            modifierAffectationForcee(a.cle, {
                              disciplineId: e.target.value,
                              kholleurId: nouvelleDiscipline?.kholleurs[0]?.id ?? "",
                            });
                          }}
                          disabled={enCours}
                        >
                          <option value="" disabled>
                            —
                          </option>
                          {disciplinesUtilisees.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.nom}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <select
                          value={a.eleveId}
                          onChange={(e) => modifierAffectationForcee(a.cle, { eleveId: e.target.value })}
                          disabled={enCours}
                        >
                          <option value="" disabled>
                            —
                          </option>
                          {(classe?.eleves ?? [])
                            .filter((e) => !a.disciplineId || !e.disciplinesDispenseesIds.includes(a.disciplineId))
                            .map((e) => (
                              <option key={e.id} value={e.id}>
                                {e.nom}
                              </option>
                            ))}
                        </select>
                      </td>
                      <td>
                        <select
                          value={a.kholleurId}
                          onChange={(e) => modifierAffectationForcee(a.cle, { kholleurId: e.target.value })}
                          disabled={enCours || kholleurs.length === 0}
                        >
                          <option value="">Peu importe</option>
                          {kholleurs.map((k) => (
                            <option key={k.id} value={k.id}>
                              {k.nom}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <input
                          type="time"
                          value={a.heureDebut}
                          onChange={(e) => modifierAffectationForcee(a.cle, { heureDebut: e.target.value })}
                          disabled={enCours}
                        />
                      </td>
                      <td>
                        <button type="button" onClick={() => retirerAffectationForcee(a.cle)} disabled={enCours}>
                          Retirer
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p>
              <button type="button" onClick={ajouterAffectationForcee} disabled={enCours}>
                + Ajouter une affectation forcée
              </button>
            </p>
          </>
        )}

        {disciplinesUtilisees.length > 0 && (
          <>
            <p style={{ marginTop: 16 }}>
              Référent par discipline — valable pour toute la semaine, indépendamment du nombre de lignes ci-dessus :
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {disciplinesUtilisees.map((d) => (
                <label key={d.id} style={{ flexDirection: "row", alignItems: "center", gap: 8, maxWidth: 360 }}>
                  {d.nom}
                  <select
                    value={referentParDiscipline[d.id] ?? ""}
                    onChange={(e) => setReferentParDiscipline((prev) => ({ ...prev, [d.id]: e.target.value }))}
                    disabled={enCours || d.referents.length === 0}
                    style={{ flex: 1 }}
                  >
                    <option value="" disabled>
                      —
                    </option>
                    {d.referents.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.nom}
                      </option>
                    ))}
                  </select>
                  {d.referents.length === 0 && <span className="champ-erreur">Aucun référent pour cette matière</span>}
                </label>
              ))}
            </div>
          </>
        )}

        {recap.length > 0 && (
          <>
            <p style={{ marginTop: 16 }}>Récapitulatif par discipline :</p>
            <table className="table">
              <thead>
                <tr>
                  <th>Discipline</th>
                  <th>Total étudiants affectés</th>
                  <th>Effectif attendu</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {recap.map((r) => (
                  <tr key={r.cle}>
                    <td>{r.nom}</td>
                    <td>{r.total}</td>
                    <td>{r.attendu}</td>
                    <td>
                      <span className={`badge ${r.ok ? "badge-succes" : "badge-attente"}`}>
                        {r.ok ? "✓" : "✗"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        <p style={{ marginTop: 16 }}>
          <button type="submit" disabled={enCours || !formulaireValide}>
            {enCours ? "Calcul en cours…" : "Générer le planning"}
          </button>
        </p>
      </form>

      {statutJob === "EN_COURS" && <p className="badge badge-attente">Calcul en cours (job {jobId})…</p>}

      {statutJob === "ECHEC" && (
        <p className="champ-erreur" style={{ whiteSpace: "pre-line" }}>
          Erreur : {messageJob}
        </p>
      )}

      {statutJob === "INFAISABLE" && (
        <div className="champ-erreur">
          <p style={{ marginBottom: 4 }}>Impossible : le solveur n&apos;a pas trouvé de planning valide.</p>
          {/* Zone de texte en lecture seule plutôt qu'un simple paragraphe :
              le message peut maintenant contenir une suggestion détaillée
              (affectations forcées en cause, piste de rééquilibrage des
              quotas — voir solver.py), plus confortable à relire/sélectionner
              dans une zone dédiée qu'en texte brut de la page. */}
          <textarea
            readOnly
            value={messageJob ?? ""}
            rows={Math.min(12, Math.max(3, (messageJob?.split("\n").length ?? 1) + 1))}
            style={{ width: "100%", fontFamily: "inherit" }}
          />
        </div>
      )}
    </div>
  );
}
