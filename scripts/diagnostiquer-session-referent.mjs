// Diagnostic ponctuel (lecture seule) : pour une classe/semaine/discipline
// données, affiche l'état complet d'une SessionKholle précise — statut,
// référent assigné, chaque Creneau avec son kholleur, chaque ValidationGrille
// (statut par kholleur), et la ValidationReferent éventuelle — pour
// comprendre pourquoi le bouton "Valider la session" peut manquer côté
// référent alors que l'écran affiche "tous les kholleurs ont validé".
//
// Usage (depuis /root/PrepaStan sur le VPS) :
//   docker compose -f docker-compose.prod.yml exec -T \
//     -e CLASSE=L1 -e SEMAINE=39 -e DISCIPLINE=entretien \
//     app node < scripts/diagnostiquer-session-referent.mjs
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const classeNom = process.env.CLASSE;
  const semaine = parseInt(process.env.SEMAINE ?? "", 10);
  const disciplineTexte = process.env.DISCIPLINE;
  if (!classeNom || Number.isNaN(semaine) || !disciplineTexte) {
    console.log("Usage : CLASSE=<nom> SEMAINE=<numéro> DISCIPLINE=<texte, insensible à la casse> requis.");
    return;
  }

  const classes = await prisma.classe.findMany({ where: { nom: { contains: classeNom, mode: "insensitive" } } });
  const disciplines = await prisma.discipline.findMany({
    where: { nom: { contains: disciplineTexte, mode: "insensitive" } },
  });
  console.log(`Classe(s) trouvée(s) : ${classes.map((c) => `${c.nom} (${c.id})`).join(", ") || "aucune"}`);
  console.log(`Discipline(s) trouvée(s) : ${disciplines.map((d) => `${d.nom} (${d.id})`).join(", ") || "aucune"}`);

  for (const classe of classes) {
    for (const discipline of disciplines) {
      const session = await prisma.sessionKholle.findUnique({
        where: { classeId_disciplineId_semaine: { classeId: classe.id, disciplineId: discipline.id, semaine } },
        include: {
          referent: { select: { id: true, nom: true, prenom: true } },
          validationReferent: true,
          creneaux: { select: { id: true, kholleurId: true, kholleur: { select: { nom: true, prenom: true } } } },
        },
      });
      if (!session) {
        console.log(`\n=== ${classe.nom} / semaine ${semaine} / ${discipline.nom} : aucune SessionKholle ===`);
        continue;
      }

      console.log(`\n=== ${classe.nom} / semaine ${semaine} / ${discipline.nom} ===`);
      console.log(`session ${session.id} — statut=${session.statut}`);
      console.log(
        `référent assigné : ${session.referent ? `${session.referent.prenom} ${session.referent.nom} (${session.referent.id})` : "AUCUN"}`
      );
      console.log(
        `ValidationReferent : ${
          session.validationReferent
            ? `statut=${session.validationReferent.statut} dateValidation=${session.validationReferent.dateValidation?.toISOString() ?? "null"}`
            : "aucune ligne"
        }`
      );

      const kholleursParId = new Map();
      for (const c of session.creneaux) kholleursParId.set(c.kholleurId, c.kholleur);
      console.log(`Kholleurs distincts (via Creneau) : ${kholleursParId.size}`);

      const validations = await prisma.validationGrille.findMany({
        where: { sessionKholleId: session.id },
      });
      const statutParKholleur = new Map(validations.map((v) => [v.kholleurId, v.statut]));

      for (const [kholleurId, k] of kholleursParId) {
        console.log(
          `  - ${k.prenom} ${k.nom} (${kholleurId}) : ValidationGrille=${statutParKholleur.get(kholleurId) ?? "AUCUNE LIGNE"}`
        );
      }

      // Lignes ValidationGrille orphelines : un kholleur validé qui n'a plus
      // (ou jamais eu) de créneau pour cette session précise — gonflerait
      // artificiellement "nb kholleurs" ailleurs si mal filtré.
      const orphelines = validations.filter((v) => !kholleursParId.has(v.kholleurId));
      if (orphelines.length > 0) {
        console.log(`  ⚠️  ${orphelines.length} ligne(s) ValidationGrille pour un kholleur SANS créneau dans cette session :`);
        for (const v of orphelines) console.log(`      kholleurId=${v.kholleurId} statut=${v.statut}`);
      }
    }
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
