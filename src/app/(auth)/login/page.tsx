"use client";

import Link from "next/link";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

// Une même personne peut cumuler plusieurs rôles : on redirige vers le
// premier écran pertinent selon cet ordre de priorité.
const REDIRECTION_PAR_ROLE: [string, string][] = [
  ["ADMIN", "/admin/planification"],
  ["KHOLLEUR", "/kholleur/sessions"],
  ["PROFESSEUR_REFERENT", "/referent/sessions"],
  ["ELEVE", "/eleve/notes"],
];

function redirectionPourRoles(roles: string[] | undefined): string {
  const trouve = REDIRECTION_PAR_ROLE.find(([role]) => roles?.includes(role));
  return trouve?.[1] ?? "/";
}

// Appelé uniquement après l'échec de signIn() ci-dessous, pour afficher un
// message précis plutôt que le message générique "CredentialsSignin" de
// NextAuth — jamais utilisé pour se connecter (voir
// /api/auth/raison-echec-connexion). Si cet appel échoue à son tour (souci
// réseau), retombe sur le message générique plutôt que de bloquer l'affichage
// d'une erreur.
async function messageEchecConnexion(email: string, password: string): Promise<string> {
  try {
    const res = await fetch("/api/auth/raison-echec-connexion", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const { raison } = await res.json();
    if (raison === "email_inconnu") return "Aucun compte avec cet email.";
    if (raison === "mot_de_passe_incorrect") return "Mot de passe incorrect.";
  } catch {
    // ignoré, retombe sur le message générique ci-dessous
  }
  return "Email ou mot de passe incorrect.";
}

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErreur(null);
    setEnCours(true);

    const result = await signIn("credentials", { email, password, redirect: false });

    if (!result || result.error) {
      setEnCours(false);
      setErreur(await messageEchecConnexion(email, password));
      return;
    }
    setEnCours(false);

    const session = await fetch("/api/auth/session").then((r) => r.json());
    router.push(redirectionPourRoles(session?.user?.roles));
  }

  return (
    <main>
      <h1>Connexion</h1>
      <form onSubmit={handleSubmit}>
        <label>
          Email
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </label>
        <label>
          Mot de passe
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        {erreur && <p role="alert">{erreur}</p>}
        <button type="submit" disabled={enCours}>
          {enCours ? "Connexion..." : "Se connecter"}
        </button>
      </form>
      <p>
        <Link href="/mot-de-passe-oublie">Mot de passe oublié ?</Link>
      </p>
    </main>
  );
}
