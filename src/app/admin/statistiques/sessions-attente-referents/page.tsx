import { requirePageSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export default async function SessionsAttenteReferentsPage() {
  await requirePageSession(["ADMIN"]);

  // Même périmètre que /admin/suivi (instantané actuel, pas une période) :
  // sessions publiées mais pas encore clôturées par le référent.
  const sessions = await prisma.sessionKholle.findMany({
    where: { statut: { in: ["PLANIFIEE", "EN_COURS"] } },
    include: {
      referent: { select: { id: true, nom: true, prenom: true } },
      creneaux: { select: { kholleurId: true }, distinct: ["kholleurId"] },
    },
  });

  const sessionIds = sessions.map((s) => s.id);
  const validations = await prisma.validationGrille.findMany({
    where: { sessionKholleId: { in: sessionIds }, statut: "VALIDE" },
    select: { sessionKholleId: true, kholleurId: true },
  });
  const valideSet = new Set(validations.map((v) => `${v.sessionKholleId}|${v.kholleurId}`));

  // Seules les sessions ayant un référent "en vigueur" assigné (voir
  // SessionKholle.referentId) sont agrégées ici — une session sans
  // référent assigné apparaît déjà telle quelle sur /admin/suivi, mais ne
  // peut être imputée à personne dans cette vue groupée par référent.
  const parReferent = new Map<string, { nom: string; total: number; prêtes: number }>();
  for (const s of sessions) {
    if (!s.referent) continue;
    const toutesGrillesValidees = s.creneaux.every((c) => valideSet.has(`${s.id}|${c.kholleurId}`));
    const entree = parReferent.get(s.referentId!) ?? {
      nom: `${s.referent.prenom} ${s.referent.nom}`,
      total: 0,
      prêtes: 0,
    };
    entree.total += 1;
    if (toutesGrillesValidees) entree.prêtes += 1;
    parReferent.set(s.referentId!, entree);
  }

  const lignes = [...parReferent.values()].sort((a, b) => b.total - a.total);

  return (
    <main className="container">
      <h1>Sessions en attente par référent</h1>
      <p style={{ color: "#777", fontSize: "0.9rem" }}>
        Instantané actuel (pas une période passée), triés du plus chargé au moins chargé : nombre de sessions
        publiées mais pas encore clôturées sous la responsabilité de chaque référent, et combien sont déjà prêtes
        à être validées (toutes les grilles khôlleur validées) — utile pour repérer un référent surchargé sur
        plusieurs classes/disciplines à la fois, pas seulement l&apos;ancienneté d&apos;une session isolée déjà
        visible sur l&apos;écran Suivi.
      </p>
      {lignes.length === 0 ? (
        <p>Aucune session en attente pour le moment.</p>
      ) : (
        <>
          <div className="graphique-barres">
            {lignes.map((l) => (
              <div className="barre-ligne" key={l.nom}>
                <span title={l.nom}>{l.nom}</span>
                <div className="barre-piste">
                  <div
                    className="barre-remplissage"
                    style={{ width: `${Math.max((l.total / Math.max(lignes[0].total, 1)) * 100, 2)}%` }}
                  />
                </div>
                <span className="barre-valeur">
                  {l.total} session(s) ({l.prêtes} prête(s))
                </span>
              </div>
            ))}
          </div>
          <table>
            <thead>
              <tr>
                <th>Référent</th>
                <th>Sessions en attente</th>
                <th>Dont déjà prêtes à valider</th>
              </tr>
            </thead>
            <tbody>
              {lignes.map((l) => (
                <tr key={l.nom}>
                  <td>{l.nom}</td>
                  <td>{l.total}</td>
                  <td>{l.prêtes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </main>
  );
}
