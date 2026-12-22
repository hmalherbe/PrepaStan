import { requirePageSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

function moyenne(vs: number[]): number {
  return vs.reduce((a, b) => a + b, 0) / (vs.length || 1);
}

// Délai en jours entre le moment où le référent PEUT valider une session
// (la validation de la dernière grille khôlleur encore en attente, pas la
// première — il ne peut valider qu'une fois toutes validées) et sa propre
// validation. Même principe que /admin/statistiques/delai-validation (son
// équivalent côté khôlleur), négatif ramené à 0 par sécurité.
function joursEntre(debut: Date, fin: Date): number {
  return Math.max(0, (fin.getTime() - debut.getTime()) / (24 * 60 * 60 * 1000));
}

export default async function DelaiValidationReferentPage() {
  await requirePageSession(["ADMIN"]);

  const validations = await prisma.validationReferent.findMany({
    where: { statut: "VALIDE", dateValidation: { not: null } },
    select: { professeurReferentId: true, sessionKholleId: true, dateValidation: true },
  });

  // ValidationReferent.professeurReferentId n'a pas de relation Prisma vers
  // Utilisateur (simple champ, voir schema.prisma — c'est l'id du compte de
  // connexion qui a validé, pas une ligne du vivier ProfesseurReferent) :
  // les noms se récupèrent à part.
  const referentIds = [...new Set(validations.map((v) => v.professeurReferentId))];
  const referents = await prisma.utilisateur.findMany({
    where: { id: { in: referentIds } },
    select: { id: true, nom: true, prenom: true },
  });
  const nomReferent = new Map(referents.map((r) => [r.id, `${r.prenom} ${r.nom}`]));

  const sessionIds = [...new Set(validations.map((v) => v.sessionKholleId))];
  const grilles = await prisma.validationGrille.findMany({
    where: { sessionKholleId: { in: sessionIds }, statut: "VALIDE", dateValidation: { not: null } },
    select: { sessionKholleId: true, dateValidation: true },
  });

  // Dernière grille khôlleur validée (la plus tardive) pour chaque session :
  // c'est seulement à cet instant que le référent devient habilité à
  // valider à son tour (voir compterGrillesNonValidees).
  const derniereGrilleValidee = new Map<string, Date>();
  for (const g of grilles) {
    const existante = derniereGrilleValidee.get(g.sessionKholleId);
    if (!existante || g.dateValidation! > existante) {
      derniereGrilleValidee.set(g.sessionKholleId, g.dateValidation!);
    }
  }

  const parReferent = new Map<string, { nom: string; delais: number[] }>();
  for (const v of validations) {
    const debut = derniereGrilleValidee.get(v.sessionKholleId);
    // Pas de grille retrouvée (ne devrait pas arriver) : ignoré plutôt que
    // de fausser la moyenne avec une donnée incomplète.
    if (!debut) continue;

    const entree = parReferent.get(v.professeurReferentId) ?? {
      nom: nomReferent.get(v.professeurReferentId) ?? v.professeurReferentId,
      delais: [],
    };
    entree.delais.push(joursEntre(debut, v.dateValidation!));
    parReferent.set(v.professeurReferentId, entree);
  }

  const lignes = [...parReferent.values()]
    .map((r) => ({
      nom: r.nom,
      moyenne: moyenne(r.delais),
      min: Math.min(...r.delais),
      max: Math.max(...r.delais),
      nbValidations: r.delais.length,
    }))
    .sort((a, b) => b.moyenne - a.moyenne);

  return (
    <main className="container">
      <h1>Délai de validation par référent</h1>
      <p style={{ color: "#777", fontSize: "0.9rem" }}>
        Toutes classes et disciplines confondues, triés du délai moyen le plus long au plus court : nombre de
        jours écoulés entre la validation de la dernière grille khôlleur d&apos;une session (le référent peut
        alors agir) et sa propre validation — le pendant, côté référent, du délai de validation khôlleur.
      </p>
      {lignes.length === 0 ? (
        <p>Aucune session validée par un référent pour le moment.</p>
      ) : (
        <>
          <div className="graphique-barres">
            {lignes.map((l) => (
              <div className="barre-ligne" key={l.nom}>
                <span title={l.nom}>{l.nom}</span>
                <div className="barre-piste">
                  <div
                    className="barre-remplissage"
                    style={{ width: `${Math.max((l.moyenne / Math.max(lignes[0].moyenne, 1)) * 100, 2)}%` }}
                  />
                </div>
                <span className="barre-valeur">
                  {l.moyenne.toFixed(1)} j (n={l.nbValidations})
                </span>
              </div>
            ))}
          </div>
          <table>
            <thead>
              <tr>
                <th>Référent</th>
                <th>Délai moyen</th>
                <th>Délai min</th>
                <th>Délai max</th>
                <th>Nombre de validations</th>
              </tr>
            </thead>
            <tbody>
              {lignes.map((l) => (
                <tr key={l.nom}>
                  <td>{l.nom}</td>
                  <td>{l.moyenne.toFixed(1)} jour(s)</td>
                  <td>{l.min.toFixed(1)} jour(s)</td>
                  <td>{l.max.toFixed(1)} jour(s)</td>
                  <td>{l.nbValidations}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </main>
  );
}
