import { requirePageSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { SeveriteKholleursChart } from "@/components/admin/SeveriteKholleursChart";

export default async function SeveriteKholleursPage() {
  await requirePageSession(["ADMIN"]);

  // Toutes classes confondues, même périmètre que /admin/statistiques/
  // notes-kholleurs : un khôlleur khôllant plusieurs classes doit être
  // comparé à ses pairs sur l'ensemble de ses notes, pas seulement celles
  // d'une classe.
  const [disciplines, passages] = await Promise.all([
    prisma.discipline.findMany({ orderBy: { nom: "asc" } }),
    prisma.passage.findMany({
      where: { note: { valeur: { not: null } } },
      select: {
        note: { select: { valeur: true } },
        creneau: {
          select: {
            kholleurId: true,
            kholleur: { select: { nom: true, prenom: true } },
            sessionKholle: { select: { disciplineId: true, discipline: { select: { nom: true } } } },
          },
        },
      },
    }),
  ]);

  const notes = passages.map((p) => ({
    kholleurId: p.creneau.kholleurId,
    kholleurNom: `${p.creneau.kholleur.prenom} ${p.creneau.kholleur.nom}`,
    disciplineId: p.creneau.sessionKholle.disciplineId,
    disciplineNom: p.creneau.sessionKholle.discipline.nom,
    valeur: Number(p.note!.valeur),
  }));

  return (
    <main className="container">
      <h1>Sévérité relative des khôlleurs</h1>
      <SeveriteKholleursChart disciplines={disciplines.map((d) => ({ id: d.id, nom: d.nom }))} notes={notes} />
    </main>
  );
}
