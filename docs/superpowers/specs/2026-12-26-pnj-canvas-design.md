# PNJ en canvas, sans Ruffle : conception

Date : 2026-12-26. Statut : validée le 2026-12-26, réalisée le 2026-12-27.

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
- Avoir dès maintenant les portraits de tous les PNJ connus, même pas encore intégrés.

## Hors périmètre

- Intégrer de nouveaux PNJ ou dialogues. Leurs portraits sont déjà convertis.
- Changer de personnage au milieu d'un dialogue (`gfx` par phase dans l'original, par exemple Sofia puis le Rôdeur).
- Le son, ou les scripts AVM2 (les 4 SWF AVM2 actuels ne contiennent aucun code utile).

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

1. **Convertir les SWF une fois, et les jouer avec un lecteur maison (retenue).** Les interpolations sont déjà
   calculées dans les SWF. Demande d'écrire et de maintenir un convertisseur et un lecteur.
2. **Convertir les FLA.** Couvre des PNJ sans SWF, mais il faut recalculer les interpolations, et 5 FLA sont dans
   l'ancien format binaire.
3. **Étendre `@eternaltwin/dinorpg_animations` (PixiJS).** Le moteur existe, mais le paquet est lourd et sa conversion
   demande des réglages manuels.

L'approche 1 a été choisie par le porteur du projet, puis validée par le prototype.

### Précision : versionner le résultat de la conversion

Il n'y aura plus de nouveau SWF : une conversion pendant le build ne servirait à rien. Les fichiers convertis sont donc
versionnés et les SWF retirés. Le convertisseur reste dans le dépôt, pour référence.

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

### 3. Conversion (`scripts/npc/convert.mjs`)

`node scripts/npc/convert.mjs <dossier de sortie> <fichier.swf>...` écrit un JSON par SWF : formes, images, clips (image
par image) et scripts décodés. Un contenu non géré arrête la conversion, avec une erreur.

Le résultat est dans `ed-ui/src/assets/npc/`. Le build donne à chaque fichier une adresse avec un hash, et le navigateur
ne charge que celui du PNJ affiché. Tous les fichiers viennent du dossier Drive ; les doublons exacts n'y sont qu'une fois.

#### PNJ sans SWF (`scripts/npc/convert-fla.mjs`)

Les dialogues d'origine utilisent 93 portraits, dont 21 n'ont pas de SWF connu. 20 sont convertis depuis leur FLA, dans le
même format : `al_zaimeur2`, `belius`, `bodygard`, `cassandre`, `chrysanthe`, `grizorg`, `igor`, `irma`, `leprechaun`,
`lutin`, `master`, `morg`, `pin`, `serrurier`, `soldat`, `sommelier`, `spielborg`, `taurus`, `trader2`, `yakuziSerious`. Il
manque `igorBad`, dont le FLA est dans l'ancien format binaire.

Un FLA ne contient que les images clés : le convertisseur recalcule le reste comme Flash.

- L'accélération négative démarre vite puis ralentit. Le pivot de départ sert pendant toute l'interpolation.
- Un symbole graphique suit l'image de son parent ; un clip a sa propre horloge.
- « Ajuster la couleur » applique la luminosité, le contraste, la saturation puis la teinte.
- Les membres d'un groupe ont déjà leur position finale.

**`gardien`** : dans le Drive, `gardien.swf` est le Conseiller du Roi. Le gardien de la forêt y est `arbre.swf`,
identique au `gardien.swf` de production. Le PNJ `gardien` a donc `display: 'arbre'`, comme dans le jeu d'origine.

### 4. Lecteur (`ed-ui/src/utils/npc/`)

Trois parties séparées, pour tester les deux premières sans navigateur :

- **clips** (`movie.ts`, `stage.ts`) : tête de lecture, liste d'affichage de chaque image, sauts vers une étiquette ou un numéro ;
- **scripts** (`script.ts`) : petite machine à pile limitée aux instructions présentes dans les PNJ, avec un hasard injectable ;
- **rendu** (`renderer.ts`, `filters.ts`) : formes, dégradés, images, masques, fusions et filtres.

Règles apprises avec le prototype :

- le script d'un clip passe avant ceux des enfants qui apparaissent avec lui ;
- les filtres passent avant la transformation de couleur de l'objet ;
- les filtres sont calculés en logiciel, sans `ctx.filter`, seulement sur la zone visible de l'objet ;
- un objet filtré qui n'a pas changé est repris d'un cache de taille bornée ;
- un trait très fin de la même couleur couvre les joints entre aplats.

### 5. Composant (`AnimatedNPC.vue`)

- Propriétés : `name` (fichier), `label` (nom traduit) et `look`. Il garde le cadre et la taille actuels (100 px), avec un canvas à la densité
  de l'écran, plafonnée à 2 pour limiter le coût des filtres.
- Un changement d'étape ne relance l'animation que si l'apparence change.
- Il s'arrête quand le composant est démonté. Dans un onglet caché, le navigateur suspend `requestAnimationFrame`.
- Avec `prefers-reduced-motion`, il montre une image fixe.
- `role="img"` et le nom traduit du PNJ servent d'alternative textuelle.
- Si le chargement échoue, le cadre reste vide et le dialogue continue ; l'erreur va dans la console.

### 6. `baobabe` et `moulder`

Ce sont des vidéos, remplacées par une image WebP fixe dans une simple `<img>`. Celle de `baobabe` a 25 images, mais
elles ne diffèrent que par le bruit de compression.

### 7. Nettoyage

Retirer `ed-ui/public/ruffle/`, le script de chargement d'`index.html`, `getSWFUrl`, la mention de Ruffle dans `LICENSE`,
ainsi que `DinozGenerator.vue` et `DinozSWF.vue`, inutilisés et dépendants de Flash. L'historique git garde son poids ;
il n'est pas réécrit.

## Vérification

- **Tests unitaires** : Vitest, ajouté à `ed-ui` et à la CI. Ils jouent chaque animation de chaque fichier, vérifient que
  chaque PNJ de `npcList` a un portrait et les `frame` et `background` qu'il demande, et couvrent sauts, boucles, scripts
  et filtres.
- **`core` et `ed-be`** : fusion des apparences, et `npcService` sans `flashvars`.
- **Playwright** : le portrait de Sofia n'est pas vide, garde la même tenue après le premier choix, et ni Ruffle ni SWF
  ne sont demandés.
- **Comparaison visuelle** avec Ruffle de toutes les animations et de tous les décors : 231 apparences, à l'œil.
- **FLA** : 61 PNJ ayant un FLA et un SWF, convertis des deux façons et comparés pixel à pixel, animation par animation.
  51 ont moins de 1 % de pixels différents, et 8 moins de 6 %. Les deux autres, `yakuzi` et `rocky`,
  ont un autre décor dans le FLA.
- **Cadence** sur PC, à 200 px, avec Chrome : tenue. Le forgeron, le plus lourd, occupe environ 80 % d'un cœur.
- **Reste à faire à la main** : Firefox, Safari et un téléphone. Un appareil trop lent dessine moins d'images, sans
  ralentir l'animation.

## Livraison

Une branche `feat/pnj-canvas` et une PR vers `staging`, en commits séparés : conversion, lecteur, données, API et
composant, puis retrait de Ruffle. Front et back sont livrés ensemble. Un ancien front resté ouvert
pendant la mise à jour affichera l'animation par défaut, sans erreur.

## Décisions du porteur du projet

- Tout convertir maintenant, sans conversion pendant le build.
- Retirer `flashvars` de l'API.
- Supprimer `DinozGenerator.vue` et `DinozSWF.vue`.
- Prendre le `gardien.swf` du Drive.
