import { requirePageSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export default async function ReactiviteReferentsPage() {
  await requirePageSession(["ADMIN"]);

  const validations = await prisma.validationReferent.findMany({
    where: { statut: "VALIDE", dateValidation: { not: null } },
    select: { sessionKholleId: true, professeurReferentId: true },
  });

  const referentIds = [...new Set(validations.map((v) => v.professeurReferentId))];
  const referents = await prisma.utilisateur.findMany({
    where: { id: { in: referentIds } },
    select: { id: true, nom: true, prenom: true },
  });
  const nomReferent = new Map(referents.map((r) => [r.id, `${r.prenom} ${r.nom}`]));

  // Une relance (voir RappelValidationReferentEnvoye) n'est jamais envoyée
  // après coup : la vérification périodique qui l'envoie (voir
  // envoyerRappelsValidationReferentEnAttente) ne considère que des
  // sessions encore PLANIFIEE/EN_COURS, donc son existence pour une session
  // aujourd'hui validée prouve qu'elle a bien été envoyée avant cette
  // validation, jamais après.
  const rappels = await prisma.rappelValidationReferentEnvoye.findMany({
    where: {
      sessionKholleId: { in: validations.map((v) => v.sessionKholleId) },
      referentId: { in: referentIds },
    },
    select: { sessionKholleId: true, referentId: true },
  });
  const cleRappel = (sessionKholleId: string, referentId: string) => `${sessionKholleId}|${referentId}`;
  const relancesEnvoyees = new Set(rappels.map((r) => cleRappel(r.sessionKholleId, r.referentId)));

  const parReferent = new Map<string, { nom: string; total: number; avecRelance: number }>();
  for (const v of validations) {
    const entree = parReferent.get(v.professeurReferentId) ?? {
      nom: nomReferent.get(v.professeurReferentId) ?? v.professeurReferentId,
      total: 0,
      avecRelance: 0,
    };
    entree.total += 1;
    if (relancesEnvoyees.has(cleRappel(v.sessionKholleId, v.professeurReferentId))) entree.avecRelance += 1;
    parReferent.set(v.professeurReferentId, entree);
  }

  const lignes = [...parReferent.values()]
    .map((r) => ({
      nom: r.nom,
      total: r.total,
      avecRelance: r.avecRelance,
      tauxSansRelance: ((r.total - r.avecRelance) / r.total) * 100,
    }))
    .sort((a, b) => a.tauxSansRelance - b.tauxSansRelance); // du moins réactif au plus réactif

  return (
    <main className="container">
      <h1>Réactivité des référents face aux relances</h1>
      <p style={{ color: "#777", fontSize: "0.9rem" }}>
        Toutes classes et disciplines confondues, triés du moins réactif au plus réactif : part des sessions
        validées spontanément, sans qu&apos;une relance automatique (voir RappelValidationReferentEnvoye) n&apos;ait
        été nécessaire — un signal de réactivité que le délai de validation seul ne montre pas (un référent peut
        valider vite une fois relancé, mais jamais sans l&apos;être).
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
                  <div className="barre-remplissage" style={{ width: `${Math.max(l.tauxSansRelance, 2)}%` }} />
                </div>
                <span className="barre-valeur">
                  {l.tauxSansRelance.toFixed(0)}% sans relance (n={l.total})
                </span>
              </div>
            ))}
          </div>
          <table>
            <thead>
              <tr>
                <th>Référent</th>
                <th>Sessions validées</th>
                <th>Dont sans relance</th>
                <th>Dont après relance</th>
              </tr>
            </thead>
            <tbody>
              {lignes.map((l) => (
                <tr key={l.nom}>
                  <td>{l.nom}</td>
                  <td>{l.total}</td>
                  <td>{l.total - l.avecRelance}</td>
                  <td>{l.avecRelance}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </main>
  );
}
