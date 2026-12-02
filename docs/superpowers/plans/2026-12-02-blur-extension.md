# my-loom Blur (extension Chromium) — Plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Une extension Chromium (Manifest V3) qui permet de cliquer sur des éléments d'une page pour les flouter réellement à l'écran, afin que l'enregistrement d'écran de my-loom ne montre pas d'infos privées.

**Architecture:** Un content script, présent sur toutes les pages, gère une barre d'outils (dans un shadow DOM) et l'état du flou. Le flou est un attribut `data-myloom-blur` plus une feuille de style injectée. Les éléments sont mémorisés sous forme de sélecteurs CSS dans `chrome.storage.session`, par URL, et réappliqués après rechargement ou rendu dynamique. Un service worker relaie le clic sur l'icône et le raccourci. Aucune communication avec l'appli desktop.

**Tech Stack:** TypeScript, esbuild (bundle), vitest 5 + happy-dom (tests DOM), @types/chrome.

**Spec:** `docs/superpowers/specs/2026-12-02-my-loom-design.md` §3.5. Indépendant du plan desktop ; partage seulement le dépôt et `npm test`.

## Global Constraints

- Chromium (le navigateur de l'utilisateur), Manifest V3, installation en « extension non empaquetée » (mode développeur).
- Permissions minimales : `storage` et `content_scripts` sur `<all_urls>`. Aucune requête réseau, aucune donnée ne sort de la machine.
- Textes en français : « Sélectionner », « Effacer », « Terminé ».
- Flou : `filter: blur(12px) !important`. Il doit rendre un texte de 14 px illisible.
- La barre d'outils n'est visible que pendant la sélection. Après « Terminé », il ne reste rien à l'écran à part les éléments floutés, puisque l'écran est enregistré.
- Raccourci suggéré : `Alt+Shift+B`. Il est différent des raccourcis de l'appli desktop (`Ctrl+Shift+…`).

## Review Focus

1. **Page qui re-rend son contenu** (SPA, listes rechargées) : l'élément flouté est remplacé par un nouveau nœud identique, et le flou doit revenir sans action de l'utilisateur. → test `reapplies blur after re-render`.
2. **Clic en mode sélection sur un lien ou un bouton** : la page ne doit pas réagir (pas de navigation, pas d'action). → test `select mode swallows page clicks`.
3. **Clic sur la barre d'outils elle-même** : elle ne doit jamais se flouter. → test `toolbar clicks never blur`.
4. **Sélecteur ambigu** (éléments frères identiques, sans id) : le sélecteur doit cibler exactement l'élément cliqué, pas son voisin. → test `cssPath is unique for siblings`.
5. **Ids non valides en CSS** (commençant par un chiffre, avec `:`) : pas d'exception. → test `cssPath escapes ids`.

---

## File Structure

```
extension/manifest.json
extension/build.mjs                  bundle esbuild → extension/dist/
extension/src/selector.ts            cssPath(el)
extension/src/blur-state.ts          BlurState (DOM, sans chrome.*)
extension/src/blur-store.ts          persistance par URL (storage injecté)
extension/src/toolbar.ts             barre d'outils + surbrillance (shadow DOM)
extension/src/content.ts             câblage page
extension/src/background.ts          icône + raccourci → message à l'onglet
tests/extension/*.test.ts            (// @vitest-environment happy-dom)
```

---

### Task 1: Squelette, sélecteurs et état du flou

**Files:**
- Create: `extension/manifest.json`, `extension/build.mjs`, `extension/src/selector.ts`, `extension/src/blur-state.ts`, `tests/extension/selector.test.ts`, `tests/extension/blur-state.test.ts`
- Modify: `package.json` (devDeps `esbuild`, `happy-dom`, `@types/chrome` ; script `"build:ext": "node extension/build.mjs"`)

**Interfaces:**
- Produces :
```ts
// selector.ts
export function cssPath(el: Element): string; // '#id' si l'id est unique dans le document (CSS.escape) ; sinon chaîne 'tag:nth-of-type(n)' remontant jusqu'à un ancêtre à id unique ou à 'body'
// blur-state.ts
export const BLUR_ATTR = 'data-myloom-blur';
export const BLUR_CSS: string; // `[data-myloom-blur]{filter:blur(12px)!important}`
export class BlurState {
  constructor(doc: Document, initialSelectors?: string[]);
  get selectors(): string[];
  toggle(el: Element): void;   // ajoute/retire BLUR_ATTR et le sélecteur
  clear(): void;               // retire tout
  applyAll(): void;            // réapplique BLUR_ATTR aux éléments trouvés par chaque sélecteur ; ignore les sélecteurs sans résultat
  onChange(cb: (selectors: string[]) => void): void;
}
```

- [ ] **Step 1:** Installer les devDeps. `manifest.json` : `manifest_version: 3`, `name: "my-loom Blur"`, `permissions: ["storage"]`, `background.service_worker: "background.js"`, `content_scripts: [{ matches: ["<all_urls>"], js: ["content.js"], run_at: "document_idle" }]`, `action: { default_title: "Flouter des éléments" }`, `commands: { "toggle-blur": { suggested_key: { default: "Alt+Shift+B" }, description: "Flouter des éléments" } }`. `build.mjs` : esbuild `content.ts` et `background.ts` (format `iife`), copie du manifest dans `extension/dist/`.
- [ ] **Step 2: Écrire les tests**
```ts
test('cssPath is unique for siblings', /* <ul><li>a</li><li>b</li><li>c</li></ul> → pour chaque li, document.querySelector(cssPath(li)) === li */);
test('cssPath uses unique id', /* <div id="card"><span>x</span></div> → cssPath(span) commence par '#card' */);
test('cssPath escapes ids', /* id="1:a" → pas d'exception, querySelector(cssPath(el)) === el */);
test('toggle adds then removes blur', /* toggle(el) → el.hasAttribute(BLUR_ATTR) ; selectors.length 1 ; toggle(el) → false, 0 */);
test('clear removes all', );
test('reapplies blur after re-render', /* toggle(li#2) ; remplacer ul.innerHTML par le même HTML ; applyAll() → le nouveau 2e li a BLUR_ATTR */);
test('onChange fires with selectors', );
```
- [ ] **Step 3:** Run `npx vitest run tests/extension` → FAIL. Implémenter. Run → PASS.
- [ ] **Step 4:** Commit `feat(ext): sélecteurs et état du flou`.

---

### Task 2: Barre d'outils, persistance, câblage

**Files:**
- Create: `extension/src/blur-store.ts`, `extension/src/toolbar.ts`, `extension/src/content.ts`, `extension/src/background.ts`, `tests/extension/blur-store.test.ts`, `tests/extension/toolbar.test.ts`

**Interfaces:**
- Consumes: `BlurState`, `BLUR_CSS`, `cssPath` (Task 1).
- Produces :
```ts
// blur-store.ts
export interface KV { get(key: string): Promise<string[] | undefined>; set(key: string, v: string[]): Promise<void>; remove(key: string): Promise<void> }
export function pageKey(loc: { origin: string; pathname: string }): string; // `${origin}${pathname}`
export function chromeSessionKV(): KV;                                       // chrome.storage.session
// toolbar.ts
export interface Toolbar { open(): void; close(): void; readonly isOpen: boolean; host: HTMLElement }
export function createToolbar(doc: Document, state: BlurState, onClose: () => void): Toolbar;
```
- Barre (shadow DOM sur un hôte `position:fixed; bottom:24px; centré; z-index: 2147483647`) : pilule avec « Sélectionner » (actif par défaut), « Effacer », « Terminé ». Pendant la sélection : un cadre de surbrillance (bordure pointillée violette, `pointer-events:none`) suit l'élément survolé ; un clic en **phase de capture** sur un élément hors de l'hôte → `preventDefault()` + `stopImmediatePropagation()` + `state.toggle(el)`. « Effacer » → `state.clear()`. « Terminé » ou Échap → `close()` (barre et surbrillance retirées, flous conservés).
- `content.ts` : injecte `BLUR_CSS` (`<style>`), charge les sélecteurs (`pageKey(location)`), `applyAll()`, `MutationObserver` sur `document.body` (subtree, childList) → `applyAll()` avec un anti-rebond de 300 ms, `state.onChange` → `kv.set`. Message `{type:'toggle-toolbar'}` → ouvre ou ferme la barre.
- `background.ts` : `chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_AND_UNTRUSTED_CONTEXTS' })` au démarrage ; `chrome.action.onClicked` et `chrome.commands.onCommand('toggle-blur')` → `chrome.tabs.sendMessage(tab.id, {type:'toggle-toolbar'})`.

- [ ] **Step 1: Écrire les tests**
```ts
test('pageKey ignores query and hash', () => expect(pageKey({origin:'https://a.com',pathname:'/x'})).toBe('https://a.com/x'));
test('store roundtrip with fake KV', );
test('select mode swallows page clicks', /* bouton avec listener page ; toolbar.open() ; click → listener non appelé, bouton flouté */);
test('toolbar clicks never blur', /* clic sur « Effacer » dans le shadow root → aucun élément avec BLUR_ATTR ajouté */);
test('done keeps blur and removes toolbar', /* toggle 1 élément ; « Terminé » → hôte retiré du DOM, élément toujours flouté */);
test('escape closes toolbar', );
```
- [ ] **Step 2:** Run → FAIL. Implémenter. Run → PASS. `npm run build:ext` → `extension/dist/` contient `manifest.json`, `content.js`, `background.js`.
- [ ] **Step 3: Vérification manuelle dans Chromium** (`chrome://extensions` → mode développeur → « Charger l'extension non empaquetée » → `extension/dist`) :
  - Sur une page avec un e-mail affiché : `Alt+Shift+B` → barre ; cliquer l'e-mail → flouté et illisible ; cliquer un lien → pas de navigation, le lien est flouté.
  - « Terminé » → plus de barre ni de cadre ; changer d'onglet puis revenir → toujours flouté ; scroller → le flou suit.
  - Recharger la page → le flou revient.
  - Enregistrer 10 s avec my-loom en plein écran → dans la vidéo, l'e-mail est illisible.
- [ ] **Step 4:** Créer ou compléter `README.md` avec une section « Extension Blur » (build + chargement). Commit `feat(ext): barre d'outils Blur, persistance et câblage`.
