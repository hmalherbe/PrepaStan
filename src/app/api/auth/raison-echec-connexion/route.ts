import { NextResponse } from "next/server";
import { z } from "zod";
import { verifierIdentifiants } from "@/lib/auth";

const bodySchema = z.object({ email: z.string().email(), password: z.string() });

// POST /api/auth/raison-echec-connexion
// Appelé par l'écran de connexion UNIQUEMENT après un échec de signIn(),
// pour afficher un message précis ("aucun compte" vs "mot de passe
// incorrect") plutôt que le message générique de NextAuth — ne sert jamais
// à établir de session (voir authorize() dans auth.ts, qui refait le même
// travail indépendamment).
export async function POST(req: Request) {
  const { email, password } = bodySchema.parse(await req.json());
  const resultat = await verifierIdentifiants(email, password);
  return NextResponse.json({ raison: resultat.raison });
}
