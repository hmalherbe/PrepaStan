// Diagnostic ponctuel (lecture seule) : pour comprendre pourquoi la liste
// déroulante Khôlleur de /admin/statistiques/distribution-notes reste vide
// quand on filtre sur la discipline Allemand, alors qu'une khôlleuse
// (Julia Vasilieva) y khôlle bien — affiche, pour chaque classe où Allemand
// est khôllé, le nombre total de passages et le nombre de passages notés
// (seuls ces derniers alimentent la liste déroulante Khôlleur, voir
// src/app/admin/statistiques/distribution-notes/page.tsx).
//
// Usage (depuis /root/PrepaStan sur le VPS) :
//   docker compose -f docker-compose.prod.yml exec -T \
//     app node < scripts/diagnostiquer-dropdown-kholleur-allemand.mjs
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const allemand = await prisma.discipline.findFirst({ where: { nom: { equals: "Allemand", mode: "insensitive" } } });
  if (!allemand) {
    console.log("Aucune discipline nommée 'Allemand' en base.");
    return;
  }
  console.log(`Discipline Allemand : id=${allemand.id}`);

  const sessions = await prisma.sessionKholle.findMany({
    where: { disciplineId: allemand.id },
    select: { id: true, semaine: true, statut: true, classe: { select: { nom: true } } },
  });
  console.log(`\n=== Sessions Allemand (toutes classes) : ${sessions.length} ===`);
  for (const s of sessions) {
    console.log(`  ${s.classe.nom} semaine ${s.semaine} — statut=${s.statut} (${s.id})`);
  }

  const passages = await prisma.passage.findMany({
    where: { creneau: { sessionKholle: { disciplineId: allemand.id } } },
    select: {
      note: { select: { valeur: true, absent: true } },
      creneau: {
        select: {
          kholleurId: true,
          kholleur: { select: { nom: true, prenom: true } },
          sessionKholle: { select: { semaine: true, classe: { select: { nom: true } } } },
        },
      },
    },
  });

  console.log(`\n=== Passages Allemand (toutes classes) : ${passages.length} ===`);
  for (const p of passages) {
    const note = p.note;
    const statutNote = !note ? "AUCUNE ligne Note" : note.absent ? "absent" : note.valeur === null ? "note NULL (non saisie)" : `note=${note.valeur}`;
    console.log(
      `  ${p.creneau.sessionKholle.classe.nom} semaine ${p.creneau.sessionKholle.semaine} — ` +
        `${p.creneau.kholleur.prenom} ${p.creneau.kholleur.nom} — ${statutNote}`
    );
  }

  const passagesNotes = passages.filter((p) => p.note?.valeur != null);
  console.log(`\n=== Passages Allemand AVEC note non nulle (ce qui alimente la liste déroulante) : ${passagesNotes.length} ===`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
