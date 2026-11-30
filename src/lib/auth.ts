import bcrypt from "bcryptjs";
import { getServerSession, type NextAuthOptions, type Session } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import type { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";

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

        // Insensible à la casse : une personne qui tape son email en
        // minuscules ne doit pas échouer à se connecter simplement parce
        // que son compte a été créé avec une majuscule (ex. import depuis
        // une liste d'établissement). findUnique n'accepte pas `mode`
        // directement sur un champ @unique, d'où findFirst ici.
        const utilisateur = await prisma.utilisateur.findFirst({
          where: { email: { equals: credentials.email, mode: "insensitive" } },
        });
        if (!utilisateur) return null;

        const motDePasseValide = await bcrypt.compare(credentials.password, utilisateur.password);
        if (!motDePasseValide) return null;

        // Ne bloque jamais la connexion pour un souci d'écriture de ce
        // champ purement informatif (voir son commentaire dans schema.prisma).
        await prisma.utilisateur
          .update({ where: { id: utilisateur.id }, data: { derniereConnexion: new Date() } })
          .catch((err) => console.error("Échec de la mise à jour de derniereConnexion :", err));

        return {
          id: utilisateur.id,
          email: utilisateur.email,
          nom: utilisateur.nom,
          prenom: utilisateur.prenom,
          roles: utilisateur.roles,
        };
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
