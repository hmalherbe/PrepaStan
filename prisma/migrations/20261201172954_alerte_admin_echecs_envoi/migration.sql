-- AlterTable
ALTER TABLE "EchecEnvoiEmail" ADD COLUMN     "alerteEnvoyee" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "EchecEnvoiEmail_alerteEnvoyee_idx" ON "EchecEnvoiEmail"("alerteEnvoyee");
