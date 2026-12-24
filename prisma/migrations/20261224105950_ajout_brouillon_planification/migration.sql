-- CreateTable
CREATE TABLE "BrouillonPlanification" (
    "classeId" TEXT NOT NULL,
    "semaine" INTEGER NOT NULL,
    "dateDebutSemaine" TIMESTAMP(3) NOT NULL,
    "quotas" JSONB NOT NULL,
    "referentParDiscipline" JSONB NOT NULL DEFAULT '{}',
    "affectationsForcees" JSONB NOT NULL DEFAULT '[]',
    "modifieParNom" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BrouillonPlanification_pkey" PRIMARY KEY ("classeId","semaine")
);

-- AddForeignKey
ALTER TABLE "BrouillonPlanification" ADD CONSTRAINT "BrouillonPlanification_classeId_fkey" FOREIGN KEY ("classeId") REFERENCES "Classe"("id") ON DELETE CASCADE ON UPDATE CASCADE;
