"""Génération du planning de khôlles sous contraintes avec OR-Tools CP-SAT.

Un élève ne pouvant pas avoir deux khôlles en même temps, y compris entre
disciplines différentes, la résolution porte sur toute la semaine d'une
classe (toutes disciplines demandées confondues) en une seule fois.

Chaque quota fixé par l'admin (jour, discipline, kholleur, salle, heure de
début de préparation, nombre d'élèves, durées de préparation/khôlle propres à
la discipline) détermine déjà tout sauf l'identité des élèves : les créneaux
candidats sont générés directement à partir des quotas — la première khôlle
démarre `dureePreparationMinutes` après l'heure de début du quota (qui est
donc le début de la PREMIÈRE préparation), puis les suivantes s'enchaînent
toutes les `dureeKholleMinutes`, chaque élève ayant sa propre préparation
juste avant sa khôlle. OR-Tools ne choisit donc que QUELS élèves remplissent
chaque créneau ainsi généré.

Contraintes dures :
- pas de chevauchement horaire pour un même élève (un kholleur/une salle ne
  peuvent en pratique pas se chevaucher puisque chaque quota leur est propre,
  mais la contrainte reste posée par sécurité)
- chaque élève passe exactement une fois par discipline demandée
- chaque créneau issu d'un quota est occupé par exactement un élève (donc
  chaque quota est intégralement rempli)
- affectations forcées ponctuelles : un élève donné passe une discipline
  donnée chez un kholleur précis et/ou à un horaire précis, quand l'admin l'a
  explicitement demandé avant génération (voir `affectations_forcees` de
  `resoudre()`) — posées comme hypothèses CP-SAT (pas de simples contraintes
  dures) pour qu'en cas d'infaisabilité, `SolveResult.affectations_forcees_responsables`
  puisse désigner PRÉCISÉMENT lesquelles sont en cause (vérifié par une
  seconde résolution sans elles avant de les incriminer, voir plus bas)

Objectifs "soft" (somme pondérée, pondérations ajustables ci-dessous) :
- équilibrer la charge cumulée des kholleurs (historique inclus)
- maximiser la diversité des kholleurs vus par un même élève dans une
  discipline (pénalise le fait de retomber sur un kholleur déjà eu)
- équilibrer les heures de passage : chaque créneau a un "rang horaire"
  d'autant plus élevé qu'il commence tard dans la journée (rang = minutes
  depuis minuit / durée d'un créneau), cumulé par élève au fil de l'année ;
  minimise le cumul du plus mal loti, comme pour la charge des kholleurs,
  plutôt que de juste pénaliser un seuil "tardif" binaire — un élève souvent
  à 14h et un autre souvent à 18h ont un score très différent même si aucun
  des deux n'a jamais dépassé un seuil arbitraire.
- réduire la dispersion de l'écart entre les deux heures de khôlle d'un
  même élève quand il en a deux le même jour (ex. Maths à 14h et Physique à
  16h30 -> écart de 150 min) : on veut que cet écart soit comparable d'un
  élève à l'autre, pas très variable. Comme pour les deux points ci-dessus,
  CP-SAT ne calcule pas de variance statistique exacte (elle nécessiterait
  de diviser par un nombre de termes qui dépend lui-même de l'affectation) :
  on minimise à la place l'écart entre le plus grand et le plus petit de ces
  écarts réellement réalisés cette semaine (son étendue), un indicateur de
  dispersion équivalent en pratique et linéaire pour le solveur.

Contrainte dure supplémentaire :
- marge minimale (minutes, configurable, 0 = désactivée) entre la fin d'une
  khôlle (ou de sa préparation si elle commence plus tôt) et le début de la
  khôlle suivante du même élève le même jour.

Ces objectifs ont des unités différentes (nombre de créneaux vs nombre de
répétitions vs rang horaire cumulé vs minutes d'écart) : leur pondération
relative est une heuristique de départ, à ajuster empiriquement.
"""

# Nécessaire pour rester compatible Python 3.9 : sans ceci, la syntaxe
# `list[dict] | None` (PEP 604, disponible seulement à partir de 3.10) lève
# une TypeError au chargement du module. Avec cet import, les annotations ne
# sont plus évaluées à la définition de la classe/fonction, seulement à la
# demande (get_type_hints), ce qu'on ne fait jamais ici.
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

from ortools.sat.python import cp_model

# Pondérations PAR DÉFAUT de l'objectif combiné (voir docstring ci-dessus) —
# utilisées si resoudre() est appelée sans préciser les paramètres
# poids_*, ce qui n'arrive plus qu'en test/appel direct : en usage normal,
# l'appli les transmet depuis ParametresApplication (écran Paramètres),
# réglables sans redéploiement du microservice.
POIDS_EQUILIBRAGE_KHOLLEUR = 10
POIDS_DIVERSITE_KHOLLEUR = 5
POIDS_EQUILIBRAGE_HORAIRE = 1
# Très supérieur aux autres : l'alternance LV1/LV2 est une consigne explicite
# de l'établissement (pas juste un objectif de confort), mais reste "soft"
# plutôt que dure pour ne jamais rendre une semaine infaisable si les quotas
# historiques ne permettent pas une alternance parfaite pour tout le monde.
POIDS_ALTERNANCE_LANGUE = 1000
# Poids par défaut de la réduction de dispersion de l'écart entre les deux
# heures de khôlle d'un même jour (voir docstring ci-dessus). Même ordre de
# grandeur que POIDS_EQUILIBRAGE_HORAIRE, autre objectif portant lui aussi
# sur des minutes/rangs horaires plutôt que des nombres de créneaux.
POIDS_VARIANCE_ECART_KHOLLES = 1
# Marge minimale (minutes) entre deux khôlles du même élève le même jour,
# PAR DÉFAUT si resoudre() est appelée sans préciser ce paramètre (voir
# POIDS_* ci-dessus) : 0 = comportement historique inchangé.
MARGE_MINUTES_ENTRE_KHOLLES = 0


@dataclass
class Slot:
    kholleur_id: str
    discipline_id: str
    salle_id: str
    jour: str  # date ISO "YYYY-MM-DD"
    # debut_minutes/fin_minutes bornent la khôlle elle-même (élève face au
    # khôlleur) ; debut_preparation_minutes est l'heure à laquelle l'élève
    # commence sa préparation pour cette khôlle (toujours antérieure, voir
    # generer_slots_candidats).
    debut_preparation_minutes: int
    debut_minutes: int
    fin_minutes: int
    quota_index: int


@dataclass
class SolveResult:
    statut: str  # "SUCCES" | "INFAISABLE"
    creneaux: list[dict] | None = None
    message: str | None = None
    # Sous-ensemble des affectations forcées (telles que passées à resoudre(),
    # donc avec les ids bruts eleveId/disciplineId/kholleurId) identifiées par
    # le solveur comme seules responsables de l'infaisabilité — None si pas
    # pertinent (pas d'affectation forcée, ou SUCCES). Résolu en noms lisibles
    # côté appli (qui a accès à Prisma), voir /api/internal/planification/callback.
    affectations_forcees_responsables: list[dict] | None = None
    # Solution de repli alternative, indépendante des affectations forcées :
    # déplacer UN élève d'un quota vers un autre, même jour et même
    # discipline, suffit à rendre le calcul possible — voir
    # recherche_redistribution_effectifs(). None si aucune n'a été trouvée
    # dans le budget imparti (ça ne prouve pas qu'aucune n'existe, juste
    # qu'aucun échange simple à 1 élève ne suffit). Ids bruts également,
    # résolus en noms lisibles côté appli.
    redistribution_suggeree: dict | None = None


def _minutes(hhmm: str) -> int:
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


def _rang_horaire(debut_minutes: int) -> int:
    """Rang entier d'autant plus élevé que le créneau commence tard dans la
    journée (14h → 14, 18h30 → 18, etc.) : sert de "numéro" croissant avec
    l'horaire pour cumuler un score comparable d'une semaine à l'autre,
    plutôt qu'un simple seuil tardif/pas tardif. Granularité à l'heure
    (plutôt qu'à la minute ou au créneau) pour rester du même ordre de
    grandeur que les autres objectifs (nombre de créneaux, de répétitions)."""
    return debut_minutes // 60


def recherche_redistribution_effectifs(
    quotas: list[dict],
    max_tentatives: int,
    temps_par_tentative: float,
    **kwargs_resoudre,
) -> dict | None:
    """Cherche une solution de repli indépendante des affectations forcées :
    déplacer UN SEUL élève d'un quota vers un autre, même jour et même
    discipline (les deux seuls repères qui gardent un sens à l'échange —
    changer de jour ou de discipline serait un tout autre planning), suffit
    parfois à absorber une contrainte de marge/chevauchement trop serrée
    ailleurs (ex. deux disciplines qui démarrent à la même heure le même
    jour, voir le docstring de `resoudre()`). Rejoue la résolution COMPLÈTE
    à chaque essai (quotas modifiés = créneaux candidats différents, pas un
    simple réglage du même modèle) — contrairement au diagnostic des
    affectations forcées (un seul modèle, interrogé différemment), donc
    volontairement borné en nombre d'essais ET en temps par essai pour ne
    pas allonger excessivement une génération déjà en échec. Renvoie le
    premier échange trouvé qui aboutit (pas forcément le "meilleur"), ou
    None si le budget est épuisé sans succès — ce qui ne prouve pas qu'aucun
    échange ne fonctionnerait avec plus de temps.
    """
    groupes: dict[tuple[str, str], list[int]] = {}
    for i, q in enumerate(quotas):
        groupes.setdefault((q["date"], q["disciplineId"]), []).append(i)

    tentatives = 0
    for (jour, discipline_id), indices in groupes.items():
        if len(indices) < 2:
            continue
        # Essaie d'abord de retirer au quota le plus chargé pour donner au
        # moins chargé (dans cet ordre de préférence) : c'est ce type
        # d'échange qui a le plus de chances de faire atteindre à un quota
        # jusque-là trop court un horaire qu'il n'atteignait pas encore (voir
        # le docstring de `resoudre()`, "espacer différemment leurs horaires
        # de début") — sans ça, un ordre arbitraire épuiserait souvent le
        # budget d'essais avant de tomber sur l'échange qui compte vraiment.
        candidats_diminuer = sorted(
            (i for i in indices if quotas[i]["nombreEleves"] > 1),
            key=lambda i: quotas[i]["nombreEleves"],
            reverse=True,
        )
        candidats_augmenter = sorted(indices, key=lambda i: quotas[i]["nombreEleves"])
        for i in candidats_diminuer:
            for j in candidats_augmenter:
                if i == j:
                    continue
                if tentatives >= max_tentatives:
                    return None
                tentatives += 1

                quotas_modifies = [dict(q) for q in quotas]
                quotas_modifies[i]["nombreEleves"] -= 1
                quotas_modifies[j]["nombreEleves"] += 1

                resultat = resoudre(
                    quotas=quotas_modifies,
                    max_temps_secondes=temps_par_tentative,
                    _rechercher_redistribution=False,
                    **kwargs_resoudre,
                )
                if resultat.statut == "SUCCES":
                    return {
                        "jour": jour,
                        "disciplineId": discipline_id,
                        "kholleurDiminue": quotas[i]["kholleurId"],
                        "effectifDiminueAvant": quotas[i]["nombreEleves"],
                        "effectifDiminueApres": quotas_modifies[i]["nombreEleves"],
                        "kholleurAugmente": quotas[j]["kholleurId"],
                        "effectifAugmenteAvant": quotas[j]["nombreEleves"],
                        "effectifAugmenteApres": quotas_modifies[j]["nombreEleves"],
                    }
    return None


def generer_slots_candidats(quotas: list[dict]) -> list[Slot]:
    """Découpe chaque quota en `nombreEleves` khôlles successives, dans la
    salle indiquée. `heureDebut` est l'heure de début de la PREMIÈRE
    préparation (pas de la première khôlle) : la première khôlle démarre
    `dureePreparationMinutes` plus tard, puis les suivantes s'enchaînent
    toutes les `dureeKholleMinutes` — chaque élève a donc sa propre
    préparation de `dureePreparationMinutes` juste avant sa khôlle, qui
    chevauche naturellement la khôlle de l'élève précédent (fonctionnement
    "à la chaîne" habituel : pendant qu'un élève est interrogé, le suivant
    prépare déjà)."""
    slots: list[Slot] = []
    for quota_index, q in enumerate(quotas):
        debut_premiere_preparation = _minutes(q["heureDebut"])
        duree_preparation = q["dureePreparationMinutes"]
        duree_kholle = q["dureeKholleMinutes"]
        premiere_kholle = debut_premiere_preparation + duree_preparation
        for i in range(q["nombreEleves"]):
            debut_kholle = premiere_kholle + i * duree_kholle
            slots.append(
                Slot(
                    kholleur_id=q["kholleurId"],
                    discipline_id=q["disciplineId"],
                    salle_id=q["salleId"],
                    jour=q["date"],
                    debut_preparation_minutes=debut_kholle - duree_preparation,
                    debut_minutes=debut_kholle,
                    fin_minutes=debut_kholle + duree_kholle,
                    quota_index=quota_index,
                )
            )
    return slots


def resoudre(
    eleves: list[dict],
    quotas: list[dict],
    historique_eleve_kholleur: dict[str, int] | None = None,
    historique_charge_kholleur: dict[str, int] | None = None,
    historique_score_horaire_eleve: dict[str, int] | None = None,
    disciplines_langue: set[str] | None = None,
    historique_derniere_langue: dict[str, str] | None = None,
    effectif_partiel: bool = False,
    max_temps_secondes: float = 30.0,
    poids_equilibrage_kholleur: int = POIDS_EQUILIBRAGE_KHOLLEUR,
    poids_diversite_kholleur: int = POIDS_DIVERSITE_KHOLLEUR,
    poids_equilibrage_horaire: int = POIDS_EQUILIBRAGE_HORAIRE,
    poids_alternance_langue: int = POIDS_ALTERNANCE_LANGUE,
    poids_variance_ecart_kholles: int = POIDS_VARIANCE_ECART_KHOLLES,
    marge_minutes_entre_kholles: int = MARGE_MINUTES_ENTRE_KHOLLES,
    affectations_forcees: list[dict] | None = None,
    occupations_existantes: list[dict] | None = None,
    _rechercher_redistribution: bool = True,
) -> SolveResult:
    """`disciplines_langue` : sous-ensemble de disciplines de la semaine
    marquées "langue vivante" (Discipline.estLangueVivante côté app). Pour
    ces disciplines-là uniquement, un élève n'est éligible que si elle/il
    figure dans son propre `lv1DisciplineId`/`lv2DisciplineId` (clés
    optionnelles sur chaque élève de `eleves`) : un élève dont la LV2 est
    Espagnol ne peut jamais être affecté à une khôlle d'Italien, même si son
    quota n'est pas rempli par ailleurs. Quand LV1 et LV2 sont toutes deux
    khôllées la même semaine, l'élève doit passer exactement une fois parmi
    les deux (jamais les deux, jamais aucune) ; `historique_derniere_langue`
    (élève -> "LV1"/"LV2" du dernier passage en langue) alimente l'objectif
    d'alternance ci-dessous.

    Chaque élève de `eleves` peut aussi porter une clé optionnelle
    `disciplinesDispenseesIds` (liste d'identifiants de discipline) : cet
    élève n'est alors jamais éligible à une khôlle de ces disciplines-là,
    quelle que soit la semaine — même mécanisme que l'éligibilité langue
    ci-dessus (aucune variable de présence créée), mais indépendant de
    `disciplines_langue`. L'effectif attendu de chaque discipline (quotas
    fixés par l'admin) doit déjà exclure ces élèves-là en amont, sans quoi
    le quota resterait structurellement sous-rempli.

    `occupations_existantes` : créneaux DEJA en base pour cette même
    (classe, semaine) mais une AUTRE discipline que celles de `quotas` —
    typiquement parce que la génération ne porte que sur un sous-ensemble
    des disciplines de la semaine (ajout ou régénération d'une discipline
    après que d'autres ont déjà été publiées). Sans ça, le solveur ne
    "voit" que les créneaux qu'il est en train de poser et peut tout à fait
    affecter un élève à un horaire qui chevauche une khôlle d'une autre
    discipline déjà fixée — chaque appel à resoudre() ignorant tout du
    reste de la semaine par ailleurs. Chaque élément :
    {"eleveId", "jour" ("YYYY-MM-DD"), "heureDebutOccupation" ("HH:MM",
    début de la préparation s'il y en a une, sinon de la khôlle elle-même),
    "heureFin" ("HH:MM")}. Traité comme un intervalle FIXE (pas optionnel)
    ajouté aux intervalles de l'élève concerné, donc soumis au même
    AddNoOverlap que ses créneaux de cette semaine : le solveur ne peut
    alors plus jamais lui poser une khôlle qui chevauche cette occupation,
    exactement comme s'il s'agissait d'un créneau généré ici même.

    `_rechercher_redistribution` : interne, jamais à passer depuis l'appli —
    True seulement pour l'appel "racine" (voir recherche_redistribution_effectifs
    plus bas, qui se rappelle elle-même avec False pour éviter une recherche
    de solution de repli DANS la recherche de solution de repli, un coût qui
    grandirait sans limite).
    """
    historique_eleve_kholleur = historique_eleve_kholleur or {}
    historique_charge_kholleur = historique_charge_kholleur or {}
    historique_score_horaire_eleve = historique_score_horaire_eleve or {}
    disciplines_langue = disciplines_langue or set()
    historique_derniere_langue = historique_derniere_langue or {}
    disciplines_semaine = sorted({q["disciplineId"] for q in quotas})

    slots = generer_slots_candidats(quotas)
    if not slots:
        return SolveResult(statut="INFAISABLE", message="Aucun quota fourni.")

    def _construire_et_resoudre(utiliser_assumptions: bool, budget: float | None = None):
        """Construit un modèle CP-SAT frais et le résout. `budget` (en
        secondes) remplace `max_temps_secondes` pour ce seul appel quand
        fourni — utilisé pour donner au passage diagnostique (voir plus bas)
        un budget plus court que la résolution principale. `utiliser_assumptions`
        ne change que la FORME de la contrainte "affectation forcée" :
        - False (résolution normale) : contrainte dure directe
          (`model.Add(...)`), la plus rapide pour le solveur.
        - True (diagnostic UNIQUEMENT) : posée comme hypothèse
          (`OnlyEnforceIf` + `AddAssumptions`), pour pouvoir ensuite demander
          `SufficientAssumptionsForInfeasibility()`. Mesurablement plus lent
          sur ce modèle (constaté empiriquement : un cas réel passe de
          quelques secondes à plus de 20s avec des hypothèses, l'overhead
          affectant visiblement la stratégie de recherche de CP-SAT même
          quand la solution existe) — jamais utilisé sur le chemin normal,
          seulement reconstruit à la demande après un premier échec (voir
          plus bas), pour ne payer ce coût que dans un calcul déjà en échec.
        Renvoie (erreur_config, status, solver, model, presence,
        hypotheses_forcees, affectations_par_hypothese) : `erreur_config` est
        un SolveResult à renvoyer tel quel si une affectation forcée ne
        correspond à aucun créneau candidat (erreur de configuration, pas une
        vraie infaisabilité de recherche), auquel cas tout le reste vaut None.
        """
        model = cp_model.CpModel()

        presence: dict[tuple[str, int], cp_model.IntVar] = {}
        intervals_eleve: dict[str, list[cp_model.IntervalVar]] = {e["id"]: [] for e in eleves}
        intervals_kholleur: dict[str, list[cp_model.IntervalVar]] = {}
        intervals_salle: dict[str, list[cp_model.IntervalVar]] = {}

        for e in eleves:
            mes_langues = {e.get("lv1DisciplineId"), e.get("lv2DisciplineId")}
            mes_dispenses = set(e.get("disciplinesDispenseesIds") or [])
            for s_idx, slot in enumerate(slots):
                # Un élève dispensé d'une discipline n'y est jamais éligible, quel
                # que soit le quota : même logique que l'éligibilité langue
                # juste en dessous (aucune variable de présence créée), mais
                # indépendante d'elle — un élève peut être dispensé d'une
                # discipline qui n'est même pas une langue.
                if slot.discipline_id in mes_dispenses:
                    continue
                # Une discipline "langue" n'est proposée qu'aux élèves dont c'est
                # justement la LV1 ou la LV2 : on ne crée même pas la variable de
                # présence pour les autres, plutôt que de la contraindre à 0 —
                # plus simple, et ça garde `presence` fidèle aux affectations
                # réellement possibles pour les contraintes de quota ci-dessous.
                if slot.discipline_id in disciplines_langue and slot.discipline_id not in mes_langues:
                    continue
                key = (e["id"], s_idx)
                b = model.NewBoolVar(f"x_{e['id']}_{s_idx}")
                presence[key] = b

                offset = _jour_offset_minutes(slot.jour)
                # Le khôlleur et la salle ne sont occupés que pendant la khôlle
                # elle-même (pas pendant que l'élève prépare, ailleurs).
                iv_kholle = model.NewOptionalIntervalVar(
                    offset + slot.debut_minutes,
                    slot.fin_minutes - slot.debut_minutes,
                    offset + slot.fin_minutes,
                    b,
                    f"iv_{e['id']}_{s_idx}",
                )
                intervals_kholleur.setdefault(slot.kholleur_id, []).append(iv_kholle)
                intervals_salle.setdefault(slot.salle_id, []).append(iv_kholle)

                # L'élève, lui, est occupé dès le début de sa préparation : sans
                # cet intervalle plus large, le solveur pourrait lui planifier
                # une autre khôlle qui chevauche sa préparation (l'élève ne
                # serait alors nulle part au bon moment). La fin est en plus
                # repoussée de `marge_minutes_entre_kholles` (0 par défaut) :
                # AddNoOverlap impose déjà fin(i) <= début(j) pour deux
                # intervalles d'un même élève, donc élargir artificiellement la
                # fin de chacun impose mécaniquement un écart d'au moins cette
                # marge entre deux khôlles du même jour, sans contrainte séparée.
                iv_eleve = model.NewOptionalIntervalVar(
                    offset + slot.debut_preparation_minutes,
                    slot.fin_minutes - slot.debut_preparation_minutes + marge_minutes_entre_kholles,
                    offset + slot.fin_minutes + marge_minutes_entre_kholles,
                    b,
                    f"iv_eleve_{e['id']}_{s_idx}",
                )
                intervals_eleve[e["id"]].append(iv_eleve)

        # Créneaux déjà fixés pour cette (classe, semaine) par une autre
        # discipline que celles résolues ici (voir docstring de
        # occupations_existantes ci-dessus) : des intervalles FIXES (pas
        # optionnels, toujours "présents") ajoutés aux intervalles de l'élève
        # concerné, AVANT AddNoOverlap, pour qu'ils y soient soumis exactement
        # comme les créneaux générés dans cette résolution.
        for occ in occupations_existantes or []:
            ivs_eleve = intervals_eleve.get(occ["eleveId"])
            if ivs_eleve is None:
                # Élève absent de `eleves` (ne devrait pas arriver : les deux
                # listes viennent de la même classe), on l'ignore plutôt que de
                # planter — cette occupation ne contraint simplement personne
                # dans cette résolution.
                continue
            offset = _jour_offset_minutes(occ["jour"])
            debut = _minutes(occ["heureDebutOccupation"])
            fin = _minutes(occ["heureFin"]) + marge_minutes_entre_kholles
            ivs_eleve.append(
                model.NewIntervalVar(
                    offset + debut,
                    fin - debut,
                    offset + fin,
                    f"iv_existant_{occ['eleveId']}_{occ['jour']}_{occ['heureDebutOccupation']}",
                )
            )

        for ivs in intervals_eleve.values():
            model.AddNoOverlap(ivs)
        for ivs in intervals_kholleur.values():
            model.AddNoOverlap(ivs)
        for ivs in intervals_salle.values():
            model.AddNoOverlap(ivs)

        # Affectations forcées (ponctuelles, décidées par l'admin avant la
        # résolution — voir GenererPlanningForm côté appli) : impose qu'un élève
        # donné passe une discipline donnée chez un kholleur précis et/ou à un
        # horaire précis, en fixant à 1 la somme des présences sur les seuls
        # créneaux candidats correspondants. kholleurId et heureDebut sont chacun
        # optionnels (validé côté API qu'au moins l'un des deux est fourni) : ne
        # préciser que l'horaire laisse le solveur choisir librement le kholleur,
        # et inversement ne préciser que le kholleur laisse encore le choix de
        # l'horaire précis parmi les créneaux de son quota — comportement déjà
        # existant avant l'ajout du forçage d'horaire. `heureDebut` désigne
        # l'heure de la khôlle elle-même (`slot.debut_minutes`), pas le début de
        # préparation.
        # Chaque affectation forcée est en plus posée SOUS CONDITION d'un booléen
        # d'hypothèse dédié (`OnlyEnforceIf`), uniquement quand
        # `utiliser_assumptions` est vrai (voir plus haut) — tous ensuite
        # déclarés comme hypothèses du solveur (`AddAssumptions`) : si la
        # résolution échoue, `SufficientAssumptionsForInfeasibility()` indique
        # alors EXACTEMENT lesquelles de ces hypothèses (donc quelles affectations
        # forcées, potentiellement un sous-ensemble strict) sont à elles seules
        # responsables de l'infaisabilité — voir leur exploitation après
        # `solver.Solve()` plus bas. Sans cette indirection, la contrainte serait
        # pour le solveur indiscernable de n'importe quelle autre contrainte dure
        # (quota, non-chevauchement...), impossible à incriminer spécifiquement.
        hypotheses_forcees: list[cp_model.IntVar] = []
        affectations_par_hypothese: list[dict] = []
        for affectation in affectations_forcees or []:
            heure_forcee = _minutes(affectation["heureDebut"]) if affectation.get("heureDebut") else None
            vars_forcees = [
                presence[(affectation["eleveId"], s_idx)]
                for s_idx, slot in enumerate(slots)
                if slot.discipline_id == affectation["disciplineId"]
                and (not affectation.get("kholleurId") or slot.kholleur_id == affectation["kholleurId"])
                and (heure_forcee is None or slot.debut_minutes == heure_forcee)
                and (affectation["eleveId"], s_idx) in presence
            ]
            if not vars_forcees:
                details = ", ".join(
                    filter(
                        None,
                        [
                            f"kholleur {affectation['kholleurId']}" if affectation.get("kholleurId") else None,
                            f"horaire {affectation['heureDebut']}" if affectation.get("heureDebut") else None,
                        ],
                    )
                )
                erreur = SolveResult(
                    statut="INFAISABLE",
                    message=(
                        "Affectation forcée impossible : aucun créneau candidat pour l'élève "
                        f"{affectation['eleveId']} en discipline {affectation['disciplineId']}"
                        + (f" ({details})" if details else "")
                        + " (pas de quota correspondant, ou élève non éligible à cette discipline)."
                    ),
                )
                return erreur, None, None, None, None, None, None
            if utiliser_assumptions:
                hypothese = model.NewBoolVar(f"hyp_forcee_{len(hypotheses_forcees)}")
                model.Add(sum(vars_forcees) == 1).OnlyEnforceIf(hypothese)
                hypotheses_forcees.append(hypothese)
                affectations_par_hypothese.append(affectation)
            else:
                model.Add(sum(vars_forcees) == 1)
        if utiliser_assumptions and hypotheses_forcees:
            model.AddAssumptions(hypotheses_forcees)

        # Chaque élève passe exactement une fois par discipline demandée cette
        # semaine — sauf les disciplines "langue", regroupées juste après : un
        # élève dont LV1 et LV2 sont toutes deux khôllées cette semaine-là doit
        # en passer exactement une (l'une OU l'autre), pas une de chaque.
        #
        # `effectif_partiel=True` relâche ce "exactement" en "au plus" : sert à
        # rejouer un historique réel où le total des quotas d'une discipline ne
        # correspond pas exactement à l'effectif de la classe (ex. import de
        # plannings passés où quelques élèves manquent sans qu'on sache
        # lesquels). Dans le cas normal (total quota == effectif), le résultat
        # est identique à "== 1" : la contrainte de remplissage des quotas
        # ci-dessous force de toute façon le compte à correspondre.
        for e in eleves:
            mes_dispenses = set(e.get("disciplinesDispenseesIds") or [])
            for discipline_id in disciplines_semaine:
                if discipline_id in disciplines_langue:
                    continue
                # Élève dispensé de cette discipline : aucune variable de
                # présence n'existe pour lui ici (voir boucle de génération
                # ci-dessus), donc `vars_ed` serait vide et "== 1" rendrait le
                # modèle à tort infaisable — on l'exclut entièrement du lieu de
                # cette contrainte plutôt que de la poser à 0.
                if discipline_id in mes_dispenses:
                    continue
                vars_ed = [
                    presence[(e["id"], s_idx)]
                    for s_idx, slot in enumerate(slots)
                    if slot.discipline_id == discipline_id
                ]
                model.Add(sum(vars_ed) <= 1) if effectif_partiel else model.Add(sum(vars_ed) == 1)

        for e in eleves:
            mes_dispenses = set(e.get("disciplinesDispenseesIds") or [])
            mes_langues_offertes = {
                d
                for d in disciplines_langue
                if d in (e.get("lv1DisciplineId"), e.get("lv2DisciplineId")) and d not in mes_dispenses
            }
            if not mes_langues_offertes:
                continue
            vars_langue = [
                presence[(e["id"], s_idx)]
                for s_idx, slot in enumerate(slots)
                if slot.discipline_id in mes_langues_offertes
            ]
            model.Add(sum(vars_langue) <= 1) if effectif_partiel else model.Add(sum(vars_langue) == 1)

        # Chaque quota doit être intégralement rempli : le nombre total de
        # (élève, créneau du quota) retenus doit égaler nombreEleves. Combiné à
        # la contrainte NoOverlap par kholleur (qui interdit déjà que deux
        # élèves occupent le même créneau, puisqu'ils partageraient alors le
        # même horaire), ça force chaque créneau du quota à être occupé par
        # exactement un élève — sans quoi le solveur pourrait laisser des
        # créneaux vides tant que le total par discipline reste correct.
        presence_par_quota: dict[int, list[cp_model.IntVar]] = {}
        for (eleve_id, s_idx), var in presence.items():
            presence_par_quota.setdefault(slots[s_idx].quota_index, []).append(var)
        for quota_index, vars_quota in presence_par_quota.items():
            model.Add(sum(vars_quota) == quotas[quota_index]["nombreEleves"])

        # --- Objectif 1 : équilibrer la charge cumulée des kholleurs -----------
        # charge_max borne le nombre de créneaux d'un kholleur, historique inclus,
        # donc un kholleur déjà très sollicité par le passé est défavorisé même
        # s'il a peu de créneaux cette semaine.
        charge_historique_max = max(historique_charge_kholleur.values(), default=0)
        charge_max = model.NewIntVar(
            0, len(eleves) * len(disciplines_semaine) + charge_historique_max, "charge_max"
        )
        for kholleur_id in intervals_kholleur:
            vars_k = [presence[key] for key in presence if slots[key[1]].kholleur_id == kholleur_id]
            model.Add(charge_max >= historique_charge_kholleur.get(kholleur_id, 0) + sum(vars_k))

        # --- Objectif 2 : diversité des kholleurs vus par un même élève --------
        # Pénalise l'affectation d'un kholleur que cet élève a déjà eu dans cette
        # discipline, proportionnellement au nombre de fois où c'est déjà arrivé.
        termes_diversite = []
        for (eleve_id, s_idx), var in presence.items():
            slot = slots[s_idx]
            deja_eu = historique_eleve_kholleur.get(f"{eleve_id}|{slot.discipline_id}|{slot.kholleur_id}", 0)
            if deja_eu:
                termes_diversite.append(deja_eu * var)
        diversite_penalite = sum(termes_diversite) if termes_diversite else 0

        # --- Objectif 3 : équilibrer les horaires de passage --------------------
        # score_horaire_max borne le rang horaire cumulé d'un élève, historique
        # inclus (même principe que charge_max pour les kholleurs juste
        # au-dessus) : minimiser son maximum pousse à ne pas laisser un même
        # élève accumuler les créneaux tardifs semaine après semaine, sans se
        # limiter à un seuil binaire "tardif ou pas".
        rangs_semaine = [_rang_horaire(slot.debut_minutes) for slot in slots]
        rang_historique_max = max(historique_score_horaire_eleve.values(), default=0)
        score_horaire_max = model.NewIntVar(
            0, rang_historique_max + len(disciplines_semaine) * max(rangs_semaine, default=0), "score_horaire_max"
        )
        for e in eleves:
            vars_e = [
                (key, var) for key, var in presence.items() if key[0] == e["id"]
            ]
            if not vars_e:
                continue
            model.Add(
                score_horaire_max
                >= historique_score_horaire_eleve.get(e["id"], 0)
                + sum(rangs_semaine[s_idx] * var for (_, s_idx), var in vars_e)
            )

        # --- Objectif 4 : alternance LV1/LV2 d'une semaine sur l'autre ---------
        # Ne s'applique qu'aux élèves ayant à la fois une LV1 et une LV2 (donc en
        # pratique seulement en L1). Pénalise le fait de repasser dans la même
        # langue (LV1 ou LV2) que la dernière fois, quand ce choix existe cette
        # semaine (l'autre langue est aussi khôllée) — voir la contrainte dure
        # "une seule langue par semaine" ci-dessus, qui garantit qu'il y a bien
        # un choix binaire à faire dans ce cas.
        termes_alternance = []
        for e in eleves:
            lv1, lv2 = e.get("lv1DisciplineId"), e.get("lv2DisciplineId")
            dernier = historique_derniere_langue.get(e["id"])
            if not lv1 or not lv2 or not dernier:
                continue
            for s_idx, slot in enumerate(slots):
                if slot.discipline_id not in (lv1, lv2):
                    continue
                type_slot = "LV1" if slot.discipline_id == lv1 else "LV2"
                if type_slot == dernier:
                    key = (e["id"], s_idx)
                    if key in presence:
                        termes_alternance.append(presence[key])
        alternance_penalite = sum(termes_alternance) if termes_alternance else 0

        # --- Objectif 5 : réduire la dispersion de l'écart entre deux khôlles --
        # le même jour pour un même élève (voir docstring en tête de fichier).
        # L'écart entre deux créneaux candidats donnés est une constante connue
        # à l'avance (les horaires découlent des quotas, pas d'une décision du
        # solveur) : seul le fait qu'UN élève donné se retrouve sur CETTE paire
        # précise dépend de l'affectation. Pour chaque paire de créneaux du même
        # jour (disciplines différentes - un élève ne peut jamais avoir deux
        # créneaux de la même discipline, voir la contrainte "exactement une
        # fois par discipline" ci-dessus, donc une paire de même discipline ne
        # serait jamais réalisable), on crée pour chaque élève une variable
        # booléenne "a les deux", qui alimente le min/max calculés plus bas.
        slots_par_jour: dict[str, list[int]] = {}
        for s_idx, slot in enumerate(slots):
            slots_par_jour.setdefault(slot.jour, []).append(s_idx)

        ecarts_realises: list[tuple[cp_model.IntVar, int]] = []
        for indices_jour in slots_par_jour.values():
            for pos, i in enumerate(indices_jour):
                for j in indices_jour[pos + 1 :]:
                    if slots[i].discipline_id == slots[j].discipline_id:
                        continue
                    ecart = abs(slots[j].debut_minutes - slots[i].debut_minutes)
                    for e in eleves:
                        cle_i, cle_j = (e["id"], i), (e["id"], j)
                        if cle_i not in presence or cle_j not in presence:
                            continue
                        a, b_var = presence[cle_i], presence[cle_j]
                        z = model.NewBoolVar(f"deux_kholles_{e['id']}_{i}_{j}")
                        # z == 1 ssi les deux créneaux sont pris par cet élève
                        # (ET logique linéarisé) : sans les trois contraintes,
                        # le solveur pourrait laisser z à 0 même quand les deux
                        # présences valent 1, ce qui rendrait l'objectif ci-
                        # dessous inopérant (aucune paire jamais "active").
                        model.Add(z <= a)
                        model.Add(z <= b_var)
                        model.Add(z >= a + b_var - 1)
                        ecarts_realises.append((z, ecart))

        ecart_max_possible = max((ecart for _, ecart in ecarts_realises), default=0)
        max_ecart = model.NewIntVar(0, ecart_max_possible, "max_ecart_jour")
        min_ecart = model.NewIntVar(0, ecart_max_possible, "min_ecart_jour")
        # Sans cette borne, rien n'empêcherait le solveur de pousser min_ecart
        # au-delà de max_ecart quand aucune paire n'est active cette semaine
        # (aucune contrainte OnlyEnforceIf ci-dessous ne serait alors déclenchée),
        # ce qui rendrait la différence artificiellement négative — un gain
        # fictif que le solveur exploiterait sans rapport avec une vraie
        # dispersion. Elle garantit au contraire une dispersion nulle (0 paire
        # active = rien à équilibrer) plutôt qu'un gain fictif.
        model.Add(min_ecart <= max_ecart)
        for z, ecart in ecarts_realises:
            model.Add(max_ecart >= ecart).OnlyEnforceIf(z)
            model.Add(min_ecart <= ecart).OnlyEnforceIf(z)
        variance_ecart_kholles = max_ecart - min_ecart

        model.Minimize(
            poids_alternance_langue * alternance_penalite
            + poids_equilibrage_kholleur * charge_max
            + poids_diversite_kholleur * diversite_penalite
            + poids_equilibrage_horaire * score_horaire_max
            + poids_variance_ecart_kholles * variance_ecart_kholles
        )

        solver = cp_model.CpSolver()
        solver.parameters.max_time_in_seconds = budget if budget is not None else max_temps_secondes
        status = solver.Solve(model)
        return None, status, solver, model, presence, hypotheses_forcees, affectations_par_hypothese

    erreur_config, status, solver, model, presence, hypotheses_forcees, affectations_par_hypothese = (
        _construire_et_resoudre(utiliser_assumptions=False)
    )
    if erreur_config:
        return erreur_config

    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        message = "Impossible de satisfaire toutes les contraintes avec les quotas actuels."
        responsables = None
        redistribution = None
        # Diagnostic coûteux (reconstruction avec hypothèses, vérification,
        # recherche de redistribution) réservé au cas où l'infaisabilité est
        # PROUVÉE (cp_model.INFEASIBLE) — jamais quand le solveur a seulement
        # manqué de temps sans conclure (cp_model.UNKNOWN) : tenter de
        # diagnostiquer un problème dont on ignore même s'il est vraiment
        # infaisable ajouterait un coût significatif (plusieurs résolutions
        # complètes) sans rien garantir, sur un cas déjà assez difficile pour
        # le solveur pour ne pas avoir conclu dans le budget imparti.
        if status == cp_model.INFEASIBLE:
            # Reconstruit un modèle frais avec les affectations forcées
            # posées comme hypothèses, UNIQUEMENT pour en diagnostiquer
            # précisément la cause (voir docstring de
            # _construire_et_resoudre) — jamais utilisé pour la résolution
            # elle-même. Budget volontairement plus court que la résolution
            # principale : purement diagnostique, ne doit pas à lui seul
            # transformer un échec rapide en attente de plusieurs dizaines de
            # secondes supplémentaires.
            budget_diagnostic = min(10.0, max_temps_secondes)
            _, status_diag, solver, model, presence, hypotheses_forcees, affectations_par_hypothese = (
                _construire_et_resoudre(utiliser_assumptions=True, budget=budget_diagnostic)
            )
            if status_diag not in (cp_model.OPTIMAL, cp_model.FEASIBLE, cp_model.INFEASIBLE):
                hypotheses_forcees = []  # reconstruction non concluante (UNKNOWN) : pas de diagnostic fiable

        # Les affectations forcées ont été posées comme hypothèses (voir plus
        # haut) : si au moins une infaisabilité a été trouvée, on peut
        # demander au solveur EXACTEMENT lesquelles (potentiellement un
        # sous-ensemble strict) suffisent à elles seules à bloquer le calcul
        # — un diagnostic autrement impossible à obtenir (une affectation
        # forcée est sinon indiscernable de n'importe quelle autre contrainte
        # dure pour le solveur).
        if hypotheses_forcees:
            indices_coeur = set(solver.SufficientAssumptionsForInfeasibility())
            candidats = [
                affectations_par_hypothese[i]
                for i, hyp in enumerate(hypotheses_forcees)
                if hyp.Index() in indices_coeur
            ]
            # `SufficientAssumptionsForInfeasibility` renvoie un sous-ensemble
            # SUFFISANT mais pas forcément MINIMAL ni même pertinent : il peut
            # par exemple ressortir une affectation triviale alors que la
            # vraie cause est ailleurs (ex. un quota structurellement en
            # surnombre, infaisable même sans aucun forçage). On ne l'affiche
            # donc comme responsable qu'après l'avoir vérifié : en relançant
            # une résolution où SEULES les affectations hors de ce
            # sous-ensemble restent imposées (les autres redeviennent de
            # simples variables libres, comme si elles n'avaient jamais été
            # forcées) — si ça aboutit, le sous-ensemble est bien la cause ;
            # sinon, le blocage vient d'ailleurs et on ne doit rien lui
            # imputer à tort.
            if candidats:
                hypotheses_hors_candidats = [h for h in hypotheses_forcees if h.Index() not in indices_coeur]
                model.ClearAssumptions()
                model.AddAssumptions(hypotheses_hors_candidats)
                solver_verif = cp_model.CpSolver()
                solver_verif.parameters.max_time_in_seconds = budget_diagnostic
                statut_verif = solver_verif.Solve(model)
                if statut_verif in (cp_model.OPTIMAL, cp_model.FEASIBLE):
                    responsables = candidats

            if responsables:
                message += (
                    f" {len(responsables)} affectation(s) forcée(s) parmi les {len(hypotheses_forcees)} de cette "
                    "génération sont, ensemble, la cause confirmée du blocage (vérifié en relançant le calcul sans "
                    "elles, qui aboutit) : essayez de retirer au moins une d'entre elles puis de relancer le "
                    "calcul — une seule suffit en général, réessayez en retirant une autre si besoin."
                )
            else:
                # Pas de sous-ensemble d'affectations forcées confirmé comme
                # responsable (cœur vide, ou candidat non vérifié) : le
                # blocage vient donc de la structure des quotas elle-même,
                # pas d'un forçage particulier.
                message += (
                    " Le blocage ne vient pas des affectations forcées (le calcul resterait impossible même sans "
                    "elles) : il vient de la répartition des quotas elle-même. Essayez de rééquilibrer le nombre "
                    "d'élèves entre les kholleurs d'une même discipline et d'un même jour (ex. déplacer un élève "
                    "d'un kholleur vers un autre dont le dernier horaire est plus tardif), ou d'espacer différemment "
                    "leurs horaires de début."
                )
        # Même principe que le diagnostic des affectations forcées plus haut :
        # inutile de chercher une redistribution de repli pour un problème
        # dont on ignore même s'il est vraiment infaisable (status UNKNOWN).
        if _rechercher_redistribution and status == cp_model.INFEASIBLE:
            redistribution = recherche_redistribution_effectifs(
                quotas,
                max_tentatives=6,
                temps_par_tentative=min(2.0, max_temps_secondes),
                eleves=eleves,
                historique_eleve_kholleur=historique_eleve_kholleur,
                historique_charge_kholleur=historique_charge_kholleur,
                historique_score_horaire_eleve=historique_score_horaire_eleve,
                disciplines_langue=disciplines_langue,
                historique_derniere_langue=historique_derniere_langue,
                effectif_partiel=effectif_partiel,
                poids_equilibrage_kholleur=poids_equilibrage_kholleur,
                poids_diversite_kholleur=poids_diversite_kholleur,
                poids_equilibrage_horaire=poids_equilibrage_horaire,
                poids_alternance_langue=poids_alternance_langue,
                poids_variance_ecart_kholles=poids_variance_ecart_kholles,
                marge_minutes_entre_kholles=marge_minutes_entre_kholles,
                affectations_forcees=affectations_forcees,
                occupations_existantes=occupations_existantes,
            )
            # Pas de phrase construite ici avec les ids bruts des kholleurs :
            # résolue en noms lisibles côté appli (qui a accès à Prisma),
            # comme pour affectations_forcees_responsables — voir
            # /api/internal/planification/callback.

        return SolveResult(
            statut="INFAISABLE",
            message=message,
            affectations_forcees_responsables=responsables or None,
            redistribution_suggeree=redistribution,
        )

    par_creneau: dict[tuple, dict] = {}
    for (eleve_id, s_idx), var in presence.items():
        if solver.Value(var):
            slot = slots[s_idx]
            key = (slot.kholleur_id, slot.salle_id, slot.discipline_id, slot.jour, slot.debut_minutes, slot.fin_minutes)
            groupe = par_creneau.setdefault(
                key, {"eleveIds": [], "debut_preparation_minutes": slot.debut_preparation_minutes}
            )
            groupe["eleveIds"].append(eleve_id)

    def _hhmm(minutes: int) -> str:
        return f"{minutes // 60:02d}:{minutes % 60:02d}"

    creneaux = [
        {
            "kholleurId": k,
            "salleId": salle_id,
            "disciplineId": discipline_id,
            "date": jour,
            "heureDebutPreparation": _hhmm(groupe["debut_preparation_minutes"]),
            "heureDebut": _hhmm(debut),
            "heureFin": _hhmm(fin),
            "eleveIds": groupe["eleveIds"],
        }
        for (k, salle_id, discipline_id, jour, debut, fin), groupe in par_creneau.items()
    ]

    return SolveResult(statut="SUCCES", creneaux=creneaux)


def _jour_offset_minutes(jour_iso: str) -> int:
    """Convertit une date ISO en offset de minutes depuis une origine
    arbitraire, pour permettre au NoOverlap de comparer des créneaux sur
    des jours différents."""
    if not jour_iso:
        return 0
    origine = datetime(2000, 1, 1)
    jour = datetime.strptime(jour_iso, "%Y-%m-%d")
    return int((jour - origine) / timedelta(minutes=1))
