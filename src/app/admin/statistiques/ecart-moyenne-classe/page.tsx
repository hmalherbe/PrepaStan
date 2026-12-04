import { requirePageSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { EcartMoyenneClasseChart } from "@/components/admin/EcartMoyenneClasseChart";

export default async function EcartMoyenneClassePage({
  searchParams,
}: {
  searchParams: Promise<{ classeId?: string }>;
}) {
  await requirePageSession(["ADMIN"]);
  const { classeId: classeIdParam } = await searchParams;

  const classes = await prisma.classe.findMany({ orderBy: { nom: "asc" } });
  const classe = classeIdParam ? classes.find((c) => c.id === classeIdParam) : classes[0];

  if (!classe) {
    return (
      <main className="container">
        <h1>Écart à la moyenne de classe</h1>
        <p>Aucune classe créée pour le moment.</p>
      </main>
    );
  }

  const [disciplines, passages] = await Promise.all([
    prisma.discipline.findMany({
      where: { classes: { some: { classeId: classe.id } } },
      orderBy: { nom: "asc" },
    }),
    prisma.passage.findMany({
      where: {
        eleve: { classeId: classe.id },
        note: { valeur: { not: null } },
      },
      select: {
        eleveId: true,
        eleve: { select: { nom: true, prenom: true } },
        note: { select: { valeur: true } },
        creneau: {
          select: {
            sessionKholle: { select: { disciplineId: true, discipline: { select: { nom: true } } } },
          },
        },
      },
    }),
  ]);

  const notes = passages.map((p) => ({
    eleveId: p.eleveId,
    eleveNom: `${p.eleve.prenom} ${p.eleve.nom}`,
    disciplineId: p.creneau.sessionKholle.disciplineId,
    disciplineNom: p.creneau.sessionKholle.discipline.nom,
    valeur: Number(p.note!.valeur),
  }));

  return (
    <main className="container">
      <h1>Écart à la moyenne de classe</h1>
      <EcartMoyenneClasseChart
        classes={classes.map((c) => ({ id: c.id, nom: c.nom }))}
        classeIdActuelle={classe.id}
        disciplines={disciplines.map((d) => ({ id: d.id, nom: d.nom }))}
        notes={notes}
      />
    </main>
  );
}
