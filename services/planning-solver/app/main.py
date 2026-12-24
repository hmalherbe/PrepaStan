import asyncio
import logging
from typing import Any

import httpx
from fastapi import BackgroundTasks, FastAPI
from pydantic import BaseModel

from app.solver import resoudre

app = FastAPI(title="PrepaStan - Planning Solver")
logger = logging.getLogger("prepastan.planning-solver")
logger.setLevel(logging.INFO)


class Historique(BaseModel):
    # Clé "eleveId|disciplineId|kholleurId" -> nombre de fois déjà eu.
    eleveKholleur: dict[str, int] = {}
    # kholleurId -> nombre de créneaux déjà assignés, toutes classes/semaines
    # publiées confondues.
    chargeKholleur: dict[str, int] = {}
    # eleveId -> somme des rangs horaires (heure de début // 60) déjà reçus,
    # toutes disciplines/semaines publiées confondues — alimente l'objectif
    # d'équilibrage des horaires de passage (voir resoudre() dans solver.py).
    scoreHoraireEleve: dict[str, int] = {}
    # eleveId -> "LV1" ou "LV2" selon la langue de son dernier passage en
    # langue vivante (toutes disciplines langues confondues) ; alimente
    # l'objectif d'alternance LV1/LV2 (voir solver.py).
    derniereLangue: dict[str, str] = {}


class SolveRequest(BaseModel):
    jobId: str
    classeId: str
    semaine: int
    dateDebutSemaine: str
    eleves: list[dict[str, Any]]
    # Quotas fixés par l'admin : chacun fixe déjà tout sauf les élèves —
    # [{date, disciplineId, kholleurId, salleId, heureDebut,
    # dureePreparationMinutes, dureeKholleMinutes, nombreEleves}]. heureDebut
    # est le début de la PREMIÈRE préparation (pas de la première khôlle).
    # OR-Tools choisit uniquement quels élèves précis remplissent chaque
    # quota, dans l'ordre des créneaux qui en découlent (voir resoudre() dans
    # solver.py).
    quotas: list[dict[str, Any]]
    historique: Historique = Historique()
    # Sous-ensemble des disciplines de la semaine marquées "langue vivante" :
    # active l'éligibilité LV1/LV2 par élève et l'objectif d'alternance dans
    # resoudre() (voir sa docstring). Vide par défaut = comportement inchangé.
    disciplinesLangue: list[str] = []
    # Relâche "chaque élève passe exactement une fois par discipline" en "au
    # plus une fois" — sert à rejouer un historique où le total des quotas
    # d'une discipline ne correspond pas exactement à l'effectif de la classe
    # (voir la docstring de resoudre() dans solver.py). False par défaut :
    # comportement inchangé pour une planification normale.
    effectifPartiel: bool = False
    # Pondérations de l'objectif combiné (voir docstring de resoudre() dans
    # solver.py) : réglables depuis l'écran Paramètres de l'appli, pour du
    # fine-tuning sans redéploiement du microservice. Valeurs par défaut
    # identiques aux constantes historiques codées en dur dans le solveur.
    poidsEquilibrageKholleur: int = 10
    poidsDiversiteKholleur: int = 5
    poidsEquilibrageHoraire: int = 1
    poidsAlternanceLangue: int = 1000
    poidsVarianceEcartKholles: int = 1
    # Marge minimale (minutes) entre deux khôlles du même élève le même
    # jour — contrainte DURE (voir resoudre() dans solver.py). 0 par défaut
    # = comportement historique inchangé.
    margeMinutesEntreKholles: int = 0
    # Affectations ponctuelles fixées par l'admin avant résolution (écran
    # "Générer le planning") : [{eleveId, disciplineId, kholleurId}]. Chacune
    # force l'élève concerné chez ce kholleur précis pour cette discipline —
    # voir la contrainte dure correspondante dans resoudre() (solver.py).
    # Vide par défaut = comportement inchangé.
    affectationsForcees: list[dict[str, str]] = []
    # Créneaux déjà en base pour cette (classe, semaine) mais une AUTRE
    # discipline que celles de `quotas` (génération ou régénération d'un
    # sous-ensemble seulement des disciplines de la semaine) :
    # [{eleveId, jour, heureDebutOccupation, heureFin}] — voir la docstring
    # d'occupations_existantes dans resoudre() (solver.py). Vide par défaut
    # = comportement inchangé (une seule discipline à la fois, ou toutes
    # générées en même temps, comme avant l'ajout de ce paramètre).
    occupationsExistantes: list[dict[str, Any]] = []
    callbackUrl: str
    callbackSecret: str


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/solve", status_code=202)
async def solve(payload: SolveRequest, background_tasks: BackgroundTasks) -> dict[str, str]:
    logger.info("Job %s reçu (classe=%s, semaine=%s)", payload.jobId, payload.classeId, payload.semaine)
    background_tasks.add_task(_solve_and_callback, payload)
    return {"jobId": payload.jobId, "statut": "EN_COURS"}


async def _solve_and_callback(payload: SolveRequest) -> None:
    # Cette fonction tourne en tâche de fond FastAPI : une exception ici ne
    # remonte nulle part côté client, elle finit juste dans les logs du
    # process — d'où le try/except explicite pour au moins la rendre visible
    # au lieu de laisser le job appelant bloqué indéfiniment sur EN_COURS.
    try:
        # resoudre() est un calcul CP-SAT synchrone et purement CPU (pas
        # d'I/O) : l'appeler directement ici bloquerait toute la boucle
        # asyncio pendant toute sa durée, rendant le service (y compris
        # /health et un nouveau POST /solve) totalement injoignable le temps
        # du calcul. `asyncio.to_thread` le déporte sur un thread séparé pour
        # que le service reste réactif pendant qu'un calcul est en cours.
        result = await asyncio.to_thread(
            resoudre,
            eleves=payload.eleves,
            quotas=payload.quotas,
            historique_eleve_kholleur=payload.historique.eleveKholleur,
            historique_charge_kholleur=payload.historique.chargeKholleur,
            historique_score_horaire_eleve=payload.historique.scoreHoraireEleve,
            disciplines_langue=set(payload.disciplinesLangue),
            historique_derniere_langue=payload.historique.derniereLangue,
            effectif_partiel=payload.effectifPartiel,
            poids_equilibrage_kholleur=payload.poidsEquilibrageKholleur,
            poids_diversite_kholleur=payload.poidsDiversiteKholleur,
            poids_equilibrage_horaire=payload.poidsEquilibrageHoraire,
            poids_alternance_langue=payload.poidsAlternanceLangue,
            poids_variance_ecart_kholles=payload.poidsVarianceEcartKholles,
            marge_minutes_entre_kholles=payload.margeMinutesEntreKholles,
            affectations_forcees=payload.affectationsForcees,
            occupations_existantes=payload.occupationsExistantes,
        )
        logger.info("Job %s résolu : statut=%s", payload.jobId, result.statut)

        if result.statut == "SUCCES":
            body = {
                "jobId": payload.jobId,
                "statut": "SUCCES",
                "classeId": payload.classeId,
                "semaine": payload.semaine,
                "dateDebutSemaine": payload.dateDebutSemaine,
                "creneaux": result.creneaux,
            }
        else:
            body = {
                "jobId": payload.jobId,
                "statut": result.statut,
                "message": result.message,
                "affectationsForceesResponsables": result.affectations_forcees_responsables,
                "redistributionSuggeree": result.redistribution_suggeree,
            }
    except Exception:
        logger.exception("Échec du calcul pour le job %s", payload.jobId)
        body = {
            "jobId": payload.jobId,
            "statut": "ECHEC",
            "message": "Erreur interne du solveur, voir les logs du microservice.",
        }

    try:
        async with httpx.AsyncClient() as client:
            reponse = await client.post(
                payload.callbackUrl,
                json=body,
                headers={"x-callback-secret": payload.callbackSecret},
                timeout=30.0,
            )
        if reponse.status_code >= 400:
            logger.error(
                "Callback refusé par %s pour le job %s : %s %s",
                payload.callbackUrl,
                payload.jobId,
                reponse.status_code,
                reponse.text,
            )
    except httpx.HTTPError:
        logger.exception(
            "Impossible d'appeler le callback %s pour le job %s (job resté EN_COURS côté app)",
            payload.callbackUrl,
            payload.jobId,
        )
