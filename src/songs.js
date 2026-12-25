// Liste de départ (modifiable dans l'admin : Réglages → Les chansons)
const RAW = `Les lacs du Connemara - Michel Sardou
Je te promets - Johnny Hallyday
Allumer le feu - Johnny Hallyday
Que je t'aime - Johnny Hallyday
Alexandrie Alexandra - Claude François
Cette année-là - Claude François
Pour que tu m'aimes encore - Céline Dion
J'irai où tu iras - Céline Dion et Jean-Jacques Goldman
Je te donne - Jean-Jacques Goldman et Michael Jones
Libertine - Mylène Farmer
Désenchantée - Mylène Farmer
Les démons de minuit - Images
Voyage, voyage - Desireless
L'aventurier - Indochine
J'ai demandé à la lune - Indochine
Partenaire particulier - Partenaire Particulier
Femme libérée - Cookie Dingler
Il est libre Max - Hervé Cristiani
La bohème - Charles Aznavour
Emmenez-moi - Charles Aznavour
Non, je ne regrette rien - Édith Piaf
Les Champs-Élysées - Joe Dassin
L'été indien - Joe Dassin
Laissez-moi danser - Dalida
Résiste - France Gall
Ella, elle l'a - France Gall
Confidence pour confidence - Jean Schultheis
Le coup de soleil - Richard Cocciante
Je l'aime à mourir - Francis Cabrel
Marcia Baïla - Les Rita Mitsouko
Dernière danse - Indila
Je veux - Zaz
Alors on danse - Stromae
Papaoutai - Stromae
Djadja - Aya Nakamura
Balance ton quoi - Angèle
Belle - Garou, Daniel Lavoie et Patrick Fiori
Dancing Queen - ABBA
Mamma Mia - ABBA
Don't Stop Me Now - Queen
I Will Survive - Gloria Gaynor
Girls Just Want to Have Fun - Cyndi Lauper
Like a Prayer - Madonna
Billie Jean - Michael Jackson
Livin' on a Prayer - Bon Jovi
Sweet Caroline - Neil Diamond
Wannabe - Spice Girls
I Want It That Way - Backstreet Boys
Baby One More Time - Britney Spears
My Heart Will Go On - Céline Dion
Zombie - The Cranberries
Wonderwall - Oasis
Rehab - Amy Winehouse
Rolling in the Deep - Adele
Bad Romance - Lady Gaga
Shallow - Lady Gaga et Bradley Cooper
You're the One That I Want - John Travolta et Olivia Newton-John
Barbie Girl - Aqua
Single Ladies - Beyoncé
YMCA - Village People`;

export const DEFAULT_SONGS = RAW.split("\n").map((l) => {
  const i = l.indexOf(" - ");
  return { title: l.slice(0, i), artist: l.slice(i + 3) };
});
