// Barre divergente (un sens = au-dessus de la moyenne, l'autre = en
// dessous) : seul cas légitime de deux teintes sur une même mesure dans ce
// dossier, puisqu'il ne s'agit jamais d'encoder une catégorie mais la
// POLARITÉ d'un même écart (voir .barre-piste-divergente/.barre-
// remplissage-positif/negatif dans globals.css) — jamais le rouge "erreur"
// réservé aux échecs ailleurs dans l'appli : un écart négatif n'est pas une
// panne, juste un signal à surveiller (--couleur-attente). Partagée par
// EcartMoyenneClasseChart (étudiants) et SeveriteKholleursChart (khôlleurs),
// qui ne diffèrent que par la clé de regroupement des notes.
export function BarreDivergente({ ecart, maxAbs }: { ecart: number; maxAbs: number }) {
  const pourcentage = maxAbs > 0 ? Math.min((Math.abs(ecart) / maxAbs) * 50, 50) : 0;
  const positif = ecart >= 0;
  return (
    <div className="barre-piste-divergente">
      <div
        className={positif ? "barre-remplissage-positif" : "barre-remplissage-negatif"}
        style={positif ? { left: "50%", width: `${pourcentage}%` } : { right: "50%", width: `${pourcentage}%` }}
      />
    </div>
  );
}
