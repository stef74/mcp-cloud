// Massifs couverts par les BERA de Météo-France (identifiants de l'API DPBRA).
export const MASSIFS = [
  // Alpes du Nord
  { id: 1, nom: "Chablais", dept: "74", zone: "alpes-nord" },
  { id: 2, nom: "Aravis", dept: "74", zone: "alpes-nord" },
  { id: 3, nom: "Mont-Blanc", dept: "74", zone: "alpes-nord" },
  { id: 4, nom: "Bauges", dept: "73", zone: "alpes-nord" },
  { id: 5, nom: "Beaufortain", dept: "73", zone: "alpes-nord" },
  { id: 6, nom: "Haute-Tarentaise", dept: "73", zone: "alpes-nord" },
  { id: 7, nom: "Chartreuse", dept: "38", zone: "alpes-nord" },
  { id: 8, nom: "Belledonne", dept: "38", zone: "alpes-nord" },
  { id: 9, nom: "Maurienne", dept: "73", zone: "alpes-nord" },
  { id: 10, nom: "Vanoise", dept: "73", zone: "alpes-nord" },
  { id: 11, nom: "Haute-Maurienne", dept: "73", zone: "alpes-nord" },
  { id: 12, nom: "Grandes-Rousses", dept: "38", zone: "alpes-nord" },
  { id: 14, nom: "Vercors", dept: "38", zone: "alpes-nord" },
  { id: 15, nom: "Oisans", dept: "38", zone: "alpes-nord" },
  // Alpes du Sud
  { id: 13, nom: "Thabor", dept: "05", zone: "alpes-sud" },
  { id: 16, nom: "Pelvoux", dept: "05", zone: "alpes-sud" },
  { id: 17, nom: "Queyras", dept: "05", zone: "alpes-sud" },
  { id: 18, nom: "Dévoluy", dept: "05", zone: "alpes-sud" },
  { id: 19, nom: "Champsaur", dept: "05", zone: "alpes-sud" },
  { id: 20, nom: "Embrunais-Parpaillon", dept: "05", zone: "alpes-sud" },
  { id: 21, nom: "Ubaye", dept: "04", zone: "alpes-sud" },
  { id: 22, nom: "Haut-Var Haut-Verdon", dept: "04", zone: "alpes-sud" },
  { id: 23, nom: "Mercantour", dept: "06", zone: "alpes-sud" },
  // Corse
  { id: 40, nom: "Cinto-Rotondo", dept: "2B", zone: "corse" },
  { id: 41, nom: "Renoso-Incudine", dept: "2A", zone: "corse" },
  // Pyrénées
  { id: 64, nom: "Pays-Basque", dept: "64", zone: "pyrenees" },
  { id: 65, nom: "Aspe-Ossau", dept: "64", zone: "pyrenees" },
  { id: 66, nom: "Haute-Bigorre", dept: "65", zone: "pyrenees" },
  { id: 67, nom: "Aure-Louron", dept: "65", zone: "pyrenees" },
  { id: 68, nom: "Luchonnais", dept: "31", zone: "pyrenees" },
  { id: 69, nom: "Couserans", dept: "09", zone: "pyrenees" },
  { id: 70, nom: "Haute-Ariège", dept: "09", zone: "pyrenees" },
  { id: 71, nom: "Andorre", dept: "AD", zone: "pyrenees" },
  { id: 72, nom: "Orlu-St-Barthélémy", dept: "09", zone: "pyrenees" },
  { id: 73, nom: "Capcir-Puymorens", dept: "66", zone: "pyrenees" },
  { id: 74, nom: "Cerdagne-Canigou", dept: "66", zone: "pyrenees" },
];

export const norm = (s) =>
  String(s)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");

const ALIAS = {
  montblanc: 3, chamonix: 3, tarentaise: 6, hautetarentaise: 6, grandesrousses: 12,
  rousses: 12, devoluy: 18, embrunais: 20, parpaillon: 20, hautvar: 22, hautverdon: 22,
  orlu: 72, capcir: 73, puymorens: 73, cerdagne: 74, canigou: 74, cinto: 40, renoso: 41,
  ariege: 70, bigorre: 66, aure: 67, louron: 67, aspe: 65, ossau: 65, paysbasque: 64,
  hautemaurienne: 11, ecrins: 16,
  // Massifs locaux rattachés au massif BERA Météo-France
  bornes: 2, bornesaravis: 2, tournette: 2, parmelan: 2, sousdine: 2, jallouvre: 2, labalme: 2,
  semnoz: 4, margeriaz: 4, arcalod: 4, trelod: 4,
  lauziere: 9, chevalnoir: 9, grandarc: 9,
};

export function trouverMassif(q) {
  if (q === undefined || q === null || q === "") return null;
  const n = Number(q);
  if (Number.isInteger(n)) return MASSIFS.find((m) => m.id === n) || null;
  const k = norm(q);
  const exact = MASSIFS.find((m) => norm(m.nom) === k);
  if (exact) return exact;
  if (ALIAS[k]) return MASSIFS.find((m) => m.id === ALIAS[k]);
  return MASSIFS.find((m) => norm(m.nom).startsWith(k) || k.startsWith(norm(m.nom))) || null;
}
