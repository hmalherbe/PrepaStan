import bcrypt from "bcryptjs";
import { getServerSession, type NextAuthOptions, type Session } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import type { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export type RaisonEchecConnexion = "email_inconnu" | "mot_de_passe_incorrect" | "ok";

// Distingue "aucun compte avec cet email" de "mot de passe incorrect" —
// utilisé par authorize() ci-dessous (pour établir la session) ET par
// /api/auth/raison-echec-connexion (pour affiner le message affiché sur
// l'écran de connexion après un échec, voir ce choix explicite qui accepte
// le risque mineur d'énumération de comptes en échange d'un message plus
// clair). Insensible à la casse de l'email, comme partout ailleurs dans
// l'appli (voir les imports admin).
export async function verifierIdentifiants(
  email: string,
  motDePasse: string
): Promise<
  | { raison: "email_inconnu" | "mot_de_passe_incorrect" }
  | { raison: "ok"; utilisateur: { id: string; email: string; nom: string; prenom: string; roles: Role[] } }
> {
  const utilisateur = await prisma.utilisateur.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
  });
  if (!utilisateur) return { raison: "email_inconnu" };

  const motDePasseValide = await bcrypt.compare(motDePasse, utilisateur.password);
  if (!motDePasseValide) return { raison: "mot_de_passe_incorrect" };

  return { raison: "ok", utilisateur };
}

export const authOptions: NextAuthOptions = {
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  providers: [
    CredentialsProvider({
      name: "Email et mot de passe",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Mot de passe", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null;

        const resultat = await verifierIdentifiants(credentials.email, credentials.password);
        if (resultat.raison !== "ok") return null;
        const { utilisateur } = resultat;

        // Ne bloque jamais la connexion pour un souci d'écriture de ce
        // champ purement informatif (voir son commentaire dans schema.prisma).
        await prisma.utilisateur
          .update({ where: { id: utilisateur.id }, data: { derniereConnexion: new Date() } })
          .catch((err) => console.error("Échec de la mise à jour de derniereConnexion :", err));

        return utilisateur;
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.roles = user.roles;
        token.nom = user.nom;
        token.prenom = user.prenom;
      }
      return token;
    },
    async session({ session, token }) {
      session.user.id = token.id;
      session.user.roles = token.roles;
      session.user.nom = token.nom;
      session.user.prenom = token.prenom;
      // Présent seulement pendant une prise de main admin (voir
      // src/lib/impersonation.ts, qui fabrique ce token directement sans
      // passer par authorize() ci-dessus) : jamais touché par le callback
      // jwt() ci-dessus (qui ne modifie token que dans le `if (user)`),
      // donc transmis tel quel d'une requête à l'autre.
      session.user.impersonatorId = token.impersonatorId;
      return session;
    },
  },
};

/**
 * À utiliser en tête de chaque route API protégée. Retourne la session si
 * l'utilisateur est authentifié et possède l'un des rôles autorisés, sinon
 * une NextResponse d'erreur prête à être renvoyée telle quelle :
 *
 *   const auth = await requireRole(["KHOLLEUR"]);
 *   if (auth instanceof NextResponse) return auth;
 *   const kholleurId = auth.user.id;
 */
export async function requireRole(allowed: Role[]): Promise<Session | NextResponse> {
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json({ error: "Authentification requise" }, { status: 401 });
  }
  if (!session.user.roles.some((r) => allowed.includes(r))) {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }
  return session;
}

/**
 * Équivalent de requireRole() pour les Server Components (pages). Redirige
 * vers /login si l'utilisateur n'est pas authentifié ou n'a pas le rôle
 * attendu, au lieu de renvoyer une réponse JSON.
 */
export async function requirePageSession(allowed: Role[]): Promise<Session> {
  const session = await getServerSession(authOptions);
  if (!session || !session.user.roles.some((r) => allowed.includes(r))) {
    redirect("/login");
  }
  return session;
}
