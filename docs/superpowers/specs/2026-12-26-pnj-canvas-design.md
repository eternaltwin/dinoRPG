# PNJ en canvas, sans Ruffle : conception

Date : 2026-12-26. Statut : à valider.

## Intention

Les portraits animés des PNJ sont des SWF joués par Ruffle. C'est le dernier usage actif de Ruffle dans DinoRPG :
`DinozGenerator.vue`, l'autre utilisateur, n'est relié à aucune route et importe un `dino.swf` absent du dépôt.
On remplace Ruffle par un petit lecteur canvas à nous, en gardant les paramètres `frame` (animation) et
`background` (décor), et en permettant de les choisir pour chaque étape de dialogue, comme dans le jeu d'origine.

Un prototype jetable a validé l'approche : 77 des 79 SWF connus s'affichent comme dans Ruffle, d'après une comparaison
visuelle. Les deux autres, `baobabe` et `moulder`, sont des vidéos intégrées.

## Objectifs

- Afficher en canvas les 30 PNJ actuels, à l'identique du SWF.
- Choisir `frame` et `background` par PNJ et par étape de dialogue.
- Retirer Ruffle : 28 Mo dans le dépôt, environ 4,8 Mo compressés à charger par le joueur.
- Pouvoir ajouter un PNJ en déposant seulement son SWF.

## Hors périmètre

- Intégrer de nouveaux PNJ ou dialogues. 49 SWF supplémentaires sont prêts à l'emploi.
- Changer de personnage au milieu d'un dialogue (`gfx` par phase dans l'original, par exemple Sofia puis le Rôdeur).
- Lire des FLA, le son, ou les scripts AVM2 (les 4 SWF AVM2 actuels ne contiennent aucun code utile).

## Ce qu'il faut éviter

- Un portrait vide ou cassé qui bloque le dialogue : le texte et les choix doivent rester utilisables.
- Charger le lecteur ou les données d'un PNJ ailleurs que sur la page d'un PNJ.

## Constats sur l'existant

- **Bug** : `npcService.ts` ne renvoie `flashvars` que pour une étape ordinaire. La première étape et le combat ne
  l'ont pas. Sofia s'ouvre donc sans `frame=plage`, puis change de tenue au premier choix. La page de dialogue de
  mission (`dialog`) ne l'a pas non plus.
- Parmi les PNJ intégrés, l'original ne fait varier l'animation d'une étape à l'autre que pour le forgeron, qui est
  désactivé (`ACTIVE: false`). Sofia garde `plage` et le décor 2 partout. L'effet immédiat du réglage par étape est
  donc limité ; il servira surtout aux prochains PNJ.
- Le SWF ignore une animation inconnue et garde l'image courante.

## Approches

1. **Convertir les SWF pendant le build, et les jouer avec un lecteur maison (retenue).** Les interpolations sont déjà
   calculées dans les SWF. Demande d'écrire et de maintenir un convertisseur et un lecteur.
2. **Convertir les FLA.** Couvre des PNJ sans SWF, mais il faut recalculer les interpolations, et 5 FLA sont dans
   l'ancien format binaire.
3. **Étendre `@eternaltwin/dinorpg_animations` (PixiJS).** Le moteur existe, mais le paquet est lourd et sa conversion
   demande des réglages manuels.

L'approche 1 a été choisie par le porteur du projet, puis validée par le prototype.

### Précision : convertir au build plutôt que versionner le JSON

L'étude proposait de versionner le JSON. Le prototype convertit 79 SWF en moins d'une seconde : un plugin Vite peut donc
le faire à la volée. Les SWF restent la seule source, et aucun fichier généré n'est à tenir à jour.

## Conception

### 1. Données (`core`)

```ts
export interface NpcLook {
	frame?: string; // animation du SWF
	background?: number; // numéro du décor, à partir de 1
}
```

- `Npc.flashvars` devient `Npc.look`, et `NpcData` gagne un `look?` facultatif.
- `getNpcLook(npc, stepName)` fusionne les deux champ par champ ; l'étape l'emporte.
- Valeurs : Sofia `{ frame: 'plage', background: 2 }` ; forgeron `{ frame: 'stop' }`, et `{ frame: 'blabla' }` sur
  `pelle`, `repair`, `repair2`, `thanks` et `no`, comme dans `forgeron.xml`.

### 2. API (`ed-be`)

`flashvars` disparaît de `NpcTalk`, de `npcService.ts`, de `npc.yaml` et des tests. Le front connaît déjà `npcList` et le
nom de l'étape (`speech`) : il calcule l'apparence lui-même. Cela corrige le bug pour toutes les réponses à la fois.

### 3. Conversion (`ed-ui/build/npc/`)

Un plugin Vite traite les imports `*.swf?npc`. Il lit le SWF et renvoie un module contenant les formes, les images, les
clips (image par image) et les scripts décodés. L'import est dynamique : un fichier par PNJ, avec un hash, chargé à la
demande. Une instruction, un filtre ou un type de contenu non géré **fait échouer le build**, avec le nom du SWF.

### 4. Lecteur (`ed-ui/src/utils/npc/`)

Trois parties séparées, pour tester les deux premières sans navigateur :

- **clips** : tête de lecture, liste d'affichage de chaque image, sauts vers une étiquette ou un numéro ;
- **scripts** : petite machine à pile limitée aux instructions présentes dans les PNJ, avec un hasard injectable ;
- **rendu** : formes, dégradés, images, masques, fusions et filtres.

Règles apprises avec le prototype :

- les filtres passent avant la transformation de couleur de l'objet ;
- les filtres sont calculés en logiciel, sans `ctx.filter`, seulement sur la zone visible de l'objet ;
- un objet filtré qui n'a pas changé est repris d'un cache de taille bornée ;
- un trait très fin de la même couleur couvre les joints entre aplats.

### 5. Composant (`AnimatedNPC.vue`)

- Propriétés : `name` (fichier) et `look`. Il garde le cadre et la taille actuels (100 px), avec un canvas à la densité
  de l'écran, plafonnée à 2 pour limiter le coût des filtres.
- Un changement d'étape ne relance l'animation que si l'apparence change.
- Il s'arrête quand le composant est démonté ou quand l'onglet est caché.
- Avec `prefers-reduced-motion`, il montre une image fixe.
- `role="img"` et le nom traduit du PNJ servent d'alternative textuelle.
- Si le chargement échoue, le cadre reste vide et le dialogue continue ; l'erreur va dans la console.

### 6. `baobabe` et `moulder`

Leurs vidéos sont capturées une fois avec Ruffle et versionnées en WebP : animé pour `baobabe` (25 images), fixe pour
`moulder` (1 image). Le composant affiche alors une simple `<img>`. Avec `prefers-reduced-motion`, `baobabe` utilise une
version fixe. Leurs SWF sont ensuite retirés.

### 7. Nettoyage

Retirer `ed-ui/public/ruffle/`, le script de chargement d'`index.html`, `getSWFUrl`, la mention de Ruffle dans `LICENSE`,
ainsi que `DinozGenerator.vue` et `DinozSWF.vue`, inutilisés et dépendants de Flash. L'historique git garde son poids ;
il n'est pas réécrit.

## Vérification

- **Tests unitaires** : `ed-ui` n'en a pas ; on y ajoute Vitest, déjà utilisé par `ed-be`, et un passage dans la CI. Ils
  couvrent la conversion de tous les SWF du dossier, les sauts, les boucles, les scripts, et l'existence dans le SWF de
  chaque `frame` et `background` déclarés dans `npcList`.
- **`core` et `ed-be`** : fusion des apparences, et tests de `npcService` sans `flashvars`.
- **Playwright** : la page d'un PNJ dessine un canvas non vide, et change d'apparence quand l'étape le demande.
- **Comparaison visuelle** avec Ruffle, avant son retrait, pour les 30 PNJ et chacune de leurs animations. Le prototype
  n'avait pas parcouru toutes les animations.
- **À la main** : Firefox, Safari et un téléphone. Cible : tenir la cadence du SWF à 200 px. Le forgeron, le plus lourd,
  prend 14 ms par image sur PC pour 25 ms disponibles. S'il est trop lent sur téléphone, le lecteur saute des images
  au dessin, sans ralentir l'animation.

## Livraison

Une branche `feat/pnj-canvas` et une PR vers `staging`, en commits séparés : données et API, conversion, lecteur,
composant, vidéos, puis retrait de Ruffle en dernier. Front et back sont livrés ensemble. Un ancien front resté ouvert
pendant la mise à jour affichera l'animation par défaut, sans erreur.

## Choix laissés à l'exécution

Noms des fichiers internes, format exact du module généré, taille du cache.

## Points décidés par le rédacteur, à relire

- Convertir au build au lieu de versionner le JSON.
- Calculer l'apparence dans le front et retirer `flashvars` de l'API.
- Supprimer `DinozGenerator.vue` et `DinozSWF.vue`.
- Garder le `gardien.swf` de production, différent de celui du dossier Drive.
