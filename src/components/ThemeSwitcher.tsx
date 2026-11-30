"use client";

import { useEffect, useState } from "react";
import { CLE_STOCKAGE_THEME } from "@/lib/theme";

const THEME_AERE = ""; // par défaut, sans attribut data-theme (voir globals.css)
const THEME_CLASSIQUE = "classique";
const THEME_COLORE = "colore";

// Cycle dans cet ordre à chaque clic : aéré -> classique -> coloré -> aéré.
// Le libellé affiché nomme toujours le PROCHAIN habillage (celui sur lequel
// on bascule en cliquant), pas l'actuel.
const ORDRE_THEMES = [THEME_AERE, THEME_CLASSIQUE, THEME_COLORE];
const LIBELLES_PROCHAIN: Record<string, string> = {
  [THEME_AERE]: "◻ Style classique",
  [THEME_CLASSIQUE]: "🌈 Style coloré",
  [THEME_COLORE]: "🎨 Style aéré",
};

// Bascule visible sur toutes les pages (posé dans layout.tsx, hors NavBar
// qui ne s'affiche pas sur /login etc.) entre les trois habillages
// disponibles (voir globals.css). Un script inline dans layout.tsx
// applique déjà le thème mémorisé avant le premier rendu (évite un flash
// de l'un ou l'autre habillage) ; ce composant ne fait que lire cet état
// déjà posé sur <html> pour afficher le bon libellé, puis le change au
// clic.
export function ThemeSwitcher() {
  const [theme, setTheme] = useState(THEME_AERE);

  useEffect(() => {
    setTheme(document.documentElement.getAttribute("data-theme") ?? THEME_AERE);
  }, []);

  function basculer() {
    const indexActuel = ORDRE_THEMES.indexOf(theme);
    const nouveau = ORDRE_THEMES[(indexActuel + 1) % ORDRE_THEMES.length];
    setTheme(nouveau);
    if (nouveau) {
      document.documentElement.setAttribute("data-theme", nouveau);
      localStorage.setItem(CLE_STOCKAGE_THEME, nouveau);
    } else {
      document.documentElement.removeAttribute("data-theme");
      localStorage.removeItem(CLE_STOCKAGE_THEME);
    }
  }

  return (
    <button type="button" className="bouton-theme no-print" onClick={basculer}>
      {LIBELLES_PROCHAIN[theme]}
    </button>
  );
}
